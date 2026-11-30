// IPC 채널 이름. 메인·프리로드가 함께 쓴다.

/** UI → 메인 (ipcRenderer.invoke) */
export const Invoke = {
  loadSettings: 'settings:load',
  saveSettings: 'settings:save',
  selectFolder: 'dialog:select-folder',
  confirm: 'dialog:confirm',
  openFolder: 'fs:open-folder',
  isDirectory: 'fs:is-directory',
  findValidParentPath: 'fs:find-valid-parent-path',
  findFolderByName: 'fs:find-folder-by-name',
  findFiles: 'fs:find-files',
  backupFiles: 'fs:backup-files',
  worksShow: 'works:show',
  worksClose: 'works:close',
  worksSetHidden: 'works:set-hidden',
  worksIsOpen: 'works:is-open',
  worksSetBounds: 'works:set-bounds',
  worksExtract: 'works:extract',
  worksToggleTestLayer: 'works:toggle-test-layer',
} as const;

/** 메인 → UI (webContents.send) */
export const UiEvent = {
  backupProgress: 'backup-progress',
  worksVisibility: 'works-visibility',
  worksDrop: 'works-drop',
  worksFailureDetected: 'works-failure-detected',
} as const;

/** 네이버 웍스 프리로드 → 메인 (ipcRenderer.send) */
export const WorksMessage = {
  drop: 'works-preload:drop',
  failureDetected: 'works-preload:failure-detected',
} as const;

/** invoke 응답 형식. 오류 메시지를 Electron 접두사 없이 그대로 전달하기 위해 사용 */
export type IpcResult<T> = { ok: true; value: T } | { ok: false; error: string };
