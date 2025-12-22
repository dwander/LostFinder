<script lang="ts">
  import { invoke } from '@tauri-apps/api/core';
  import { listen } from '@tauri-apps/api/event';
  import { load, Store } from '@tauri-apps/plugin-store';
  import { onMount, onDestroy } from 'svelte';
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

  interface WebViewBounds {
    x: number;
    y: number;
    width: number;
    height: number;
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
  let naverWorksVisible = $state(false);
  let progress = $state<number | null>(null);
  let store: Store | null = null;
  let unlistenVisibility: (() => void) | null = null;
  let unlistenProgress: (() => void) | null = null;
  let failureDetectionInterval: ReturnType<typeof setInterval> | null = null;

  // 웹뷰 영역 참조 및 리사이즈 관련
  let browserAreaRef: HTMLDivElement | null = null;
  let resizeObserver: ResizeObserver | null = null;

  // Derived
  let foundFiles = $derived(failedFiles.filter(f => f.found));

  // 웹뷰 영역 좌표 계산 및 전달
  function updateWebViewBounds() {
    if (!browserAreaRef || !naverWorksVisible) return;

    const rect = browserAreaRef.getBoundingClientRect();
    const bounds: WebViewBounds = {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    };

    invoke('update_naver_works_bounds', { bounds }).catch(console.error);
  }

  // ResizeObserver 설정
  function setupResizeObserver() {
    if (resizeObserver) {
      resizeObserver.disconnect();
    }

    resizeObserver = new ResizeObserver(() => {
      updateWebViewBounds();
    });

    if (browserAreaRef) {
      resizeObserver.observe(browserAreaRef);
    }

    // 윈도우 리사이즈도 감지
    window.addEventListener('resize', updateWebViewBounds);
  }

  // 실패 레이어 감지 시작
  async function startFailureDetection() {
    try {
      await invoke('setup_failure_detection');

      // 폴링으로 실패 감지 확인 (500ms 간격)
      if (failureDetectionInterval) {
        clearInterval(failureDetectionInterval);
      }
      failureDetectionInterval = setInterval(async () => {
        if (!naverWorksVisible || isProcessing) return;
        try {
          const detected = await invoke<boolean>('check_failure_detected');
          if (detected) {
            extractFailedFiles();
          }
        } catch {
          // 무시
        }
      }, 500);
    } catch (error) {
      console.error('실패 감지 설정 오류:', error);
    }
  }

  // 실패 레이어 감지 중지
  function stopFailureDetection() {
    if (failureDetectionInterval) {
      clearInterval(failureDetectionInterval);
      failureDetectionInterval = null;
    }
  }

  onMount(async () => {
    await loadSettings();

    // 네이버 웍스 웹뷰 visibility 이벤트 리스너
    unlistenVisibility = await listen<boolean>('naver-works-visibility', (event) => {
      naverWorksVisible = event.payload;
      if (event.payload) {
        // 웹뷰가 보이면 좌표 업데이트 시작
        requestAnimationFrame(() => {
          updateWebViewBounds();
          setupResizeObserver();
        });
        // 실패 감지 시작
        setTimeout(() => startFailureDetection(), 1000);
      } else {
        // 웹뷰가 닫히면 감지 중지
        stopFailureDetection();
      }
    });

    // 현재 상태 확인
    naverWorksVisible = await invoke<boolean>('get_naver_works_visibility');
    if (naverWorksVisible) {
      requestAnimationFrame(() => {
        updateWebViewBounds();
        setupResizeObserver();
      });
      // 실패 감지 시작
      setTimeout(() => startFailureDetection(), 1000);
    }

    // URL이 설정되어 있으면 앱 시작 시 자동으로 네이버 웍스 열기
    if (naverDriveUrl && !naverWorksVisible) {
      // DOM이 완전히 렌더링된 후 열기
      requestAnimationFrame(() => {
        toggleNaverWorks();
      });
    }

    // 백업 진행률 이벤트 리스너
    unlistenProgress = await listen<{ current: number; total: number; percent: number; file_name: string }>('backup-progress', (event) => {
      progress = event.payload.percent;
      status = `백업 중... (${event.payload.current}/${event.payload.total}) ${event.payload.file_name}`;
    });
  });

  onDestroy(() => {
    if (unlistenVisibility) {
      unlistenVisibility();
    }
    if (unlistenProgress) {
      unlistenProgress();
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
    }
    stopFailureDetection();
    window.removeEventListener('resize', updateWebViewBounds);
  });

  async function loadSettings() {
    try {
      store = await load('settings.json');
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
    status = '준비됨';
  }

  async function toggleTestHtml() {
    try {
      await invoke('toggle_test_failure_html');
    } catch (error) {
      status = '테스트 토글 오류: ' + error;
    }
  }

  async function toggleNaverWorks() {
    try {
      if (naverWorksVisible) {
        await invoke('hide_naver_works_webview');
        status = '네이버 웍스 웹뷰가 닫혔습니다.';
      } else {
        await invoke('show_naver_works_webview', { url: naverDriveUrl });
        status = '네이버 웍스 웹뷰가 열렸습니다. 드래그앤드롭으로 파일을 업로드하세요.';
      }
    } catch (error) {
      status = '네이버 웍스 오류: ' + error;
    }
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
    progress = 0;
    status = '백업 시작...';
    try {
      const result = await invoke('backup_files', { sourcePath, backupPath, files: filesToBackup }) as { copied: number };
      progress = 100;
      status = '백업 완료: ' + result.copied + '개 파일';
      // 완료 후 잠시 100% 표시 후 리셋
      setTimeout(() => {
        progress = null;
      }, 1500);
    } catch (error) {
      status = '백업 오류: ' + error;
      progress = null;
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
  <header class="px-4 py-1.5 bg-white border-b border-gray-300 shadow-sm flex items-center justify-between">
    <div class="flex items-center gap-2">
      <h1 class="text-lg font-bold text-gray-800">LostFinder</h1>
      <span class="text-xs text-gray-500">네이버 드라이브 업로드 실패 파일 복구 도구</span>
    </div>
    <div class="flex items-center gap-1">
      <button
        onclick={toggleTestHtml}
        disabled={isProcessing || !naverWorksVisible}
        class="p-2 rounded-md hover:bg-gray-100 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
        title="개발용: 테스트 실패 목록 토글"
      >
        <svg xmlns="http://www.w3.org/2000/svg" class="w-5 h-5 text-gray-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
          <path stroke-linecap="round" stroke-linejoin="round" d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
        </svg>
      </button>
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
    </div>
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
        <div bind:this={browserAreaRef} class="flex-1 bg-gray-50 flex items-center justify-center relative">
          <div class="text-center">
            {#if naverWorksVisible}
              <div class="mb-6">
                <svg xmlns="http://www.w3.org/2000/svg" class="w-16 h-16 mx-auto text-green-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
              </div>
              <p class="text-gray-600 mb-4">네이버 웍스 드라이브가 왼쪽에 표시되고 있습니다.<br/>파일을 드래그앤드롭하여 업로드하세요.</p>
              <button
                onclick={toggleNaverWorks}
                disabled={isProcessing}
                class="px-6 py-3 text-base font-medium text-white bg-red-500 rounded-lg hover:bg-red-600 disabled:bg-gray-400 disabled:cursor-not-allowed shadow-md transition-colors"
              >
                네이버 웍스 닫기
              </button>
            {:else}
              <div class="mb-6">
                <svg xmlns="http://www.w3.org/2000/svg" class="w-16 h-16 mx-auto text-gray-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.5">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M12 21a9.004 9.004 0 008.716-6.747M12 21a9.004 9.004 0 01-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 017.843 4.582M12 3a8.997 8.997 0 00-7.843 4.582m15.686 0A11.953 11.953 0 0112 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0121 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0112 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 013 12c0-1.605.42-3.113 1.157-4.418" />
                </svg>
              </div>
              <p class="text-gray-600 mb-4">네이버 웍스 드라이브를 열어<br/>파일을 업로드하고 실패 목록을 확인하세요</p>
              <button
                onclick={toggleNaverWorks}
                disabled={isProcessing}
                class="px-6 py-3 text-base font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:bg-gray-400 disabled:cursor-not-allowed shadow-md transition-colors"
              >
                네이버 웍스 열기
              </button>
              <p class="text-xs text-gray-400 mt-4">창 왼쪽에 웹뷰로 표시됩니다</p>
            {/if}
          </div>
        </div>
      </div>
      <div class="w-72 flex flex-col">
        <FileList files={failedFiles} {isProcessing} onClear={clearFiles} onExtract={extractFailedFiles} />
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

  <StatusBar {status} {isProcessing} {progress} />
</div>
