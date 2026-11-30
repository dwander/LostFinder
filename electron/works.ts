// 네이버 웍스 뷰(WebContentsView) 관리.
// UI 창의 browserArea 영역 위에 네이티브 뷰로 겹쳐 놓는다.
import { session, shell, WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { attachContextMenu } from './context-menu';
import { UiEvent } from './ipc';
import { EXTRACT_SCRIPT, TOGGLE_TEST_LAYER_SCRIPT } from './works-dom';
import type { Bounds, ExtractResult } from '../src/lib/types';

/** 로그인 세션을 앱 재실행 후에도 유지하는 전용 파티션 */
export const WORKS_PARTITION = 'persist:works';

const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen']);

let sessionConfigured = false;

/**
 * 네이버 웍스는 PC 웹으로 Chrome·Edge만 공식 지원한다.
 * Electron 기본 UA의 `Electron/…`, 앱 이름 토큰을 빼서 일반 Chrome UA로 보이게 한다.
 */
export function cleanUserAgent(ua: string): string {
  return ua
    .replace(/\sElectron\/\S+/i, '')
    .replace(/\sLostFinder\/\S+/i, '')
    .replace(/\s{2,}/g, ' ');
}

function configureSession(): void {
  if (sessionConfigured) return;
  sessionConfigured = true;
  const ses = session.fromPartition(WORKS_PARTITION);
  ses.setUserAgent(cleanUserAgent(ses.getUserAgent()));
  ses.setPermissionRequestHandler((_wc, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
}

function parseHttpUrl(url: string): string {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new Error('접속 URL 형식이 올바르지 않습니다.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('접속 URL은 http 또는 https로 시작해야 합니다.');
  }
  return parsed.toString();
}

export class WorksView {
  private view: WebContentsView | null = null;
  private currentUrl: string | null = null;

  constructor(
    private readonly win: BrowserWindow,
    private readonly preloadPath: string,
  ) {}

  get isOpen(): boolean {
    return this.view !== null;
  }

  /** 메시지를 보낸 쪽이 지금 떠 있는 네이버 웍스 뷰인지 (팝업 창 등은 제외) */
  isSender(sender: WebContents): boolean {
    return this.view !== null && this.view.webContents === sender;
  }

  get webContents(): WebContents | null {
    return this.view?.webContents ?? null;
  }

  show(url: string): void {
    const target = parseHttpUrl(url);

    if (this.view) {
      if (this.currentUrl !== target) {
        this.currentUrl = target;
        this.load(target);
      }
      this.view.setVisible(true);
    } else {
      configureSession();
      const view = new WebContentsView({
        webPreferences: {
          partition: WORKS_PARTITION,
          preload: this.preloadPath,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      // 크기 0으로 붙인 뒤 UI가 영역 좌표를 보내면 맞춘다
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      view.webContents.setWindowOpenHandler(({ url: popupUrl }) => {
        // 로그인(SSO)·미리보기 등 페이지가 여는 창은 같은 세션으로 허용, 그 외 스킴은 OS에 넘긴다
        if (/^https?:/i.test(popupUrl)) return { action: 'allow' };
        void shell.openExternal(popupUrl).catch(() => {});
        return { action: 'deny' };
      });
      attachContextMenu(view.webContents);
      this.win.contentView.addChildView(view);
      this.view = view;
      this.currentUrl = target;
      this.load(target);
    }
    this.notifyVisibility(true);
  }

  private load(url: string): void {
    // 리디렉션 도중 취소(ERR_ABORTED) 등은 페이지가 스스로 처리하므로 무시한다
    this.view?.webContents.loadURL(url).catch(() => {});
  }

  close(): void {
    if (!this.view) return;
    this.destroy();
    this.notifyVisibility(false);
  }

  /** 창이 닫힐 때 UI에 알리지 않고 정리한다 */
  destroy(): void {
    const view = this.view;
    if (!view) return;
    this.view = null;
    this.currentUrl = null;
    if (!this.win.isDestroyed()) this.win.contentView.removeChildView(view);
    if (!view.webContents.isDestroyed()) view.webContents.close();
  }

  setHidden(hidden: boolean): void {
    this.view?.setVisible(!hidden);
  }

  /** UI가 보낸 CSS 픽셀 좌표를 창 좌표(DIP)로 바꿔 적용한다 */
  setBounds(bounds: Bounds, zoomFactor: number): void {
    const px = (n: number) => Math.max(0, Math.round(n * zoomFactor));
    this.view?.setBounds({
      x: px(bounds.x),
      y: px(bounds.y),
      width: px(bounds.width),
      height: px(bounds.height),
    });
  }

  async extractFailedFiles(): Promise<ExtractResult> {
    const wc = this.requireWebContents('네이버 웍스 웹뷰가 열려있지 않습니다. 먼저 네이버 웍스를 열어주세요.');
    const raw = (await wc.executeJavaScript(EXTRACT_SCRIPT)) as Partial<ExtractResult> | null;
    const files = Array.isArray(raw?.files) ? raw.files.filter((f): f is string => typeof f === 'string') : [];
    if (files.length === 0) {
      throw new Error('실패한 파일을 찾을 수 없습니다. 업로드 실패 창이 열려있는지 확인해주세요.');
    }
    return { files, folderName: typeof raw?.folderName === 'string' ? raw.folderName : null };
  }

  async toggleTestFailureLayer(): Promise<'added' | 'removed'> {
    const wc = this.requireWebContents('네이버 웍스 웹뷰가 열려있지 않습니다.');
    return (await wc.executeJavaScript(TOGGLE_TEST_LAYER_SCRIPT)) as 'added' | 'removed';
  }

  private requireWebContents(message: string): WebContents {
    const wc = this.view?.webContents;
    if (!wc || wc.isDestroyed()) throw new Error(message);
    return wc;
  }

  private notifyVisibility(open: boolean): void {
    if (!this.win.isDestroyed()) this.win.webContents.send(UiEvent.worksVisibility, open);
  }
}
