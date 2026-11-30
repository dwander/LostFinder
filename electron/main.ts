// Electron 메인 프로세스: 창 생성, UI 로드, IPC 처리.
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  shell,
  type MenuItemConstructorOptions,
} from 'electron';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { attachContextMenu } from './context-menu';
import * as files from './files';
import { Invoke, UiEvent, WorksMessage, type IpcResult } from './ipc';
import { loadSettings, loadWindowState, saveSettings, trackWindowState } from './settings';
import { WorksView } from './works';
import type { Bounds, ConfirmOptions, FailedFile } from '../src/lib/types';

/** 개발 모드에서는 Vite 개발 서버 주소가 들어온다 (scripts/dev.mjs) */
const DEV_URL = process.env.LOSTFINDER_DEV_URL;
const APP_SCHEME = 'app';
const APP_BASE = `${APP_SCHEME}://lostfinder/`;
const UI_BASE = DEV_URL ? new URL('/', DEV_URL).toString() : APP_BASE;

// package.json의 name과 관계없이 사용자 데이터 폴더 이름을 고정한다
app.setName('LostFinder');
app.setPath('userData', path.join(app.getPath('appData'), 'LostFinder'));

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let mainWindow: BrowserWindow | null = null;
let works: WorksView | null = null;

// ── UI 정적 파일 제공 (app://lostfinder/…) ─────────────────────

function registerAppProtocol(): void {
  const root = path.join(app.getAppPath(), 'build');
  const index = path.join(root, 'index.html');
  protocol.handle(APP_SCHEME, async (request) => {
    const rel = decodeURIComponent(new URL(request.url).pathname).replace(/^\/+/, '');
    let file = path.resolve(root, rel || 'index.html');
    if (file !== root && !file.startsWith(root + path.sep)) {
      return new Response('Forbidden', { status: 403 });
    }
    try {
      if (!(await fs.stat(file)).isFile()) file = index;
    } catch {
      file = index; // SPA fallback
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

// ── IPC 입력 검증 ─────────────────────────────────────────────

function asString(value: unknown, name: string): string {
  if (typeof value !== 'string') throw new Error(`${name} 값이 올바르지 않습니다.`);
  return value;
}

function asStringArray(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || !value.every((v) => typeof v === 'string')) {
    throw new Error(`${name} 값이 올바르지 않습니다.`);
  }
  return value;
}

function asBounds(value: unknown): Bounds {
  const b = value as Partial<Bounds> | null;
  if (!b || ![b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    throw new Error('영역 좌표가 올바르지 않습니다.');
  }
  return b as Bounds;
}

function asFailedFiles(value: unknown): FailedFile[] {
  if (!Array.isArray(value)) throw new Error('파일 목록이 올바르지 않습니다.');
  return value.map((v) => {
    const f = v as Partial<FailedFile>;
    return {
      name: String(f.name ?? ''),
      found: f.found === true,
      sourcePath: typeof f.sourcePath === 'string' ? f.sourcePath : undefined,
      relativePath: typeof f.relativePath === 'string' ? f.relativePath : undefined,
    };
  });
}

function asConfirmOptions(value: unknown): ConfirmOptions {
  const o = (value ?? {}) as Partial<ConfirmOptions>;
  return {
    title: String(o.title ?? ''),
    message: String(o.message ?? ''),
    detail: o.detail === undefined ? undefined : String(o.detail),
    okLabel: String(o.okLabel ?? '확인'),
    cancelLabel: String(o.cancelLabel ?? '취소'),
  };
}

// ── IPC ───────────────────────────────────────────────────────

function requireWindow(): BrowserWindow {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error('창이 닫혀 있습니다.');
  return mainWindow;
}

function requireWorks(): WorksView {
  if (!works) throw new Error('네이버 웍스 웹뷰가 열려있지 않습니다.');
  return works;
}

/** UI 창에서 온 호출만 처리하고, 오류는 메시지 문자열로 돌려준다 */
function handle(channel: string, fn: (...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, async (event, ...args): Promise<IpcResult<unknown>> => {
    if (!mainWindow || event.sender !== mainWindow.webContents) {
      return { ok: false, error: '허용되지 않은 호출입니다.' };
    }
    try {
      return { ok: true, value: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  });
}

function registerIpc(): void {
  handle(Invoke.loadSettings, () => loadSettings());
  handle(Invoke.saveSettings, (settings) => saveSettings(settings));

  handle(Invoke.selectFolder, async (title) => {
    const result = await dialog.showOpenDialog(requireWindow(), {
      title: asString(title, 'title'),
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled || result.filePaths.length === 0 ? null : result.filePaths[0];
  });

  handle(Invoke.confirm, async (options) => {
    const o = asConfirmOptions(options);
    const { response } = await dialog.showMessageBox(requireWindow(), {
      type: 'question',
      title: o.title,
      message: o.message,
      detail: o.detail,
      buttons: [o.okLabel, o.cancelLabel],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    return response === 0;
  });

  handle(Invoke.openFolder, async (p) => {
    const error = await shell.openPath(asString(p, 'path'));
    if (error) throw new Error(`폴더를 열 수 없습니다: ${error}`);
  });

  handle(Invoke.isDirectory, (p) => files.isDirectory(asString(p, 'path')));
  handle(Invoke.findValidParentPath, (p) => files.findValidParentPath(asString(p, 'path')));
  handle(Invoke.findFolderByName, (base, name) =>
    files.findFolderByName(asString(base, 'basePath'), asString(name, 'folderName')),
  );
  handle(Invoke.findFiles, (source, names) =>
    files.findFiles(asString(source, 'sourcePath'), asStringArray(names, 'fileNames')),
  );
  handle(Invoke.backupFiles, (backupPath, list) => {
    const win = requireWindow();
    return files.backupFiles(asString(backupPath, 'backupPath'), asFailedFiles(list), (progress) => {
      if (!win.isDestroyed()) win.webContents.send(UiEvent.backupProgress, progress);
    });
  });

  handle(Invoke.worksShow, (url) => requireWorks().show(asString(url, 'url')));
  handle(Invoke.worksClose, () => works?.close());
  handle(Invoke.worksSetHidden, (hidden) => works?.setHidden(hidden === true));
  handle(Invoke.worksIsOpen, () => works?.isOpen ?? false);
  handle(Invoke.worksSetBounds, (bounds) =>
    works?.setBounds(asBounds(bounds), requireWindow().webContents.getZoomFactor()),
  );
  handle(Invoke.worksExtract, () => requireWorks().extractFailedFiles());
  handle(Invoke.worksToggleTestLayer, () => requireWorks().toggleTestFailureLayer());

  // 네이버 웍스 프리로드 → UI 중계. 지금 떠 있는 뷰에서 온 메시지만 받는다.
  ipcMain.on(WorksMessage.drop, (event, paths: unknown) => {
    if (!works?.isSender(event.sender) || !Array.isArray(paths)) return;
    const valid = paths.filter((p): p is string => typeof p === 'string' && p.length > 0);
    if (valid.length > 0) mainWindow?.webContents.send(UiEvent.worksDrop, valid);
  });
  ipcMain.on(WorksMessage.failureDetected, (event) => {
    if (!works?.isSender(event.sender)) return;
    mainWindow?.webContents.send(UiEvent.worksFailureDetected);
  });
}

// ── 메뉴 ──────────────────────────────────────────────────────

function buildMenu(): void {
  if (process.platform === 'darwin') {
    // macOS는 편집 메뉴가 있어야 ⌘C/⌘V 등이 동작한다
    const template: MenuItemConstructorOptions[] = [
      { role: 'appMenu' },
      { role: 'editMenu' },
      { label: '보기', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }] },
      { role: 'windowMenu' },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else if (app.isPackaged) {
    Menu.setApplicationMenu(null); // Windows 배포본은 메뉴 막대 없음 (개발 중에는 기본 메뉴 유지)
  }
}

// ── 창 ────────────────────────────────────────────────────────

function createWindow(): void {
  const state = loadWindowState();
  const win = new BrowserWindow({
    ...state.bounds,
    minWidth: 900,
    minHeight: 600,
    title: 'LostFinder',
    show: false,
    backgroundColor: '#f3f4f6',
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow = win;
  works = new WorksView(win, path.join(__dirname, 'preload-works.cjs'));

  trackWindowState(win);
  if (state.maximized) win.maximize();
  attachContextMenu(win.webContents);
  win.once('ready-to-show', () => win.show());

  // UI 창은 앱 화면 밖으로 이동하지 않고, 외부 링크는 기본 브라우저로 연다
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(UI_BASE)) event.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) void shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  win.on('closed', () => {
    works?.destroy();
    works = null;
    mainWindow = null;
  });

  // SvelteKit 라우터는 경로 '/'를 기준으로 하므로 index.html이 아니라 루트를 연다
  void win.loadURL(DEV_URL ?? APP_BASE);
}

// ── 앱 수명 주기 ──────────────────────────────────────────────

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('web-contents-created', (_event, contents) => {
    contents.on('will-attach-webview', (e) => e.preventDefault());
  });

  void app.whenReady().then(() => {
    if (!DEV_URL) registerAppProtocol();
    buildMenu();
    registerIpc();
    createWindow();
  });

  // 창 하나짜리 도구이므로 macOS에서도 창을 닫으면 종료한다
  app.on('window-all-closed', () => app.quit());
}
