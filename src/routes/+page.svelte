<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { load, Store } from '@tauri-apps/plugin-store';
  import { onMount } from 'svelte';
  import FolderPicker from '$lib/components/FolderPicker.svelte';
  import FileList from '$lib/components/FileList.svelte';
  import StatusBar from '$lib/components/StatusBar.svelte';

  interface FailedFile {
    name: string;
    found: boolean;
    sourcePath?: string;
    relativePath?: string;
  }

  interface AppSettings {
    sourcePath: string;
    backupPath: string;
    autoBackupPath: boolean;
    naverDriveUrl: string;
  }

  const DEFAULT_NAVER_DRIVE_URL = 'https://ndrive.naver.com';

  // Svelte 5 state
  let sourcePath = $state('');
  let backupPath = $state('');
  let autoBackupPath = $state(true);
  let naverDriveUrl = $state(DEFAULT_NAVER_DRIVE_URL);
  let failedFiles = $state<FailedFile[]>([]);
  let status = $state('준비됨');
  let isProcessing = $state(false);
  let showSettings = $state(false);
  let store: Store | null = null;

  // Derived
  let foundFiles = $derived(failedFiles.filter(f => f.found));

  onMount(async () => {
    await loadSettings();
  });

  async function loadSettings() {
    try {
      store = await load('settings.json', { autoSave: true });
      const settings = await store.get<AppSettings>('appSettings');
      if (settings) {
        naverDriveUrl = settings.naverDriveUrl || DEFAULT_NAVER_DRIVE_URL;
        autoBackupPath = settings.autoBackupPath ?? true;

        // 원본 폴더 유효성 검사 - 존재하지 않으면 부모 폴더 탐색
        if (settings.sourcePath) {
          const validPath = await invoke<string | null>('find_valid_parent_path', { path: settings.sourcePath });
          if (validPath) {
            sourcePath = validPath;
            if (validPath !== settings.sourcePath) {
              status = `원본 폴더가 이동됨. 가장 가까운 폴더로 설정: ${validPath}`;
            }
          }
        }

        // 백업 폴더도 유효성 검사
        if (settings.backupPath && !autoBackupPath) {
          const validBackupPath = await invoke<string | null>('find_valid_parent_path', { path: settings.backupPath });
          if (validBackupPath) {
            backupPath = validBackupPath;
          }
        } else if (autoBackupPath && sourcePath) {
          backupPath = sourcePath + '_backup';
        }
      }
    } catch (error) {
      console.error('설정 로드 실패:', error);
    }
  }

  async function saveSettings() {
    if (!store) return;
    try {
      await store.set('appSettings', {
        sourcePath,
        backupPath,
        autoBackupPath,
        naverDriveUrl
      } as AppSettings);
    } catch (error) {
      console.error('설정 저장 실패:', error);
    }
  }

  function handleSourcePathChange(path: string) {
    sourcePath = path;
    if (autoBackupPath && path) {
      backupPath = path + '_backup';
    }
    saveSettings();
  }

  function handleBackupPathChange(path: string) {
    backupPath = path;
    saveSettings();
  }

  function handleAutoBackupChange(e: Event) {
    const checked = (e.target as HTMLInputElement).checked;
    autoBackupPath = checked;
    if (checked && sourcePath) {
      backupPath = sourcePath + '_backup';
    }
    saveSettings();
  }

  function handleNaverDriveUrlChange(e: Event) {
    naverDriveUrl = (e.target as HTMLInputElement).value;
    saveSettings();
  }

  function toggleSettings() {
    showSettings = !showSettings;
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
  <header class="px-4 py-3 bg-white border-b border-gray-300 shadow-sm flex items-center justify-between">
    <div>
      <h1 class="text-lg font-bold text-gray-800">LostFinder</h1>
      <p class="text-xs text-gray-500">네이버 드라이브 업로드 실패 파일 복구 도구</p>
    </div>
    <button
      onclick={toggleSettings}
      class="p-2 rounded-md hover:bg-gray-100 transition-colors"
      title="설정"
    >
      <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
        <path stroke-linecap="round" stroke-linejoin="round" d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z" />
        <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    </button>
  </header>

  <main class="flex-1 flex flex-col p-4 gap-4 overflow-hidden">
    {#if showSettings}
    <section class="bg-white rounded-lg border border-gray-300 p-4 space-y-3">
      <div class="flex items-center justify-between mb-3">
        <h2 class="text-sm font-semibold text-gray-700">설정</h2>
        <button onclick={toggleSettings} class="text-gray-400 hover:text-gray-600">
          <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <div class="space-y-2">
        <label class="block text-sm font-medium text-gray-600">네이버 드라이브 URL</label>
        <input
          type="url"
          value={naverDriveUrl}
          oninput={handleNaverDriveUrlChange}
          placeholder="https://ndrive.naver.com"
          class="w-full px-3 py-2 text-sm border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <FolderPicker label="원본 폴더" path={sourcePath} onSelect={handleSourcePathChange} disabled={isProcessing} />
      <FolderPicker label="백업 폴더" path={backupPath} onSelect={handleBackupPathChange} disabled={isProcessing || autoBackupPath} />
      <label class="flex items-center gap-2 ml-22 text-sm text-gray-600">
        <input type="checkbox" checked={autoBackupPath} onchange={handleAutoBackupChange} disabled={isProcessing} class="rounded border-gray-300 text-blue-600" />
        원본 폴더 옆에 자동 생성
      </label>
    </section>
    {/if}

    <section class="flex-1 flex gap-4 overflow-hidden">
      <div class="flex-1 flex flex-col bg-white rounded-lg border border-gray-300 overflow-hidden">
        <div class="flex items-center justify-between px-4 py-2 bg-gray-100 border-b border-gray-300">
          <h3 class="text-sm font-medium text-gray-700">네이버 드라이브</h3>
          <button onclick={extractFailedFiles} disabled={isProcessing} class="px-3 py-1.5 text-sm font-medium text-white bg-orange-500 rounded-md hover:bg-orange-600 disabled:bg-gray-400 disabled:cursor-not-allowed">
            실패 목록 가져오기
          </button>
        </div>
        <div class="flex-1 relative">
          {#if naverDriveUrl}
            <iframe
              src={naverDriveUrl}
              title="네이버 드라이브"
              class="w-full h-full border-0"
              sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox"
            ></iframe>
          {:else}
            <div class="flex-1 bg-gray-200 flex items-center justify-center h-full">
              <div class="text-center text-gray-500">
                <p class="text-lg mb-2">네이버 드라이브 URL을 설정하세요</p>
                <p class="text-sm">설정 버튼을 클릭하여 URL을 입력해주세요</p>
              </div>
            </div>
          {/if}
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
