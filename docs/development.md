# 개발 가이드

LostFinder를 개발·빌드·디버깅하는 방법을 정리합니다. 내부 구조는 [아키텍처](architecture.md)를 먼저 읽어 두면 좋습니다.

- [개발 환경](#개발-환경)
- [실행](#실행)
- [검사](#검사)
- [빌드와 릴리스](#빌드와-릴리스)
- [디버깅](#디버깅)
- [코드를 고칠 때 주의할 점](#코드를-고칠-때-주의할-점)
- [커밋 규칙](#커밋-규칙)
- [알려진 기술 부채](#알려진-기술-부채)

---

## 개발 환경

핵심 기능이 WebView2 전용 API를 쓰므로 **Windows에서 개발**해야 합니다.

| 도구 | 비고 |
|------|------|
| Node.js (LTS) | npm 포함 |
| Rust (stable, MSVC 툴체인) | `rustup default stable-msvc` |
| Microsoft C++ Build Tools | "C++를 사용한 데스크톱 개발" 워크로드 |
| WebView2 런타임 | Windows 11 기본 포함 |

자세한 설치 방법은 [Tauri 사전 요구사항](https://v2.tauri.app/start/prerequisites/)을 참고하세요.

주요 버전 (작성 시점 기준): Tauri 2.9, Svelte 5, SvelteKit 2, Vite 6, Tailwind CSS 4, TypeScript 5.6

---

## 실행

```bash
npm install
npm run tauri dev
```

- `tauri dev`는 먼저 `npm run dev`(Vite 개발 서버)를 띄웁니다. 포트는 **1420 고정**(`strictPort`)이라 이미 사용 중이면 실행이 실패합니다.
- 프론트엔드 수정은 HMR로 바로 반영되고, `src-tauri` 수정은 Rust를 다시 빌드한 뒤 앱이 재시작됩니다.
- 브라우저에서 `npm run dev`만 띄워 화면을 볼 수도 있지만, `invoke`가 동작하지 않으므로 레이아웃·스타일 확인 용도로만 쓰세요.

---

## 검사

커밋 전에 아래 두 가지를 통과시키세요.

```bash
npm run check                 # svelte-check (TypeScript + Svelte 진단)
cd src-tauri && cargo check   # Rust 컴파일 검사
```

권장:

```bash
cd src-tauri && cargo clippy  # Rust 린트
cd src-tauri && cargo fmt     # Rust 포매팅
```

> `package.json`에 `lint`, `type-check` 스크립트는 없습니다. 타입 검사는 `npm run check`가 담당합니다.

---

## 빌드와 릴리스

```bash
npm run tauri build
```

`tauri.conf.json`의 `bundle.targets`가 `"all"`이므로 Windows에서는 두 종류의 설치 파일이 만들어집니다.

| 형식 | 위치 |
|------|------|
| MSI | `src-tauri/target/release/bundle/msi/*.msi` |
| NSIS | `src-tauri/target/release/bundle/nsis/*-setup.exe` |

> 설정 파일(`lostfinder.conf`)을 실행 파일 옆에 쓰기 때문에, 쓰기 권한이 없는 위치(예: `C:\Program Files`)에 설치되면 설정이 저장되지 않습니다. 배포할 때 설치 위치를 확인하세요.

### 버전 올리기

버전은 세 곳에 있으며 함께 바꿔야 합니다.

- `package.json` → `version`
- `src-tauri/Cargo.toml` → `[package] version`
- `src-tauri/tauri.conf.json` → `version`

---

## 디버깅

### DevTools

개발 빌드(`tauri dev`)에서는 웹뷰에서 마우스 오른쪽 클릭 → **검사**로 DevTools를 열 수 있습니다. UI 웹뷰와 네이버 웍스 웹뷰 각각 따로 열립니다. 네이버 웍스 쪽 DevTools에서 [DOM 선택자](architecture.md#네이버-웍스-dom-의존성)를 직접 확인할 수 있습니다.

### 로그

- Rust 쪽 `eprintln!` 로그(예: `drop_target.rs`의 CDP 호출 로그)는 `tauri dev`를 실행한 터미널에 출력됩니다.
- 커맨드가 반환한 오류 문자열은 대부분 앱 하단 상태 표시줄에 그대로 표시됩니다.
- UI 쪽 `console.error`는 UI 웹뷰 DevTools 콘솔에서 봅니다.

### 테스트 실패 레이어

실제로 업로드를 실패시키지 않고 감지·추출 흐름을 시험할 수 있습니다.

1. 설정 파일에 `"showTestButton": true`를 추가합니다. 개발 모드의 설정 파일 위치는 `src-tauri/target/debug/lostfinder.conf`입니다.
2. 앱을 다시 실행하면 헤더에 플라스크 아이콘 버튼이 나타납니다.
3. 네이버 웍스를 연 상태에서 버튼을 누르면 네이버 웍스 페이지에 가짜 **올리기 실패** 레이어(파일 8개)가 삽입되고, 자동 감지 → 추출이 실행됩니다.
4. 다시 누르면 레이어가 제거되고 감지 상태가 초기화됩니다.

가짜 레이어의 HTML은 `lib.rs`의 `toggle_test_failure_html`에 있습니다. 네이버 웍스 화면 구조가 바뀌면 이 HTML도 실제 구조에 맞게 갱신하세요.

---

## 코드를 고칠 때 주의할 점

- **HTML 오버레이 추가** — 네이버 웍스 웹뷰는 네이티브 창이라 HTML 위에 그려집니다. 새 모달·토스트 등이 네이버 웍스 영역과 겹치면 `set_naver_works_hidden`으로 숨겨야 보입니다. ([아키텍처 참고](architecture.md#주의-네이티브-웹뷰는-항상-html-위에-그려진다))
- **픽셀 단위** — UI 좌표(CSS 픽셀)는 `Logical*`, `inner_size()` 같은 창 API의 반환값은 `Physical*`입니다. 섞으면 고배율 디스플레이에서만 드러나는 버그가 생깁니다.
- **네이버 웍스 선택자** — 감지·추출 스크립트는 네이버 웍스 CSS 클래스에 직접 의존합니다. 선택자를 바꾸면 `setup_failure_detection`, `check_failure_detected`, `extract_failed_files`, `toggle_test_failure_html` 네 곳을 함께 확인하세요.
- **Windows 전용 코드** — WebView2 COM 호출은 `#[cfg(target_os = "windows")]` 블록 안에 둡니다.
- **새 커맨드 추가** — `#[tauri::command]` 함수를 만든 뒤 `run()`의 `generate_handler!` 목록에도 등록해야 합니다.

---

## 커밋 규칙

```
<type>: <한국어 설명>

<상세 내용 (한국어)>
```

| type | 용도 |
|------|------|
| `feat` | 새 기능 |
| `fix` | 버그 수정 |
| `refactor` | 리팩터링 |
| `perf` | 성능 개선 |
| `style` | 포매팅 등 동작과 무관한 변경 |
| `docs` | 문서 |
| `test` | 테스트 |
| `chore` | 빌드 설정, 패키지 관리 등 |

---

## 알려진 기술 부채

우선순위가 높은 순서입니다.

1. **추출 결과의 수동 이스케이프 해제** — `extract_failed_files`가 `ExecuteScript` 결과(JSON으로 인코딩된 문자열)를 `trim_matches`/`replace`로 직접 풀고 있습니다. 파일명에 특수 문자가 있으면 파싱이 깨질 수 있습니다. `serde_json`으로 문자열을 한 번 파싱한 뒤 다시 파싱하는 방식이 안전합니다.
2. **동명 파일 처리** — `find_files`는 같은 이름의 파일 중 처음 발견된 하나만 매칭합니다. 하위 폴더마다 파일명이 겹치는 원본 구조에서는 엉뚱한 파일이 백업될 수 있습니다.
3. **백업 실패 건수 미표시** — `backup_files`는 `failed`를 반환하지만 UI는 `copied`만 표시합니다.
4. **설정 파일 위치** — 실행 파일 옆에 저장하므로 설치 위치에 따라 쓰기 권한 문제가 생길 수 있습니다. `save_settings` 실패는 콘솔에만 기록되어 사용자는 알 수 없습니다.
5. **사용하지 않는 코드**
   - `src/lib/stores/appState.ts` — 어디서도 import하지 않습니다. (`+page.svelte`가 `$state`로 상태를 직접 관리)
   - `MutationObserver`가 설정하는 `__LOSTFINDER_FAILURE_DETECTED__`와 `lostfinder-failure-detected` 이벤트 — 읽는 곳이 없습니다.
   - `backup_files`의 `_source_path` 인자
6. **타입 중복** — `FailedFile` 타입이 `+page.svelte`, `FileList.svelte`, `appState.ts`, `lib.rs`에 각각 정의되어 있습니다. TypeScript 쪽은 한 파일로 모으는 것이 좋습니다.
7. **Svelte 문법 혼재** — `FolderPicker.svelte`만 Svelte 4 문법(`export let`, `on:click`)을 씁니다. 나머지는 Svelte 5 runes입니다.
8. **테스트 샘플 데이터** — `toggle_test_failure_html`의 가짜 레이어에 실제 업로드 폴더명 형식의 샘플(인명 포함)이 하드코딩되어 있습니다. 익명 샘플로 바꾸는 것이 좋습니다.
9. **템플릿 잔재** — `package.json`의 `name`(`d-projectslostfinder`), `Cargo.toml`의 `authors = ["you"]`, `app.html`의 `<title>` 등이 프로젝트 생성 당시 값 그대로입니다.
