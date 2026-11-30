// UI(렌더러)와 Electron 메인·프리로드가 함께 쓰는 타입.
// 런타임 코드는 두지 않는다. (프리로드 번들에 UI 코드가 섞이지 않도록)

export interface FailedFile {
  name: string;
  found: boolean;
  sourcePath?: string;
  relativePath?: string;
}

export interface ExtractResult {
  files: string[];
  folderName: string | null;
}

export interface AppSettings {
  sourcePath: string;
  backupPath: string;
  autoBackupPath: boolean;
  naverDriveUrl: string;
  showTestButton: boolean;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BackupResult {
  copied: number;
  failed: number;
}

export interface BackupProgress {
  current: number;
  total: number;
  percent: number;
  fileName: string;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  detail?: string;
  okLabel: string;
  cancelLabel: string;
}

export type Unsubscribe = () => void;

/** 프리로드가 `window.lostfinder`로 노출하는 API */
export interface LostFinderApi {
  platform: string;

  /** 드롭된 File 객체의 절대 경로 (폴더도 가능) */
  getPathForFile(file: File): string;

  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;

  selectFolder(title: string): Promise<string | null>;
  confirm(options: ConfirmOptions): Promise<boolean>;
  openFolder(path: string): Promise<void>;

  isDirectory(path: string): Promise<boolean>;
  findValidParentPath(path: string): Promise<string | null>;
  findFolderByName(basePath: string, folderName: string): Promise<string | null>;
  findFiles(sourcePath: string, fileNames: string[]): Promise<FailedFile[]>;
  backupFiles(backupPath: string, files: FailedFile[]): Promise<BackupResult>;
  onBackupProgress(callback: (progress: BackupProgress) => void): Unsubscribe;

  works: {
    show(url: string): Promise<void>;
    close(): Promise<void>;
    /** 닫지 않고 일시적으로 숨김 (HTML 모달이 가려지지 않게) */
    setHidden(hidden: boolean): Promise<void>;
    isOpen(): Promise<boolean>;
    setBounds(bounds: Bounds): Promise<void>;
    extractFailedFiles(): Promise<ExtractResult>;
    toggleTestFailureLayer(): Promise<'added' | 'removed'>;

    onVisibilityChange(callback: (open: boolean) => void): Unsubscribe;
    /** 네이버 웍스 영역에 파일·폴더가 드롭됨 (페이지도 같은 드롭을 받아 업로드함) */
    onDrop(callback: (paths: string[]) => void): Unsubscribe;
    /** '올리기 실패' 창이 새로 열림 */
    onFailureDetected(callback: () => void): Unsubscribe;
  };
}
