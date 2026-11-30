// UI 창의 프리로드 (sandbox + contextIsolation). `window.lostfinder`로 API를 노출한다.
import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { Invoke, UiEvent, type IpcResult } from './ipc';
import type { LostFinderApi, Unsubscribe } from '../src/lib/types';

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const result = (await ipcRenderer.invoke(channel, ...args)) as IpcResult<T>;
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

function subscribe<T>(channel: string, callback: (payload: T) => void): Unsubscribe {
  const listener = (_event: IpcRendererEvent, payload: T) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: LostFinderApi = {
  platform: process.platform,

  getPathForFile: (file) => webUtils.getPathForFile(file),

  loadSettings: () => call(Invoke.loadSettings),
  saveSettings: (settings) => call(Invoke.saveSettings, settings),

  selectFolder: (title) => call(Invoke.selectFolder, title),
  confirm: (options) => call(Invoke.confirm, options),
  openFolder: (path) => call(Invoke.openFolder, path),

  isDirectory: (path) => call(Invoke.isDirectory, path),
  findValidParentPath: (path) => call(Invoke.findValidParentPath, path),
  findFolderByName: (basePath, folderName) => call(Invoke.findFolderByName, basePath, folderName),
  findFiles: (sourcePath, fileNames) => call(Invoke.findFiles, sourcePath, fileNames),
  backupFiles: (backupPath, files) => call(Invoke.backupFiles, backupPath, files),
  onBackupProgress: (callback) => subscribe(UiEvent.backupProgress, callback),

  works: {
    show: (url) => call(Invoke.worksShow, url),
    close: () => call(Invoke.worksClose),
    setHidden: (hidden) => call(Invoke.worksSetHidden, hidden),
    isOpen: () => call(Invoke.worksIsOpen),
    setBounds: (bounds) => call(Invoke.worksSetBounds, bounds),
    extractFailedFiles: () => call(Invoke.worksExtract),
    toggleTestFailureLayer: () => call(Invoke.worksToggleTestLayer),
    onVisibilityChange: (callback) => subscribe(UiEvent.worksVisibility, callback),
    onDrop: (callback) => subscribe(UiEvent.worksDrop, callback),
    onFailureDetected: (callback) => subscribe(UiEvent.worksFailureDetected, callback),
  },
};

contextBridge.exposeInMainWorld('lostfinder', api);
