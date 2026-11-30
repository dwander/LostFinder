# 아키텍처

LostFinder의 내부 구조와 주요 동작 흐름을 설명합니다. 실행·빌드 방법은 [개발 가이드](development.md)를 참고하세요.

- [전체 구조](#전체-구조)
- [기술 스택 결정](#기술-스택-결정)
- [디렉터리 구조](#디렉터리-구조)
- [창과 뷰 구성](#창과-뷰-구성)
- [주요 동작 흐름](#주요-동작-흐름)
- [네이버 웍스 DOM 의존성](#네이버-웍스-dom-의존성)
- [IPC 채널](#ipc-채널)
- [보안 설정](#보안-설정)

---

## 전체 구조

LostFinder는 Electron 앱입니다. 창 하나에 **UI 화면**과 **네이버 웍스 뷰**를 겹쳐 띄우는 구조가 핵심입니다.

- **UI** (`BrowserWindow`의 webContents) — SvelteKit으로 만든 앱 화면. 상태 관리와 화면 로직은 대부분 `+page.svelte` 한 파일에 있습니다.
- **네이버 웍스 뷰** (`WebContentsView`) — 네이버 웍스 드라이브 외부 URL을 띄운 네이티브 뷰. UI 화면의 특정 영역 위에 정확히 겹쳐 배치됩니다.
- **메인 프로세스** (`electron/main.ts` 외) — 파일 시스템 작업(검색·복사·설정 저장), 대화상자, 네이버 웍스 뷰 제어를 IPC로 제공합니다.
- **프리로드 2개** — UI용(`preload-ui.ts`)은 `window.lostfinder` API를 노출하고, 네이버 웍스용(`preload-works.ts`)은 페이지에 아무것도 노출하지 않은 채 드롭 경로와 실패 창만 관찰합니다.

```
UI (Svelte)  ── window.lostfinder ──┐
   ↑ webContents.send(이벤트)        │ ipcRenderer.invoke
메인 프로세스 (electron/*.ts) ←──────┘
   │ executeJavaScript (추출·테스트 레이어)
   ↓                    ↑ ipcRenderer.send (드롭 경로, 실패 창 감지)
네이버 웍스 뷰 (외부 페이지) + preload-works

메인 프로세스 ── node:fs ──→ 로컬 파일 시스템
```

---

## 기술 스택 결정

2026-11 [기술 스택 재검토 보고서](../reports/LostFinder%20크로스플랫폼%20기술%20스택%20재검토.md)를 바탕으로 Tauri 2(WebView2/WKWebView)에서 **Electron 45**로 옮겼습니다.

**왜 Electron인가** — 앱의 가치는 전부 네이버 웍스 웹 UI(DOM)에 달려 있고, 네이버 웍스는 PC 웹으로 Chrome·Edge(Chromium)만 공식 지원합니다. Tauri는 macOS에서 WKWebView(WebKit)를 쓰므로 macOS판만 미지원 엔진 위에서 돌게 되고, 드롭 처리에는 `tauri-runtime-wry` 포크가, 자식 웹뷰에는 방향키 제어문자 버그(tauri #10194) 대응이 필요했습니다. Electron은 두 OS에서 같은 Chromium을 쓰고, 필요한 기능이 모두 문서화된 안정 API에 대응합니다.

| 요구사항 | Tauri 2 (이전) | Electron (현재) |
|----------|---------------|-----------------|
| 네이버 웍스 엔진 | Win Chromium / mac WebKit(미지원) | 두 OS 모두 Chromium |
| 드롭 경로 + 페이지 업로드 | Win: 드롭을 가로챈 뒤 CDP로 재연 / mac: 포크 필요 | 프리로드가 경로만 읽고 드롭은 그대로 통과 (두 OS 같은 코드) |
| 스크립트 반환값 | WebView2 COM `ExecuteScript` (Windows 전용) | `executeJavaScript` Promise |
| 실패 창 감지 | 500ms 폴링 | 프리로드 `MutationObserver` 이벤트 |
| 설정 저장 위치 | 실행 파일 옆 | OS 사용자 데이터 폴더 |
| 앱 크기 | 약 6 MB | 약 120 MB (설치 파일) |

**macOS에서 실제로 확인한 것** (2026-11-30, Electron 45.5.0, Apple Silicon)

- 테스트용 공유 링크로 네이버 웍스 드라이브가 정상 로드되고, UA는 `Electron/` 토큰 없는 Chrome 156 형식으로 전달됨
- Finder에서 폴더를 실제 OS 드래그로 놓았을 때 `webUtils.getPathForFile`이 **폴더의 절대 경로**를 돌려주고, 같은 드롭으로 네이버 웍스 업로드(하위 폴더 포함)가 시작·완료됨 — 보고서가 미검증으로 남긴 부분
- 테스트 실패 레이어 → 자동 감지 → 추출 → 파일 매칭 → 구조 유지 백업, 사용법 팝업 동안 뷰 숨김, Finder로 폴더 열기, 창 위치·설정 저장
- `electron-builder`로 macOS `.dmg`(arm64·x64)와 Windows `.exe`(NSIS) 생성, 패키징된 macOS 앱 실행

**Windows** — macOS에서 교차 빌드한 설치 파일(`.exe`)로 Windows 실행을 확인했습니다 (2026-11-30).

**아직 확인하지 않은 것** — 로그인이 필요한 일반 네이버 웍스 주소(SSO 포함), 실제 업로드 실패로 열린 `올리기 실패` 창(macOS에서는 테스트 레이어로만 확인).

---

## 디렉터리 구조

```
LostFinder/
├── electron/                       메인 프로세스·프리로드 (TypeScript, esbuild로 번들)
│   ├── main.ts                     진입점: 창 생성, app:// 프로토콜, IPC 등록, 메뉴
│   ├── works.ts                    네이버 웍스 뷰(WebContentsView) 생성·배치·스크립트 실행
│   ├── works-dom.ts                네이버 웍스 DOM 선택자, 추출·테스트 레이어 스크립트
│   ├── preload-ui.ts               UI 프리로드: window.lostfinder API
│   ├── preload-works.ts            네이버 웍스 프리로드: 드롭 경로 수집, 실패 창 감지
│   ├── files.ts                    파일 찾기·백업·폴더 탐색
│   ├── settings.ts                 설정·창 상태 저장 (사용자 데이터 폴더)
│   ├── context-menu.ts             입력란용 오른쪽 클릭 메뉴
│   ├── ipc.ts                      IPC 채널 이름
│   └── tsconfig.json
├── src/                            UI (SvelteKit, SPA 모드)
│   ├── routes/
│   │   ├── +page.svelte            화면 전체와 앱 로직
│   │   ├── +layout.svelte          전역 CSS 로드
│   │   └── +layout.ts              SSR 끔 (ssr = false)
│   ├── lib/
│   │   ├── api.ts                  window.lostfinder 접근, 오류 메시지 변환
│   │   ├── types.ts                UI·메인 공용 타입 (LostFinderApi 등)
│   │   ├── components/             FolderPicker, FileList, StatusBar
│   │   └── stores/appState.ts      현재 사용하지 않음 (기술 부채 참고)
│   ├── app.html
│   └── app.css                     Tailwind 진입점
├── scripts/
│   ├── build-electron.mjs          electron/*.ts → dist-electron/*.cjs
│   └── dev.mjs                     개발 모드 (Vite 개발 서버 + Electron)
├── resources/                      앱 아이콘 (icns, ico)
├── electron-builder.yml            설치 파일 빌드 설정
├── static/                         정적 파일 (favicon 등)
└── docs/                           문서
```

빌드 산출물: `build/`(UI), `dist-electron/`(메인·프리로드), `release/`(설치 파일). 모두 git에서 제외됩니다.

---

## 창과 뷰 구성

```
BrowserWindow "LostFinder"     기본 1200×800, 최소 900×600
├── webContents                UI. app://lostfinder/ (개발 모드는 Vite 주소)
└── WebContentsView            네이버 웍스. 열기 버튼을 누를 때 생성, 닫기 버튼을 누를 때 제거
                               partition: persist:works (로그인 유지)
```

- UI 정적 파일은 `app://lostfinder/` 커스텀 프로토콜로 제공합니다(`registerAppProtocol`). `build/` 밖의 경로 요청은 거부하고, 없는 경로는 `index.html`로 돌려줍니다(SPA).
- 창 위치·크기는 `settings.ts`가 `window-state.json`에 저장하고 시작할 때 복원합니다. 저장된 위치가 연결되지 않은 모니터에 있으면 크기만 씁니다.
- 프로세스는 하나만 실행됩니다(`requestSingleInstanceLock`). 두 번째 실행은 기존 창을 앞으로 가져옵니다.

### 네이버 웍스 뷰 위치 동기화

네이버 웍스 뷰는 UI 화면의 `browserAreaRef` 영역(본문 왼쪽 큰 영역)에 정확히 겹쳐야 합니다.

1. `works.show(url)`이 크기 0으로 뷰를 만들고 `works-visibility: true`를 보냅니다.
2. UI가 이벤트를 받으면 `browserAreaRef.getBoundingClientRect()`로 영역을 계산해 `works.setBounds`를 호출합니다.
3. 이후 `ResizeObserver`와 `window` `resize` 이벤트로 영역이 바뀔 때마다 다시 호출합니다.

UI가 보내는 값은 CSS 픽셀이고, 메인 프로세스가 UI의 확대 배율(`getZoomFactor`)을 곱해 반올림한 뒤 `setBounds`에 넘깁니다. 디스플레이 배율(150%, 200% 등)은 Electron이 DIP 단위로 처리하므로 따로 계산하지 않습니다.

### 주의: 네이티브 뷰는 항상 HTML 위에 그려진다

네이버 웍스 뷰는 별도의 네이티브 뷰입니다. UI의 HTML은 CSS `z-index`와 관계없이 그 **아래**에 그려집니다. 그래서 화면 중앙에 뜨는 모달은 네이버 웍스 영역에 가려집니다.

사용법 팝업은 열려 있는 동안 `works.setHidden(true)`로 뷰를 숨깁니다(`setVisible(false)`라서 페이지 상태는 유지). **새 HTML 모달·드롭다운·토스트를 네이버 웍스 영역 위에 띄우려면 같은 처리가 필요합니다.** 시스템 대화상자(`api.confirm`, `api.selectFolder`)는 별도 창이라 영향을 받지 않습니다.

---

## 주요 동작 흐름

### 1. 네이버 웍스 열기·닫기

| 동작 | API | 처리 |
|------|-----|------|
| 열기 | `works.show(url)` | http(s) URL만 허용. 뷰가 없으면 만들고, 있으면 URL이 바뀌었을 때만 다시 로드 |
| 닫기 | `works.close()` | 뷰를 창에서 떼고 webContents를 닫음. 다시 열면 새로 만듦 (로그인은 파티션에 남음) |
| 일시 숨김 | `works.setHidden(hidden)` | 모달용. 표시만 바꿈 |

열기·닫기 결과는 `works-visibility` 이벤트로 UI에 알립니다. UI는 시작할 때 `works.isOpen()`으로 상태를 한 번 맞춥니다(UI만 새로고침된 경우 대비).

네이버 웍스 세션에는 다음을 설정합니다(`works.ts`의 `configureSession`).

- **User-Agent** — 기본 UA에서 `Electron/…`, `LostFinder/…` 토큰을 빼서 일반 Chrome UA로 보냅니다.
- **권한 요청** — 클립보드 쓰기·전체 화면만 허용하고 알림·위치·카메라 등은 거부합니다.
- **새 창** — 페이지가 여는 http(s) 창(로그인, 미리보기 등)은 같은 세션으로 허용하고, 그 밖의 스킴은 OS 기본 앱으로 넘깁니다.

### 2. 드래그앤드롭

**네이버 웍스 영역에 드롭** — Electron은 OS 드롭을 페이지에 그대로 전달합니다. `preload-works.ts`가 `window`의 capture 단계 `drop` 리스너에서 `webUtils.getPathForFile`로 절대 경로만 읽고(`preventDefault` 호출 안 함), 같은 이벤트는 네이버 웍스 페이지 핸들러로 이어져 업로드가 시작됩니다. 폴더도 절대 경로가 나옵니다.

```
탐색기·Finder에서 드롭
  → preload-works: drop(capture) → 경로 수집 → ipc works-preload:drop
  │                                └→ 네이버 웍스 페이지: 일반 드롭으로 업로드
  → main: 보낸 쪽이 현재 네이버 웍스 뷰인지 확인 → UI에 works-drop(paths)
  → UI: 첫 경로가 폴더면 원본 폴더로, 파일이면 그 상위 폴더로 지정
```

**UI 화면에 드롭** — UI는 `window`의 `dragover`/`drop`을 직접 처리합니다. 설정 영역 위면 테두리를 강조하고, 놓으면 `api.getPathForFile`로 경로를 얻어 폴더일 때 원본 폴더로 지정합니다. 그 밖의 위치에는 드롭할 수 없습니다(`dropEffect = 'none'`).

### 3. 업로드 실패 감지

`preload-works.ts`가 페이지마다 `MutationObserver`를 붙여 `.ly_upload_fail .upload_list li`가 나타나는지 봅니다. 프리로드는 페이지를 새로 로드할 때마다 다시 실행되므로 다시 주입할 필요가 없습니다.

1. 실패 항목이 처음 나타나면 300ms 뒤(목록이 채워질 시간) 한 번 `works-preload:failure-detected`를 보냅니다. 업로드 중에는 DOM이 계속 바뀌므로 debounce가 아니라 한 번만 예약합니다.
2. 실패 항목이 사라지면(창을 닫으면) 상태를 초기화합니다. 다음에 다시 열리면 또 감지됩니다.
3. UI가 `works-failure-detected`를 받으면 실패 목록 추출(아래 4번)을 실행합니다. 다른 작업 중이면 그 작업이 끝난 뒤 이어서 실행합니다.

### 4. 실패 목록 추출

`works.extractFailedFiles()`가 네이버 웍스 뷰에서 `EXTRACT_SCRIPT`(`works-dom.ts`)를 `executeJavaScript`로 실행해 `{ files, folderName }`을 그대로 돌려받습니다. 목록이 비어 있으면 "업로드 실패 창이 열려있는지 확인" 오류를 돌려줍니다.

### 5. 원본 폴더 보정

추출 결과의 `folderName`(실패 창의 업로드 대상 폴더명)이 현재 원본 폴더 이름과 다르면(NFC 정규화 후 비교) `findFolderByName`을 호출합니다.

- 원본 폴더 이름 자체가 같으면 그대로 반환합니다.
- 아니면 부모 폴더로 한 단계씩 올라가며 **각 조상 폴더의 바로 아래 하위 폴더**에서 이름이 같은 폴더를 찾습니다. (형제 → 부모의 형제 → …, 첫 일치 반환)

찾으면 UI가 시스템 확인 대화상자(`api.confirm`)로 변경 여부를 묻습니다.

### 6. 파일 매칭

`findFiles(sourcePath, fileNames)`(`files.ts`)가 원본 폴더 하위 전체를 깊이 우선으로 순회하며 파일명을 비교합니다.

- 비교 전에 양쪽을 **NFC로 정규화**하고 **영문 대소문자만** 무시합니다. macOS 파일 시스템의 한글 이름(NFD)과 네이버 웍스 화면의 이름(NFC)이 달라도 일치합니다.
- 각 실패 파일명은 **처음 발견된 파일 하나**와 매칭됩니다. 실패 목록에 같은 이름이 여러 번 있으면 발견 순서대로 하나씩 배정합니다.
- 모든 항목을 찾으면 순회를 멈춥니다. 읽을 수 없는 폴더와 심볼릭 링크는 건너뜁니다.
- 결과는 `FailedFile { name, found, sourcePath, relativePath }` 배열입니다. `relativePath`는 원본 폴더 기준 상대 경로입니다.

### 7. 백업

`backupFiles(backupPath, files)`는 `found`인 파일을 `backupPath/relativePath`로 복사합니다.

- 필요한 상위 폴더를 만들고, 같은 경로에 파일이 있으면 덮어씁니다.
- 상대 경로가 백업 폴더 밖을 가리키면 복사하지 않고 실패로 셉니다.
- 파일마다 `backup-progress`를 보내고, UI는 상태 표시줄 진행률로 표시합니다.
- 결과는 `{ copied, failed }`이고, UI는 실패가 있으면 개수를 함께 표시합니다.

### 8. 설정 저장·불러오기

- 설정은 OS 사용자 데이터 폴더의 `settings.json`에 저장합니다. (macOS `~/Library/Application Support/LostFinder/`, Windows `%APPDATA%\LostFinder\`)
- 임시 파일에 쓴 뒤 이름을 바꿔, 쓰는 도중 종료되어도 파일이 깨지지 않게 합니다. 읽을 때는 타입이 맞지 않는 값을 기본값으로 바꿉니다(`sanitizeSettings`).
- UI는 값이 바뀔 때마다 전체 설정을 저장합니다. 저장에 실패하면 상태 표시줄에 표시합니다.
- 불러올 때 `sourcePath`가 없어졌으면 `findValidParentPath`로 존재하는 가장 가까운 상위 폴더를 씁니다.
- `autoBackupPath`가 켜져 있으면 백업 폴더는 저장값 대신 `<sourcePath>_backup`으로 계산합니다.

---

## 네이버 웍스 DOM 의존성

실패 감지와 목록 추출은 네이버 웍스 페이지의 CSS 클래스에 직접 의존합니다. **네이버 웍스가 화면 구조를 바꾸면 가장 먼저 깨지는 부분**입니다. 선택자는 모두 `electron/works-dom.ts`의 `SELECTORS` 한 곳에 있고, 프리로드(감지)와 추출 스크립트가 함께 씁니다.

| 키 | 선택자 | 용도 |
|----|--------|------|
| `failureLayer` | `.ly_upload_fail` | 실패 레이어 (테스트 레이어 토글) |
| `failureItem` | `.ly_upload_fail .upload_list li` | 실패 창 감지 |
| `failureTitle` | `.ly_upload_fail .upload_list li .info_area .title` | 실패 파일명 (`title` 속성, 없으면 텍스트) |
| `targetFolder` | `.ly_upload_fail .target_location .file_name` | 업로드 대상 폴더명 |

페이지(main world)에는 전역 변수를 심지 않습니다. 감지 상태는 프리로드의 격리된 환경(isolated world)에만 있습니다.

---

## IPC 채널

채널 이름은 `electron/ipc.ts`, API 타입은 `src/lib/types.ts`의 `LostFinderApi`에 있습니다. UI에서는 `$lib/api`의 `api`로 부릅니다.

**UI → 메인 (`invoke`)** — 응답은 `{ ok, value | error }` 형식이고, 프리로드가 풀어서 실패 시 `Error(message)`를 던집니다. 메인은 UI 창에서 온 호출만 처리합니다.

| API | 채널 | 반환 | 설명 |
|-----|------|------|------|
| `loadSettings()` | `settings:load` | `AppSettings` | 설정 읽기. 없거나 깨졌으면 기본값 |
| `saveSettings(settings)` | `settings:save` | — | 설정 쓰기 |
| `selectFolder(title)` | `dialog:select-folder` | `string \| null` | 폴더 선택 대화상자 |
| `confirm(options)` | `dialog:confirm` | `boolean` | 확인 대화상자 |
| `openFolder(path)` | `fs:open-folder` | — | 탐색기·Finder로 폴더 열기 (`shell.openPath`) |
| `isDirectory(path)` | `fs:is-directory` | `boolean` | 폴더 여부 |
| `findValidParentPath(path)` | `fs:find-valid-parent-path` | `string \| null` | 존재하는 가장 가까운 상위 경로 |
| `findFolderByName(base, name)` | `fs:find-folder-by-name` | `string \| null` | 조상 폴더를 따라 같은 이름 폴더 탐색 |
| `findFiles(source, names)` | `fs:find-files` | `FailedFile[]` | 원본 폴더에서 파일 매칭 |
| `backupFiles(backup, files)` | `fs:backup-files` | `{ copied, failed }` | 백업 복사 |
| `works.show(url)` | `works:show` | — | 뷰 생성 또는 URL 이동 |
| `works.close()` | `works:close` | — | 뷰 제거 |
| `works.setHidden(hidden)` | `works:set-hidden` | — | 일시 숨김·복원 |
| `works.isOpen()` | `works:is-open` | `boolean` | 열림 여부 |
| `works.setBounds(bounds)` | `works:set-bounds` | — | 위치·크기 (CSS 픽셀) |
| `works.extractFailedFiles()` | `works:extract` | `{ files, folderName }` | 실패 목록 추출 |
| `works.toggleTestFailureLayer()` | `works:toggle-test-layer` | `'added' \| 'removed'` | 개발용 가짜 실패 레이어 |

**메인 → UI (이벤트)** — 구독 함수는 해제 함수를 돌려줍니다.

| API | 채널 | 페이로드 | 용도 |
|-----|------|----------|------|
| `onBackupProgress` | `backup-progress` | `{ current, total, percent, fileName }` | 백업 진행률 |
| `works.onVisibilityChange` | `works-visibility` | `boolean` | 네이버 웍스 열림·닫힘 |
| `works.onDrop` | `works-drop` | `string[]` | 네이버 웍스 영역 드롭 경로 |
| `works.onFailureDetected` | `works-failure-detected` | — | 실패 창 열림 |

**네이버 웍스 프리로드 → 메인 (`send`)** — 메인은 현재 떠 있는 네이버 웍스 뷰에서 온 메시지만 받습니다(팝업 창 등 무시).

| 채널 | 페이로드 |
|------|----------|
| `works-preload:drop` | `string[]` |
| `works-preload:failure-detected` | — |

---

## 보안 설정

| 대상 | 설정 |
|------|------|
| UI 창 | `sandbox`, `contextIsolation`, `nodeIntegration: false`. 앱 주소 밖으로 이동 금지, 새 창은 열지 않고 http(s)만 기본 브라우저로 |
| 네이버 웍스 뷰 | `sandbox`, `contextIsolation`, 전용 파티션 `persist:works`. 페이지에 노출하는 API 없음, 권한 요청은 허용 목록만 |
| `<webview>` 태그 | 모든 webContents에서 차단 |
| IPC | UI 창·현재 네이버 웍스 뷰 외의 발신자 거부, 인자 타입 검사 |
