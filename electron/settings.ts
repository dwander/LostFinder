// 설정과 창 상태를 OS 표준 사용자 데이터 폴더에 저장한다.
//   macOS:   ~/Library/Application Support/LostFinder/
//   Windows: %APPDATA%\LostFinder\
import { app, screen, type BrowserWindow, type Rectangle } from 'electron';
import { promises as fs, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AppSettings } from '../src/lib/types';

const SETTINGS_FILE = 'settings.json';
const WINDOW_STATE_FILE = 'window-state.json';

export const DEFAULT_SETTINGS: AppSettings = {
  sourcePath: '',
  backupPath: '',
  autoBackupPath: true,
  naverDriveUrl: '',
  showTestButton: false,
};

function dataFile(name: string): string {
  return path.join(app.getPath('userData'), name);
}

/** 임시 파일에 쓴 뒤 교체해, 쓰는 도중 종료되어도 설정 파일이 깨지지 않게 한다 */
async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(data, null, 2), 'utf8');
  await fs.rename(tmp, file);
}

/** 알 수 없는 입력을 AppSettings로 정리한다. 타입이 맞지 않는 값은 기본값을 쓴다 */
export function sanitizeSettings(input: unknown): AppSettings {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const str = (key: keyof AppSettings) =>
    typeof src[key] === 'string' ? (src[key] as string) : (DEFAULT_SETTINGS[key] as string);
  const bool = (key: keyof AppSettings) =>
    typeof src[key] === 'boolean' ? (src[key] as boolean) : (DEFAULT_SETTINGS[key] as boolean);
  return {
    sourcePath: str('sourcePath'),
    backupPath: str('backupPath'),
    autoBackupPath: bool('autoBackupPath'),
    naverDriveUrl: str('naverDriveUrl'),
    showTestButton: bool('showTestButton'),
  };
}

export async function loadSettings(): Promise<AppSettings> {
  try {
    return sanitizeSettings(JSON.parse(await fs.readFile(dataFile(SETTINGS_FILE), 'utf8')));
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export async function saveSettings(settings: unknown): Promise<void> {
  await writeJsonAtomic(dataFile(SETTINGS_FILE), sanitizeSettings(settings));
}

// ── 창 위치·크기 ──────────────────────────────────────────────

interface WindowState {
  bounds: Rectangle;
  maximized: boolean;
}

const DEFAULT_SIZE = { width: 1200, height: 800 };

/** 저장된 창 상태. 연결이 끊긴 모니터에 있던 위치면 크기만 쓴다. (창 생성 전에 동기로 읽는다) */
export function loadWindowState(): { bounds: Partial<Rectangle>; maximized: boolean } {
  try {
    const state = JSON.parse(readFileSync(dataFile(WINDOW_STATE_FILE), 'utf8')) as WindowState;
    const { x, y, width, height } = state.bounds;
    if (![x, y, width, height].every(Number.isFinite)) throw new Error('invalid');
    const visible = screen.getAllDisplays().some(({ workArea: a }) =>
      x < a.x + a.width && x + width > a.x && y < a.y + a.height && y + height > a.y,
    );
    return {
      bounds: visible ? { x, y, width, height } : { width, height },
      maximized: Boolean(state.maximized),
    };
  } catch {
    return { bounds: { ...DEFAULT_SIZE }, maximized: false };
  }
}

/**
 * 창 위치·크기를 기억했다가 창이 닫히면 저장한다.
 * 페이지의 window.close()처럼 'close' 이벤트 없이 닫히는 경우도 있어서,
 * 상태는 이동·크기 변경 때마다 갱신하고 저장은 항상 발생하는 'closed'에서 한다.
 */
export function trackWindowState(win: BrowserWindow): void {
  let state: WindowState = { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
  const update = () => {
    if (win.isDestroyed() || win.isMinimized()) return;
    state = { bounds: win.getNormalBounds(), maximized: win.isMaximized() };
  };
  for (const event of ['resize', 'move', 'maximize', 'unmaximize', 'close'] as const) {
    win.on(event as 'resize', update);
  }
  win.on('closed', () => {
    // 창을 닫으면 곧바로 앱이 종료되므로 비동기 쓰기가 끝나기 전에 프로세스가 끝날 수 있다 → 동기로 쓴다
    try {
      const file = dataFile(WINDOW_STATE_FILE);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(state, null, 2), 'utf8');
      renameSync(`${file}.tmp`, file);
    } catch {
      // 창 상태 저장 실패는 무시 (다음 실행 때 기본 크기로 열림)
    }
  });
}
