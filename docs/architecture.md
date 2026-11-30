# 아키텍처

LostFinder의 내부 구조와 주요 동작 흐름을 설명합니다. 실행·빌드 방법은 [개발 가이드](development.md)를 참고하세요.

- [전체 구조](#전체-구조)
- [디렉터리 구조](#디렉터리-구조)
- [창과 웹뷰 구성](#창과-웹뷰-구성)
- [주요 동작 흐름](#주요-동작-흐름)
- [네이버 웍스 DOM 의존성](#네이버-웍스-dom-의존성)
- [Tauri 커맨드](#tauri-커맨드)
- [이벤트](#이벤트)
- [플랫폼 제약](#플랫폼-제약)

---

## 전체 구조

LostFinder는 Tauri 2 앱입니다. 창 하나에 웹뷰 두 개를 겹쳐 띄우는 **멀티 웹뷰** 구조가 핵심입니다.

- **UI 웹뷰** (`main`) — SvelteKit으로 만든 앱 화면. 상태 관리와 화면 로직은 대부분 `+page.svelte` 한 파일에 있습니다.
- **네이버 웍스 웹뷰** (`naver-works`) — 네이버 웍스 드라이브 외부 URL을 그대로 띄운 웹뷰. UI 화면의 특정 영역 위에 정확히 겹쳐 배치됩니다.
- **Rust 백엔드** (`lib.rs`) — 파일 시스템 작업(검색·복사·설정 저장)과 네이버 웍스 웹뷰 제어(스크립트 주입, 결과 수집, 드롭 재현)를 커맨드로 제공합니다.

UI는 `invoke()`로 Rust 커맨드를 호출하고, Rust는 `emit()`으로 UI에 이벤트를 보냅니다. UI 웹뷰와 네이버 웍스 웹뷰는 직접 통신하지 않고, 항상 Rust가 WebView2 API로 네이버 웍스 웹뷰에 스크립트를 실행해 결과를 받아 옵니다.

```
UI 웹뷰 (Svelte)
   │  invoke() ↓        ↑ emit() 이벤트
Rust 백엔드 (lib.rs, drop_target.rs)
   │  eval() / ExecuteScript / CallDevToolsProtocolMethod
네이버 웍스 웹뷰 (외부 페이지)

Rust 백엔드 ── walkdir / fs ──→ 로컬 파일 시스템
```

---

## 디렉터리 구조

```
LostFinder/
├── src/                            프론트엔드 (SvelteKit, SPA 모드)
│   ├── routes/
│   │   ├── +page.svelte            화면 전체와 앱 로직 (상태, 이벤트 리스너, invoke 호출)
│   │   ├── +layout.svelte          전역 CSS 로드
│   │   └── +layout.ts              SSR 끔 (ssr = false)
│   ├── lib/components/
│   │   ├── FolderPicker.svelte     경로 표시 + 폴더 선택 대화상자
│   │   ├── FileList.svelte         실패 파일 목록, 목록 지우기·가져오기 버튼
│   │   └── StatusBar.svelte        상태 메시지, 스피너, 진행률 막대
│   ├── lib/stores/appState.ts      현재 사용하지 않음 (기술 부채 참고)
│   ├── app.html
│   └── app.css                     Tailwind 진입점
├── src-tauri/                      백엔드 (Rust)
│   ├── src/lib.rs                  모든 커맨드, 창·웹뷰 생성 (run)
│   ├── src/drop_target.rs          CDP로 드롭 이벤트 재현 (Windows 전용)
│   ├── src/main.rs                 진입점
│   ├── capabilities/default.json   UI 웹뷰 권한
│   └── tauri.conf.json             앱·번들 설정
├── static/                         정적 파일 (favicon 등)
└── docs/                           문서
```

프론트엔드는 `@sveltejs/adapter-static`으로 `build/`에 정적 파일을 만들고, Tauri가 이를 UI 웹뷰에 로드합니다.

---

## 창과 웹뷰 구성

`tauri.conf.json`의 `app.windows`는 비어 있고, 창과 웹뷰는 모두 `lib.rs`의 `run()` → `setup`에서 코드로 만듭니다. 멀티 웹뷰 API(`Window::add_child`)를 쓰기 위해 `tauri` 크레이트에 `unstable` 기능을 켜 두었습니다.

```
Window "main"           WindowBuilder로 생성, 기본 1200×800, 최소 900×600
├── Webview "main"      UI. index.html, auto_resize (창 크기를 따라감)
└── Webview "naver-works"
                        네이버 웍스 외부 URL. 열기 버튼을 누를 때 생성,
                        닫기 버튼을 누를 때 제거
```

창 위치·크기는 `tauri-plugin-window-state`가 저장하고 시작할 때 복원합니다.

### 네이버 웍스 웹뷰 위치 동기화

네이버 웍스 웹뷰는 UI 화면의 `browserAreaRef` 영역(본문 왼쪽 큰 영역)에 정확히 겹쳐야 합니다.

1. `show_naver_works_webview`가 크기 0으로 웹뷰를 만들고 `naver-works-visibility: true`를 보냅니다.
2. UI가 이벤트를 받으면 `browserAreaRef.getBoundingClientRect()`로 영역을 계산해 `update_naver_works_bounds`를 호출합니다.
3. 이후 `ResizeObserver`와 `window` `resize` 이벤트로 영역이 바뀔 때마다 다시 호출합니다.

CSS 픽셀을 그대로 `LogicalPosition`/`LogicalSize`로 넘기므로, 디스플레이 배율이 달라도 위치가 맞습니다. 반대로 Rust에서 `inner_size()`처럼 **물리 픽셀**을 돌려주는 값을 다룰 때는 `Logical*`로 감싸지 않도록 주의하세요. 배율 150%/200% 환경에서 크기가 어긋납니다.

### 주의: 네이티브 웹뷰는 항상 HTML 위에 그려진다

네이버 웍스 웹뷰는 별도의 네이티브 자식 창입니다. UI 웹뷰의 HTML은 CSS `z-index`와 관계없이 그 **아래**에 그려집니다. 그래서 화면 중앙에 뜨는 모달은 네이버 웍스 영역에 가려집니다.

현재 사용법 팝업은 이를 피하려고 팝업이 열려 있는 동안 `set_naver_works_hidden(true)`로 웹뷰를 숨깁니다. `hide()`라서 닫지 않으므로 페이지 상태는 유지됩니다. **새 HTML 모달·드롭다운·토스트를 네이버 웍스 영역 위에 띄우려면 같은 처리가 필요합니다.** 시스템 대화상자(`@tauri-apps/plugin-dialog`의 `confirm` 등)는 별도 창이라 영향을 받지 않습니다.

---

## 주요 동작 흐름

### 1. 네이버 웍스 열기·닫기

| 동작 | 커맨드 | 처리 |
|------|--------|------|
| 열기 | `show_naver_works_webview(url)` | 웹뷰가 없으면 만들고, Windows에서는 `SetAllowExternalDrop(true)`를 설정합니다. 이미 있고 URL이 바뀌었으면 `navigate`만 합니다. |
| 닫기 | `hide_naver_works_webview` | 웹뷰를 `close()`로 **제거**합니다. 다시 열면 새로 만듭니다. |
| 일시 숨김 | `set_naver_works_hidden(hidden)` | `hide()`/`show()`만 합니다. 모달용입니다. |

열기·닫기 결과는 `NaverWorksState`(`is_visible`, `current_url`)에 기록하고 `naver-works-visibility` 이벤트로 UI에 알립니다. UI는 시작할 때 `get_naver_works_visibility`로 현재 상태를 한 번 맞춥니다.

### 2. 드래그앤드롭

네이버 웍스 웹뷰에서 드래그앤드롭 핸들러를 끄지 않았기 때문에, OS 드롭 이벤트는 웹 페이지가 아니라 **Tauri가 먼저 받습니다**. 덕분에 드롭된 파일의 실제 경로를 알 수 있지만, 그대로 두면 네이버 웍스 페이지는 드롭을 받지 못합니다. 그래서 경로를 읽은 뒤 CDP로 같은 드롭을 페이지에 다시 재현합니다.

```
탐색기에서 드롭
  → Tauri: tauri://drag-drop { paths, position }
  → UI: document.elementFromPoint(position)으로 드롭 위치 판별
      ├─ 설정 영역 위  → 폴더면 원본 폴더로 지정 (파일이면 안내 메시지)
      └─ 네이버 웍스가 열려 있으면 (그 외 위치)
           → 원본 폴더 자동 지정 (폴더면 그 폴더, 파일이면 상위 폴더)
           → 좌표를 웹뷰 기준으로 바꿔 simulate_webview_drop(paths, x, y)
             → drop_target.rs: CDP Input.dispatchDragEvent
                dragEnter → dragOver → drop (각 50ms 간격)
             → 네이버 웍스 페이지가 일반 드롭처럼 업로드 처리
```

`tauri://drag-over`, `tauri://drag-leave`는 설정 영역 테두리 강조(`isDragOver`)에만 씁니다.

### 3. 업로드 실패 감지

네이버 웍스가 열리면 1초 뒤 감지를 시작합니다.

1. `setup_failure_detection` — 페이지에 `MutationObserver`를 주입합니다. 이미 주입되어 있으면 건너뜁니다.
2. UI가 **500ms 간격**으로 `check_failure_detected`를 호출합니다. 네이버 웍스가 닫혀 있거나 다른 작업 중(`isProcessing`)이면 건너뜁니다.
3. `check_failure_detected`는 `ExecuteScript`로 실패 레이어(`.ly_upload_fail .upload_list li`) 존재 여부를 확인합니다.
   - 레이어가 있고 `__LOSTFINDER_PROCESSED__`가 거짓이면 → 플래그를 켜고 `true`를 반환합니다. (레이어가 열릴 때마다 한 번만)
   - 레이어가 없으면 → 플래그를 끕니다. 다음에 레이어가 다시 열리면 또 감지됩니다.
4. `true`를 받으면 UI가 실패 목록 추출(아래 4번)을 실행합니다.

실제 감지는 2~3번의 폴링이 담당합니다. 폴링 스크립트가 DOM을 직접 조회하므로 페이지가 새로 로드되어 Observer가 사라져도 감지는 계속됩니다.

### 4. 실패 목록 추출

`extract_failed_files`는 두 단계로 동작합니다.

1. `eval()`로 추출 스크립트를 실행해 `{ files, folderName }`을 JSON 문자열로 `window.__LOSTFINDER_RESULT__`에 저장합니다. (`eval()`은 반환값을 받을 수 없음)
2. 100ms 기다린 뒤 WebView2 `ExecuteScript`로 그 값을 읽어 와 파싱합니다.

목록이 비어 있으면 "업로드 실패 창이 열려있는지 확인" 오류를 반환합니다.

### 5. 원본 폴더 보정

추출 결과의 `folderName`(실패 창의 업로드 대상 폴더명)이 현재 원본 폴더 이름과 다르면 `find_folder_by_name`을 호출합니다.

- 원본 폴더 이름 자체가 같으면 그대로 반환합니다.
- 아니면 부모 폴더로 한 단계씩 올라가며 **각 조상 폴더의 바로 아래 하위 폴더**에서 이름이 같은 폴더를 찾습니다. (형제 → 부모의 형제 → …, 첫 일치 반환)

찾으면 UI가 시스템 확인 대화상자로 변경 여부를 묻습니다.

### 6. 파일 매칭

`find_files(sourcePath, fileNames)`가 `walkdir`로 원본 폴더 하위 전체를 순회하며 파일명을 비교합니다.

- 비교는 `eq_ignore_ascii_case` — 영문 대소문자만 무시합니다.
- 각 실패 파일명은 **첫 번째로 발견된 파일 하나**에만 매칭됩니다.
- 결과는 `FailedFile { name, found, sourcePath, relativePath }` 배열입니다. `relativePath`는 원본 폴더 기준 상대 경로입니다.

### 7. 백업

`backup_files`는 `found`인 파일을 `backupPath/relativePath`로 `fs::copy`합니다.

- 필요한 상위 폴더를 만들고, 같은 경로에 파일이 있으면 덮어씁니다.
- 파일마다 `backup-progress` 이벤트를 보내고, UI는 이를 상태 표시줄 진행률로 표시합니다.
- 결과는 `{ copied, failed }`입니다. 현재 UI는 `copied`만 표시합니다.

### 8. 설정 저장·불러오기

- 설정은 `current_exe()`와 같은 폴더의 `lostfinder.conf`(JSON)에 저장합니다. 포터블 실행을 전제로 한 설계입니다.
- UI는 값이 바뀔 때마다 `save_settings`로 전체 설정을 저장합니다.
- 불러올 때 `sourcePath`가 없어졌으면 `find_valid_parent_path`로 존재하는 가장 가까운 상위 폴더를 씁니다.
- `autoBackupPath`가 켜져 있으면 백업 폴더는 저장값 대신 `<sourcePath>_backup`으로 계산합니다.

---

## 네이버 웍스 DOM 의존성

실패 감지와 목록 추출은 네이버 웍스 페이지의 CSS 클래스에 직접 의존합니다. **네이버 웍스가 화면 구조를 바꾸면 가장 먼저 깨지는 부분**입니다. 증상이 생기면 이 표의 선택자부터 확인하세요.

| 용도 | 선택자 | 위치 |
|------|--------|------|
| 실패 레이어 감지 | `.ly_upload_fail .upload_list li` | `setup_failure_detection`, `check_failure_detected` |
| 실패 파일명 | `.ly_upload_fail .upload_list li .info_area .title` (`title` 속성, 없으면 텍스트) | `extract_failed_files` |
| 업로드 대상 폴더명 | `.ly_upload_fail .target_location .file_name` | `extract_failed_files` |

페이지에 심는 전역 변수는 모두 `__LOSTFINDER_` 접두사를 씁니다.

| 변수 | 용도 |
|------|------|
| `__LOSTFINDER_OBSERVER__` | Observer 중복 주입 방지 |
| `__LOSTFINDER_FAILURE_DETECTED__` | Observer가 설정. 현재 읽는 곳 없음 |
| `__LOSTFINDER_PROCESSED__` | 같은 실패 레이어를 한 번만 처리하기 위한 플래그 |
| `__LOSTFINDER_RESULT__` | 추출 결과 JSON 문자열 |

Observer는 `lostfinder-failure-detected` 커스텀 이벤트도 발생시키지만, 현재 구독하는 곳은 없습니다.

---

## Tauri 커맨드

모두 `lib.rs`에 정의되어 있고 `invoke_handler`에 등록되어 있습니다. 인자 이름은 UI에서 camelCase로 넘깁니다.

**설정·파일 시스템**

| 커맨드 | 인자 | 반환 | 설명 |
|--------|------|------|------|
| `load_settings` | — | `AppSettings` | 설정 파일 읽기. 없거나 깨졌으면 기본값 |
| `save_settings` | `settings` | `()` | 설정 파일 쓰기 |
| `find_valid_parent_path` | `path` | `string \| null` | 존재하는 가장 가까운 상위 경로 |
| `is_directory` | `path` | `bool` | 폴더 여부 |
| `find_folder_by_name` | `basePath`, `folderName` | `string \| null` | 조상 폴더를 따라 같은 이름 폴더 탐색 |
| `find_files` | `sourcePath`, `fileNames` | `FailedFile[]` | 원본 폴더에서 파일 매칭 |
| `backup_files` | `sourcePath`(미사용), `backupPath`, `files` | `{ copied, failed }` | 백업 복사, 진행률 이벤트 발생 |
| `open_folder` | `path` | `()` | `explorer`로 폴더 열기 |

**네이버 웍스 웹뷰**

| 커맨드 | 인자 | 반환 | 설명 |
|--------|------|------|------|
| `show_naver_works_webview` | `url` | `()` | 웹뷰 생성 또는 URL 이동 |
| `hide_naver_works_webview` | — | `()` | 웹뷰 제거 |
| `set_naver_works_hidden` | `hidden` | `()` | 웹뷰 일시 숨김·복원 (모달용) |
| `get_naver_works_visibility` | — | `bool` | 열림 여부 |
| `update_naver_works_bounds` | `bounds { x, y, width, height }` | `()` | 웹뷰 위치·크기 설정 (논리 픽셀) |
| `setup_failure_detection` | — | `()` | Observer 주입 |
| `check_failure_detected` | — | `bool` | 새 실패 레이어 감지 여부 (Windows 전용) |
| `extract_failed_files` | — | `{ files, folderName }` | 실패 목록 추출 (Windows 전용) |
| `simulate_webview_drop` | `paths`, `x`, `y` | `()` | CDP 드롭 재현 (Windows 전용) |
| `toggle_test_failure_html` | — | `bool` | 개발용 가짜 실패 레이어 토글 |

---

## 이벤트

| 이벤트 | 방향 | 페이로드 | 용도 |
|--------|------|----------|------|
| `naver-works-visibility` | Rust → UI | `bool` | 네이버 웍스 열림·닫힘 |
| `backup-progress` | Rust → UI | `{ current, total, percent, file_name }` | 백업 진행률 |
| `tauri://drag-over` | Tauri → UI | `{ paths, position }` | 설정 영역 강조 |
| `tauri://drag-leave` | Tauri → UI | — | 강조 해제 |
| `tauri://drag-drop` | Tauri → UI | `{ paths, position }` | 드롭 처리 (흐름 2 참고) |

---

## 플랫폼 제약

다음 기능은 WebView2 COM API를 직접 사용하므로 **Windows 전용**입니다. 다른 OS에서는 오류를 반환하거나 아무 동작도 하지 않습니다.

- `extract_failed_files`, `check_failure_detected` — `ICoreWebView2::ExecuteScript`로 스크립트 반환값을 받기 위해 사용
- `simulate_webview_drop` (`drop_target.rs`) — `CallDevToolsProtocolMethod`로 CDP 호출
- 외부 드롭 허용 — `ICoreWebView2Controller4::SetAllowExternalDrop`
- `open_folder` — `explorer` 실행
