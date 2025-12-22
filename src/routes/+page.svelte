<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import FolderPicker from '$lib/components/FolderPicker.svelte';
  import FileList from '$lib/components/FileList.svelte';
  import StatusBar from '$lib/components/StatusBar.svelte';

  interface FailedFile {
    name: string;
    found: boolean;
    sourcePath?: string;
    relativePath?: string;
  }

  // Svelte 5 state
  let sourcePath = ('');
  let backupPath = ('');
  let autoBackupPath = (true);
  let failedFiles = <FailedFile[]>([]);
  let status = ('준비됨');
  let isProcessing = (false);

  // Derived
  let foundFiles = (failedFiles.filter(f => f.found));

  function handleSourcePathChange(path: string) {
    sourcePath = path;
    if (autoBackupPath && path) {
      backupPath = path + '_backup';
    }
  }

  function handleBackupPathChange(path: string) {
    backupPath = path;
  }

  function handleAutoBackupChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    autoBackupPath = checked;
    if (checked && sourcePath) {
      backupPath = sourcePath + '_backup';
    }
  }

  function clearFiles() {
    failedFiles = [];
  }

  async function extractFailedFiles() {
    isProcessing = true;
    status = '실패 목록 추출 중...';
    try {
      const files: string[] = await invoke('extract_failed_files');
      if (files.length === 0) {
        status = '실패한 파일을 찾지 못했습니다.';
        return;
      }
      if (sourcePath) {
        const result = await invoke('find_files', { sourcePath, fileNames: files }) as FailedFile[];
        failedFiles = result;
        status = files.length + '개 파일 중 ' + result.filter(f => f.found).length + '개 찾음';
      } else {
        failedFiles = files.map(name => ({ name, found: false }));
        status = files.length + '개 파일 발견. 원본 폴더를 선택하세요.';
      }
    } catch (error) {
      status = '오류: ' + error;
    } finally {
      isProcessing = false;
    }
  }

  async function startBackup() {
    if (!sourcePath || !backupPath) {
      status = '원본 폴더와 백업 폴더를 선택하세요.';
      return;
    }
    const filesToBackup = failedFiles.filter(f => f.found);
    if (filesToBackup.length === 0) {
      status = '백업할 파일이 없습니다.';
      return;
    }
    isProcessing = true;
    status = '백업 중...';
    try {
      const result = await invoke('backup_files', { sourcePath, backupPath, files: filesToBackup }) as { copied: number };
      status = '백업 완료: ' + result.copied + '개 파일';
    } catch (error) {
      status = '백업 오류: ' + error;
    } finally {
      isProcessing = false;
    }
  }

  async function openBackupFolder() {
    if (!backupPath) {
      status = '백업 폴더가 설정되지 않았습니다.';
      return;
    }
    try {
      await invoke('open_folder', { path: backupPath });
    } catch (error) {
      status = '폴더 열기 오류: ' + error;
    }
  }
</script>

<div class="flex flex-col h-screen bg-gray-100">
  <header class="px-4 py-3 bg-white border-b border-gray-300 shadow-sm">
    <h1 class="text-lg font-bold text-gray-800">LostFinder</h1>
    <p class="text-xs text-gray-500">네이버 드라이브 업로드 실패 파일 복구 도구</p>
  </header>

  <main class="flex-1 flex flex-col p-4 gap-4 overflow-hidden">
    <section class="bg-white rounded-lg border border-gray-300 p-4 space-y-3">
      <h2 class="text-sm font-semibold text-gray-700 mb-3">설정</h2>
      <FolderPicker label="원본 폴더" path={sourcePath} onSelect={handleSourcePathChange} disabled={isProcessing} />
      <FolderPicker label="백업 폴더" path={backupPath} onSelect={handleBackupPathChange} disabled={isProcessing || autoBackupPath} />
      <label class="flex items-center gap-2 ml-22 text-sm text-gray-600">
        <input type="checkbox" checked={autoBackupPath} onchange={handleAutoBackupChange} disabled={isProcessing} class="rounded border-gray-300 text-blue-600" />
        원본 폴더 옆에 자동 생성
      </label>
    </section>

    <section class="flex-1 flex gap-4 overflow-hidden">
      <div class="flex-1 flex flex-col bg-white rounded-lg border border-gray-300 overflow-hidden">
        <div class="flex items-center justify-between px-4 py-2 bg-gray-100 border-b border-gray-300">
          <h3 class="text-sm font-medium text-gray-700">네이버 드라이브</h3>
          <button onclick={extractFailedFiles} disabled={isProcessing} class="px-3 py-1.5 text-sm font-medium text-white bg-orange-500 rounded-md hover:bg-orange-600 disabled:bg-gray-400 disabled:cursor-not-allowed">
            실패 목록 가져오기
          </button>
        </div>
        <div class="flex-1 bg-gray-200 flex items-center justify-center">
          <div class="text-center text-gray-500">
            <p class="text-lg mb-2">네이버 드라이브 WebView</p>
            <p class="text-sm">Tauri WebView가 여기에 렌더링됩니다</p>
          </div>
        </div>
      </div>
      <div class="w-72 flex flex-col">
        <FileList files={failedFiles} onClear={clearFiles} />
      </div>
    </section>

    <section class="flex items-center justify-center gap-4">
      <button onclick={startBackup} disabled={isProcessing || foundFiles.length === 0} class="px-6 py-2.5 text-sm font-medium text-white bg-green-600 rounded-md hover:bg-green-700 disabled:bg-gray-400 disabled:cursor-not-allowed">
        백업 실행
      </button>
      <button onclick={openBackupFolder} disabled={!backupPath} class="px-6 py-2.5 text-sm font-medium text-gray-700 bg-white border border-gray-300 rounded-md hover:bg-gray-50 disabled:bg-gray-100 disabled:text-gray-400 disabled:cursor-not-allowed">
        백업 폴더 열기
      </button>
    </section>
  </main>

  <StatusBar {status} {isProcessing} />
</div>
