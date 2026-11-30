import type { LostFinderApi } from './types';

declare global {
  interface Window {
    /** Electron 프리로드(electron/preload-ui.ts)가 노출하는 API */
    lostfinder: LostFinderApi;
  }
}

/** Electron 밖(브라우저에서 `npm run dev:web`)에서는 undefined */
export const api: LostFinderApi = typeof window !== 'undefined' ? window.lostfinder : (undefined as never);

/** 상태 표시줄에 보여 줄 오류 메시지 */
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
