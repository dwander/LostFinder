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

Windows와 macOS 어느 쪽에서도 개발할 수 있습니다. 필요한 도구는 Node.js뿐입니다.

| 도구 | 비고 |
|------|------|
| Node.js 22 이상 (LTS 권장) | npm 포함 |

주요 버전 (작성 시점 기준): Electron 45.5, electron-builder 26.18, Svelte 5, SvelteKit 2, Vite 6, Tailwind CSS 4, TypeScript 5.6, esbuild 0.25

```bash
npm install
```

> Electron 45 패키지는 설치 시점이 아니라 **처음 실행할 때** Electron 바이너리를 내려받습니다. 미리 받아 두려면 `node node_modules/electron/install.js`를 실행하세요.

---

## 실행

```bash
npm run dev
```

- `scripts/dev.mjs`가 Vite 개발 서버(포트 1420, 사용 중이면 다음 포트)를 띄우고, `electron/*.ts`를 번들한 뒤 Electron을 실행합니다. 앱 창을 닫으면 개발 서버도 함께 종료됩니다.
- UI(`src/`) 수정은 HMR로 바로 반영됩니다. **메인·프리로드(`electron/`) 수정은 앱을 닫고 다시 실행**해야 반영됩니다.
- `npm run dev:web`으로 브라우저에서 UI만 볼 수도 있지만, `window.lostfinder`가 없으므로 레이아웃·스타일 확인 용도로만 쓰세요.
- 빌드 결과물로 실행해 보려면 `npm run build && npm start`.

---

## 검사

커밋 전에 통과시키세요.

```bash
npm run check   # svelte-check (UI) + tsc (electron/)
```

> `package.json`에 `lint`, `test` 스크립트는 없습니다.

---

## 빌드와 릴리스

```bash
npm run dist:mac            # macOS: 서명된 DMG (공증 없음) — 테스트용
npm run dist:mac:notarize   # macOS: 서명 + 공증 + 스테이플 — 배포용 (수 분 소요)
npm run dist:win            # Windows: release/LostFinder-<버전>-win-x64-setup.exe
```

결과물은 `release/LostFinder-<버전>-mac-{arm64,x64}.dmg`입니다. 한 아키텍처만 만들려면 `npm run dist:mac -- --arch=arm64`처럼 넘깁니다(`arm64 | x64 | all`, 기본 `all`).

설정은 `electron-builder.yml`에 있습니다. 런타임 npm 의존성이 없으므로 패키지에는 `build/`, `dist-electron/`, `package.json`만 들어갑니다. 자동 업데이트를 쓰지 않으므로 `latest*.yml`·blockmap은 만들지 않습니다.

- **Windows 설치 파일은 macOS에서도 만들 수 있습니다**(Wine 불필요). 다만 실행 확인은 Windows에서 해야 합니다.
- Windows 설치 파일은 사용자 단위 설치(관리자 권한 불필요)이고 설치 위치를 바꿀 수 있습니다.

### macOS 서명과 공증

macOS 패키징은 `scripts/dist-mac.mjs`가 맡고, 서명·공증 방식은 **PiCell One(`picell-gpui/build_app.sh`)과 같습니다**. 같은 인증서와 공증 자격증명을 그대로 씁니다.

| 항목 | 출처 | 없으면 |
|------|------|--------|
| 서명 인증서 | `CODESIGN_IDENTITY` 환경 변수 (`"Developer ID Application: 이름 (팀ID)"`, 셸 프로필에 export) | 애드혹(`-`) 서명 — 이 Mac에서만 실행 가능 |
| 공증 자격증명 | 키체인 프로필 `picell-notary` (`NOTARY_PROFILE`로 변경) | `--notarize` 시 오류와 등록 방법 안내 |

처리 순서:

1. electron-builder가 앱을 **Hardened Runtime + 타임스탬프**로 서명합니다. 엔타이틀먼트는 electron-builder 기본값(JIT, 서명 안 된 실행 메모리, 라이브러리 검증 해제 — Electron 필수 항목)입니다.
2. **DMG 안의 앱** 서명을 검증합니다(`codesign --verify --deep --strict`, Developer ID·Hardened Runtime·타임스탬프 확인). `release/mac*/` 폴더가 아니라 실제로 배포되는 DMG 내용을 봅니다.
3. DMG를 같은 인증서로 서명합니다.
4. `--notarize`일 때만 DMG를 `xcrun notarytool submit --wait`로 공증하고, `Accepted`이면 티켓을 스테이플한 뒤 `spctl`로 Gatekeeper 통과를 확인합니다. DMG 공증에 안의 앱도 포함되므로 DMG에서 꺼낸 앱도 통과합니다.

**소요 시간** (Apple Silicon, 2026-11 실측) — 서명 + DMG가 아키텍처당 약 45초, 공증(업로드 → 애플 검사 → 스테이플)이 약 1분입니다. 공증은 애플 서버 상황에 따라 더 걸릴 수 있습니다. 서명이 아키텍처당 수 분씩 걸린다면 `electron-builder.yml`의 `mac.signIgnore`가 빠졌는지 확인하세요. 이 설정이 없으면 osx-sign이 `.pak` 등 리소스 파일 200여 개를 하나씩 타임스탬프 서명합니다(1개 약 1.1초).

공증 자격증명 프로필이 없는 Mac에서는 한 번 등록합니다.

```bash
xcrun notarytool store-credentials picell-notary --apple-id <애플ID> --team-id <팀ID> --password <앱 암호>
```

공증이 거부되면 스크립트가 출력하는 `xcrun notarytool log <제출 ID> --keychain-profile picell-notary`로 사유를 확인하세요.

Windows 코드 서명은 설정되어 있지 않습니다. 서명하지 않은 설치 파일은 SmartScreen 경고가 뜹니다.

### 버전 올리기

버전은 `package.json`의 `version` 한 곳에만 있습니다.

---

## 디버깅

### DevTools

- macOS: 메뉴 **보기 → Toggle Developer Tools**. 포커스가 있는 쪽(UI 또는 네이버 웍스 뷰)의 DevTools가 열립니다. 배포본에서도 쓸 수 있어 현장에서 네이버 웍스 DOM 변경을 확인할 때 유용합니다.
- 개발 모드(패키징 전)에서는 UI·네이버 웍스 뷰 어디서나 마우스 오른쪽 클릭 → **요소 검사**를 쓸 수 있습니다. 네이버 웍스 쪽 DevTools에서 [DOM 선택자](architecture.md#네이버-웍스-dom-의존성)를 직접 확인하세요.
- 외부 도구로 붙으려면 `npx electron . --remote-debugging-port=9222`로 실행한 뒤 `http://127.0.0.1:9222/json/list`에서 대상을 고릅니다.

### 로그

- 메인 프로세스 로그(`console.log`)는 `npm run dev`를 실행한 터미널에 출력됩니다.
- IPC 오류 메시지는 대부분 앱 하단 상태 표시줄에 그대로 표시됩니다.
- UI·네이버 웍스 프리로드의 `console.*`는 각각의 DevTools 콘솔에서 봅니다.

### 테스트 실패 레이어

실제로 업로드를 실패시키지 않고 감지·추출·백업 흐름을 시험할 수 있습니다.

1. [설정 파일](user-guide.md#설정과-데이터-저장-위치) `settings.json`에 `"showTestButton": true`를 넣습니다.
2. 앱을 다시 실행하면 헤더에 플라스크 아이콘 버튼이 나타납니다.
3. 네이버 웍스를 연 상태에서 버튼을 누르면 페이지에 가짜 **올리기 실패** 레이어(파일 8개, 대상 폴더 `LostFinder 테스트 폴더`)가 삽입되고, 자동 감지 → 추출이 실행됩니다.
4. 다시 누르면 레이어가 제거되고 감지 상태가 초기화됩니다.

가짜 레이어는 실제 네이버 웍스 스타일을 그대로 받아 실제 창처럼 보입니다. 레이어가 떠 있는 동안에는 그 아래 영역에 드롭할 수 없으니, 드롭을 시험할 때는 먼저 레이어를 제거하세요. 레이어 HTML은 `electron/works-dom.ts`의 `TOGGLE_TEST_LAYER_SCRIPT`에 있습니다. 네이버 웍스 화면 구조가 바뀌면 함께 갱신하세요.

---

## 코드를 고칠 때 주의할 점

- **HTML 오버레이 추가** — 네이버 웍스 뷰는 네이티브 뷰라 HTML 위에 그려집니다. 새 모달·토스트 등이 네이버 웍스 영역과 겹치면 `api.works.setHidden(true)`로 숨겨야 보입니다. ([아키텍처 참고](architecture.md#주의-네이티브-뷰는-항상-html-위에-그려진다))
- **네이버 웍스 선택자** — `electron/works-dom.ts`의 `SELECTORS`만 고치면 감지·추출·테스트 레이어에 모두 반영됩니다.
- **네이버 웍스 프리로드** — 페이지에 아무것도 노출하지 마세요(`contextBridge` 사용 금지). 드롭 리스너에서 `preventDefault`를 호출하면 네이버 웍스 업로드가 멈춥니다.
- **새 IPC 추가** — ① `electron/ipc.ts`에 채널 이름, ② `src/lib/types.ts`의 `LostFinderApi`에 타입, ③ `preload-ui.ts`에 구현, ④ `main.ts`의 `registerIpc`에 `handle(...)`을 추가합니다. 메인에서는 인자 타입을 반드시 검사하세요.
- **IPC로 Svelte 상태 넘기기** — `$state`로 만든 배열·객체는 Proxy라 IPC로 복제되지 않습니다. `$state.snapshot(...)`으로 넘기세요.
- **프리로드는 sandbox에서 실행** — `electron` 외의 Node 모듈(`fs`, `path` 등)을 import하지 마세요. 파일 작업은 메인 프로세스에서 합니다.
- **파일명 비교** — 이름을 비교할 때는 `files.ts`의 `normalizeName`(NFC + 영문 소문자)을 쓰세요.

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

1. **동명 파일 처리** — `findFiles`는 같은 이름의 파일 중 처음 발견된 하나만 매칭합니다. 하위 폴더마다 파일명이 겹치는 원본 구조에서는 엉뚱한 파일이 백업될 수 있습니다.
2. **이전 설정 이전 없음** — Tauri 버전이 실행 파일 옆에 저장한 `lostfinder.conf`는 읽지 않습니다. 사용자가 URL을 한 번 다시 입력해야 합니다.
3. **자동 테스트 없음** — `files.ts`처럼 Electron에 의존하지 않는 모듈부터 단위 테스트를 붙일 수 있습니다.
4. **사용하지 않는 코드** — `src/lib/stores/appState.ts`는 어디서도 import하지 않습니다. `static/`의 `tauri.svg`, `svelte.svg`, `vite.svg`도 템플릿 잔재입니다.
5. **타입 중복** — `FailedFile`이 `src/lib/types.ts` 외에 `FileList.svelte`, `appState.ts`에도 정의되어 있습니다.
6. **사용법 팝업 문구** — 4단계("동일한 폴더를 원본 폴더 영역으로 드래그")는 네이버 웍스 영역 드롭 시 자동 지정되는 지금 동작과 맞지 않습니다.
