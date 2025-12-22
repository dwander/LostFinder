import { writable } from 'svelte/store';

export interface FailedFile {
  name: string;
  found: boolean;
  sourcePath?: string;
  relativePath?: string;
}

export interface AppState {
  sourcePath: string;
  backupPath: string;
  autoBackupPath: boolean;
  failedFiles: FailedFile[];
  status: string;
  isProcessing: boolean;
}

function createAppState() {
  const { subscribe, set, update } = writable<AppState>({
    sourcePath: '',
    backupPath: '',
    autoBackupPath: true,
    failedFiles: [],
    status: '준비됨',
    isProcessing: false,
  });

  return {
    subscribe,
    setSourcePath: (path: string) => update(state => {
      const newState = { ...state, sourcePath: path };
      if (state.autoBackupPath) {
        newState.backupPath = path ? `${path}_backup` : '';
      }
      return newState;
    }),
    setBackupPath: (path: string) => update(state => ({ ...state, backupPath: path })),
    setAutoBackupPath: (auto: boolean) => update(state => {
      const newState = { ...state, autoBackupPath: auto };
      if (auto && state.sourcePath) {
        newState.backupPath = `${state.sourcePath}_backup`;
      }
      return newState;
    }),
    setFailedFiles: (files: FailedFile[]) => update(state => ({ ...state, failedFiles: files })),
    setStatus: (status: string) => update(state => ({ ...state, status })),
    setProcessing: (isProcessing: boolean) => update(state => ({ ...state, isProcessing })),
    clearFiles: () => update(state => ({ ...state, failedFiles: [] })),
    reset: () => set({
      sourcePath: '',
      backupPath: '',
      autoBackupPath: true,
      failedFiles: [],
      status: '준비됨',
      isProcessing: false,
    }),
  };
}

export const appState = createAppState();
