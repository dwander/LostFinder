# macOS 빌드가 LostFinder의 스택 계산을 바꾼다

2026년 11월 말 현재 Tauri 2 + Svelte 5는 더 이상 유일한 선택지가 아니지만, 여전히 작동하는 선택지다. Windows 전용이라면 지금 스택을 바꿀 이유가 없다. **Tauri 2.13.0(2026-11-28)**에서는 2.11에 들어온 `eval_with_callback`으로 R2를 두 OS 공통 코드로 처리할 수 있다. 또 macOS의 WKWebView는 드롭을 관찰만 하고 페이지에 그대로 넘겨주는 구조여서, R3은 `tauri-runtime-wry`의 반환값 하나를 바꾸는 포크로 해결된다. Windows의 CDP 재연보다 오히려 단순하다. 막히는 곳은 R6이다. macOS 빌드에서는 네이버 웍스가 WebKit 위에서 돌아가는데, **네이버 웍스는 PC 웹으로 Chrome과 Edge만 공식 지원한다**. 게다가 macOS 자식 웹뷰에는 방향키를 누르면 입력란에 제어문자가 들어가는 미해결 버그(tauri #10194)가 있다. 두 OS에서 같은 엔진, 한 벌의 코드로 R1~R6을 모두 문서화된 안정 API에 대응시키는 성숙한 스택은 **Electron 45(2026-11-25, Chromium 156)**뿐이며, 질문한 '더 매끄러운 스택'은 이것이다. 그 대가로 약 840줄의 Rust 백엔드를 옮겨야 하고 앱 크기가 커진다. Tauri 3 CEF 런타임, Electrobun, Wails v3, Qt WebEngine, 브라우저 확장은 지금 시점에서 이 두 후보를 넘지 못한다. 결정 기준은 단순하다. Mac의 Safari.app에서 네이버 웍스 폴더 드롭 업로드와 '올리기 실패' 대화상자가 정상 동작하지 않으면, Tauri와 Wails를 포함한 WKWebView 기반 스택은 모두 탈락하고 Electron으로 가야 한다. 이와 별개로, 테넌트 관리자가 OAuth 앱을 만들어 줄 수 있다면 Drive API 2.0으로 로컬과 원격을 대조하는 방식으로 DOM 스크래핑과 웹뷰 차이 문제를 함께 없앨 수 있다. 이 보고서의 macOS 관련 결론은 모두 릴리스 태그의 소스 코드, 이슈 스레드, 공식 문서를 읽고 얻은 것이다. 실제 Mac에서 실행해 본 것은 없다.

## Tauri 2.13은 macOS 공백을 대부분 메웠고, 남은 것은 포크 한 줄이다

LostFinder는 현재 Tauri 2.9.x(Cargo.lock 기준 2.9.5)에서 `unstable` 기능을 켜고 `Window::add_child`로 네이버 웍스 웹뷰를 붙인다. 최신 릴리스는 2.13.0이다. 하지만 **멀티웹뷰 API는 2.13.0에서도 여전히 `unstable` 기능 플래그 뒤에 있고**, 게이트를 해제할 공식 일정도 없다 ([tauri Cargo.toml @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/Cargo.toml)). 2.13.0의 멀티웹뷰 관련 변경은 Linux GTK 수정 하나뿐이다 ([tauri 2.13.0 릴리스](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)). 그 사이 wry는 macOS 자식 웹뷰 문제를 꾸준히 고쳤다. flipped 좌표계에서 `bounds`의 y 값이 틀리던 문제(0.57.4)와 숨긴 웹뷰를 만들 때 포커스를 빼앗던 문제(0.57.1)가 그 예다 ([wry CHANGELOG](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/CHANGELOG.md)). 이하에서 '확인'은 릴리스 태그의 소스 코드나 공식 문서로 확인했다는 뜻이다. '추론'은 코드를 읽고 내린 판단이고, '미검증'은 실행해 봐야 알 수 있다는 뜻이다.

### R2: Windows 전용 COM 코드가 공통 API 한 줄로 바뀐다

가장 큰 변화는 R2다. **Tauri 2.11.0(2026-04-30)부터 `Webview::eval_with_callback(js, Fn(String))`을 모든 플랫폼에서 쓸 수 있다** ([tauri CHANGELOG](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/CHANGELOG.md), [PR #14925](https://github.com/tauri-apps/tauri/pull/14925)). macOS에서는 `evaluateJavaScript:completionHandler:`, Windows에서는 WebView2의 `ExecuteScript` 완료 콜백을 쓴다. 따라서 지금 `lib.rs` 두 곳에 있는 `webview2_com::ExecuteScriptCompletedHandler` 기반 `unsafe` 코드를 공통 호출로 바꿀 수 있다(확인). 현재 코드는 `eval`로 `window.__LOSTFINDER_RESULT__`에 결과를 써 두고 100 ms 뒤에 다시 읽는 2단계 구조인데, 이것도 한 번의 호출로 합칠 수 있다. 주의할 점은 두 가지다. 첫째, 공식 문서는 "Windows 제약 때문에 예외는 무시된다"고 밝힌다 ([webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)). 그러므로 스크립트는 항상 try/catch로 감싼 즉시 실행 함수가 `JSON.stringify(...)` 문자열을 반환하도록 짠다. 콜백 문자열은 한 번 더 JSON으로 인코딩되어 오므로 Rust에서 두 번 디코딩해야 한다. 둘째, wry의 macOS 구현은 `NSJSONSerialization` 결과를 `unwrap()`한다 ([wry wkwebview/mod.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)). 그래서 DOM 노드나 Promise처럼 직렬화할 수 없는 값을 반환하면 패닉이 날 수 있다(추론, 미검증). 실패 대화상자가 iframe 안에 그려진다면 `with_webview`로 WKWebView 핸들을 꺼내 `evaluateJavaScript:inFrame:inContentWorld:`를 직접 호출해야 할 수 있다(미검증).

### R3: macOS에서는 '재연'이 아니라 '통과'로 풀린다

R3은 두 웹뷰의 구조 차이가 가장 크게 드러나는 곳이다. Windows에서는 드롭 핸들러를 설치하면 wry가 WebView2 자체의 파일 드롭을 끈다 ([wry CHANGELOG](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/CHANGELOG.md)). Tauri 메인테이너는 이를 "(적어도 Windows에서는) 우리가 직접 고칠 수 없는 기술적 한계"라고 설명했다 ([tauri #14373](https://github.com/tauri-apps/tauri/issues/14373)). 그래서 지금의 `drop_target.rs`처럼 경로를 먼저 받은 뒤 CDP `Input.dispatchDragEvent`로 드롭을 다시 재연해야 했다. macOS는 다르다. wry의 macOS 드롭 핸들러는 WKWebView의 `NSDraggingDestination` 메서드 안에서 실행되고, **핸들러가 `false`를 반환하면 같은 드래그를 WebKit(`super`)에 그대로 넘긴다** ([wry drag_drop.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/drag_drop.rs)). 그러면 앱은 `NSPasteboard`의 파일 URL에서 절대 경로를 얻고, 네이버 웍스는 Finder에서 온 진짜 드롭을 받는다. 재연도 CDP도 필요 없다. 문제는 **tauri-runtime-wry 2.13.0이 이 핸들러의 반환값을 항상 `true`로 고정해 두었다는 점**이다 ([tauri-runtime-wry lib.rs @ 2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-runtime-wry-v2.13.0/crates/tauri-runtime-wry/src/lib.rs)). 메인테이너 FabianLars도 2026-10-22에 "macOS와 Linux에서는 네이티브 핸들러와 HTML5 이벤트를 동시에 쓸 수 있는데, Tauri가 모든 플랫폼에서 이를 막고 있다"고 인정했다 ([wry PR #1829](https://github.com/tauri-apps/wry/pull/1829)). 이 반환값을 설정으로 바꿀 수 있게 하는 변경은 2.13.0까지 나오지 않았다.

현실적인 선택지는 두 가지다. 첫째는 `[patch.crates-io]`로 tauri-runtime-wry 2.13.x를 포크해 `cfg(target_os = "macos")`일 때 이 클로저가 `false`를 반환하게 바꾸는 방법이다. 가능하면 `naver-works` 레이블 웹뷰에만 적용한다. 코드는 한 줄이지만 Tauri를 올릴 때마다 포크를 다시 맞춰야 한다. 둘째는 자식 웹뷰의 Tauri 핸들러를 끄고(`disable_drag_drop_handler`), objc 런타임으로 wry의 `performDragOperation:`을 감싸 경로만 빼낸 뒤 원래 구현을 호출하는 방법이다. 포크는 필요 없지만 wry 내부 클래스에 의존하고, 공개된 사례도 찾지 못했다. 또 핸들러를 끈 상태에서는 페이지가 드롭을 거부하는 위치에서도 초록색 '+' 커서가 뜨는 외형 버그가 있다 ([wry #1967](https://github.com/tauri-apps/wry/issues/1967)). 페이지 JS만으로는 R3을 만족할 수 없다. 페이지는 파일 이름과 드롭한 폴더 기준의 가상 경로(`fullPath`)만 볼 수 있고 로컬 절대 경로는 볼 수 없기 때문이다 ([MDN webkitGetAsEntry](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/webkitGetAsEntry)). 반대로 Windows 방식을 macOS에 옮겨서도 안 된다. WKWebView에는 CDP가 없고, 드롭을 합성해 넣는 공개 API도 없다. 결과적으로 Rust 쪽 R3 코드는 Windows의 '캡처 후 재연'과 macOS의 '통과'로 갈라진다. 다만 프런트엔드로 보내는 경로 이벤트의 형식은 같게 맞출 수 있어서 Svelte 쪽 로직은 공유할 수 있다(추론). wry가 드롭을 관찰한 뒤에 넘겨도 네이버 웍스의 드롭 처리가 그대로 동작하는지는 Mac에서 확인해야 한다(미검증).

### R1·R4·R5: 대부분 그대로 옮겨지지만, 저장소 코드 두 군데는 macOS에서 바로 깨진다

R1의 경우 macOS는 기본적으로 영구 `WKWebsiteDataStore`를 쓰므로, 앱을 다시 실행해도 로그인이 유지된다 ([wry wkwebview/mod.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)). 2.13.0에는 `profile_identifier`와 `remove_profile`이 추가되었다 ([tauri 2.13.0 릴리스](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)). `profile_identifier`는 macOS 14 이상에서는 `WKWebsiteDataStore` 식별자로, WebView2 Runtime 101 이상에서는 이름 있는 프로필로 연결된다. 이를 쓰면 '로그아웃/세션 초기화' 기능을 두 OS에서 같은 코드로 만들 수 있다.

R5의 경우 macOS 자식 웹뷰도 메인 WKWebView 위에 얹힌 NSView다. 따라서 HTML 모달로 덮을 수 없다는 점은 Windows와 같다. wry는 숨김을 `setHidden:`으로 처리하므로, 지금처럼 모달이 열려 있는 동안 웹뷰를 숨기는 방식이 그대로 동작한다(추론).

R4의 Rust 파일 처리(`walkdir`, `std::fs`)는 이식성이 있다. 하지만 저장소 코드를 보면 macOS에서 깨질 곳이 두 군데 있다.

첫째, `open_folder`는 `explorer`를 직접 실행한다. 이미 의존성에 있는 `tauri-plugin-opener`나 `open -R`로 바꿔야 한다.

둘째, `find_files`는 `eq_ignore_ascii_case`로, `find_folder_by_name`은 `==`로 이름을 비교한다. macOS에서 온 한글 파일명이 NFD(자모 분리)로 저장되어 있고 네이버 웍스 화면에서 긁어 온 이름이 NFC라면, 같은 이름인데도 일치하지 않아 실패 파일을 조용히 놓친다. 이 정규화 문제는 이번 조사에서 출처로 확인하지 못했고, 일반적인 macOS 동작에 근거한 추론이다. 그래도 비교 전에 양쪽을 NFC로 정규화하는 비용은 작으니 미리 넣어 두는 편이 낫다.

| 요구사항 | Tauri 2.13 + WKWebView 상태 | 필요한 작업 | 근거 수준 |
|---|---|---|---|
| R1 영구 로그인 임베드 | 동작 | `unstable` 유지, Safari 형식 UA 지정, 초기화용 `profile_identifier` | 소스 확인 / 실제 테넌트·SSO 로그인 미검증 |
| R2 JS 주입·반환값 | 동작 | 2.11 이상으로 업그레이드, `eval_with_callback` + try/catch + `JSON.stringify` | 소스 확인 / 미실행 |
| R3 드롭 경로 + 페이지 드롭 | 기본 Tauri로는 불가 | tauri-runtime-wry 포크(반환값 `false`) 또는 objc 메서드 교체 | 소스·메인테이너 발언 확인 / 미실행 |
| R4 로컬 파일 작업 | 코드 수정 후 동작 | `explorer` 호출 교체, NFC 정규화 | 저장소 코드 확인 / NFC 문제는 추론 |
| R5 모달 vs 네이티브 웹뷰 | Windows와 같은 제약 | 기존 숨김 방식 유지 | 추론 |
| R6 두 OS 동일 동작 | 프레임워크로 해결 불가 | 다음 절 참고 | 공식 지원 환경 확인 |

## 진짜 차이는 엔진에서 난다: 네이버 웍스는 WebKit을 공식 지원하지 않는다

프레임워크 쪽 공백은 코드로 메울 수 있지만, 엔진 쪽 공백은 그럴 수 없다. 네이버 웍스 시스템 요구사항은 **PC 웹 지원 브라우저를 "Google Chrome 최신 버전"과 "Microsoft Edge 최신 버전"으로만 명시하고**, Safari는 목록에 없다. 권장 환경을 벗어나면 안정적인 동작을 보장하지 않는다고도 적혀 있다 ([NAVER WORKS System requirements](https://help.worksmobile.com/en/use-guides/settings/supported-environment)). 동기화 실패 도움말 역시 폴더 단위 업로드는 "공식 지원 브라우저인 Chrome / Edge"에서 가능하다고 설명한다 ([동기화 실패 및 충돌](https://help.worksmobile.com/ko/use-guides/drive/explorer/windows/sync-fail-conflict/)). Windows판 LostFinder는 지원 엔진인 Chromium(WebView2) 위에서 네이버 웍스를 돌린다. macOS판은 지원하지 않는 엔진 위에서 돌리게 된다. R6 문제의 본질은 여기에 있고, Tauri를 쓰든 Wails를 쓰든 똑같다.

엔진 수준에서 알려진 사실은 긍정적이다. WebKit은 `webkitGetAsEntry()`와 디렉터리 엔트리를 구현한다 ([MDN webkitGetAsEntry](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/webkitGetAsEntry)). wry의 파일 선택 패널도 페이지가 디렉터리 선택을 요청하면 폴더를 고를 수 있게 열린다 ([wry UI delegate @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/class/wry_web_view_ui_delegate.rs)). Safari 자체가 WKWebView 클라이언트이므로, 통과 방식으로 전달된 드롭은 Safari와 같은 WebKit 경로를 탄다(추론). 그래서 실험 하나로 결론을 낼 수 있다. **Safari.app에서 네이버 웍스 폴더 드롭이 되면 WKWebView에서도 거의 확실히 된다. Safari에서 안 되면 어떤 WKWebView 기반 스택으로도 R6을 만족할 수 없다.** 네이버 웍스가 Safari에서 폴더 드롭을 지원하는지 확인하거나 부정하는 출처는 찾지 못했다. 위험한 지점은 세 가지다. 재귀 `readEntries` 처리, 업로드 진행 표시, 그리고 LostFinder가 긁어 오는 `.ly_upload_fail` 대화상자의 마크업이 WebKit에서 다르게 동작할 수 있다.

### UA와 키 입력 문제는 대응법이 알려져 있다

WKWebView의 기본 UA에는 Safari의 `Version/… Safari/…` 토큰이 없다 ([WebKit bug 278284](https://bugs.webkit.org/show_bug.cgi?id=278284)). Tauri macOS 웹뷰에서 twitter.com을 열려면 UA를 바꿔야 했던 사례와 docs.google.com이 로드되지 않은 사례도 있다 ([tauri #8705](https://github.com/tauri-apps/tauri/issues/8705), [tauri #11612](https://github.com/tauri-apps/tauri/issues/11612)). 따라서 `WebviewBuilder::user_agent`로 Safari 형식의 UA를 지정하는 것이 맞다. Chrome UA로 위장하면 네이버 웍스가 Chromium 전용 코드 경로를 탈 위험이 있다(추론).

키 입력 문제가 더 심각하다. **tauri #10194는 `add_child`로 만든 자식 웹뷰에서만 방향키가 `<input>`과 `<textarea>`에 U+001D 같은 C0 제어문자를 넣는 미해결 버그다.** 보고자는 이 문자가 "디스크에 저장되어 사용자 데이터를 조용히 오염시킨다"고 썼다 ([tauri #10194](https://github.com/tauri-apps/tauri/issues/10194)). wry 0.58.2의 macOS `keyDown:`에도 방향키를 막는 코드는 보이지 않는다 ([wry_web_view_parent.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/class/wry_web_view_parent.rs)). 네이버 웍스에는 검색, 이름 바꾸기, 새 폴더 입력란이 있으므로 드라이브의 파일명이나 폴더명에 제어문자가 섞여 들어갈 수 있다(추론). 보고자가 쓴 우회책은 제어문자를 넣는 `insertText`를 취소하는 `beforeinput` 가드다. 이를 `initialization_script`로 주입할 수 있지만, 서드파티 페이지의 편집기에 어떤 부작용이 생길지는 알 수 없다. 2024년에 보고된 이중 문자 입력 버그(#8705)는 지금도 재현되는지 확인되지 않았다. 웹뷰가 겹칠 때 생기는 커서 깜빡임(wry #1763)은 LostFinder처럼 웹뷰를 나란히 배치한 경우에는 해당되지 않을 가능성이 높다 ([wry #1763](https://github.com/tauri-apps/wry/issues/1763)).

| 영역 | Windows (WebView2) | macOS (WKWebView) | LostFinder 대응 | 근거 수준 |
|---|---|---|---|---|
| 엔진과 네이버 웍스 지원 | Chromium, 공식 지원 | WebKit, 공식 미지원 | Safari.app 실측 후 스택 결정 | 공식 문서 확인 / 실측 없음 |
| 외부 파일 드롭 | Tauri 핸들러가 WebView2 드롭을 끔 → CDP 재연 | 핸들러가 `false`를 반환하면 WebKit에 그대로 전달 | macOS는 통과 방식, CDP 없음 | 소스 확인 |
| JS 반환값 | `ExecuteScript` | `evaluateJavaScript:completionHandler:` | `eval_with_callback`으로 공통화 | 소스 확인 |
| 키 입력 | 해당 버그는 macOS 전용 | 자식 웹뷰 방향키 제어문자 버그(open) | `beforeinput` 가드, 실제 입력 테스트 | 이슈 확인 / 재현 미검증 |
| User-Agent | Edge 계열 | Safari 버전 토큰 없음 | Safari 형식 UA 지정 | WebKit 버그 확인 |
| 세션 저장소 | WebView2 사용자 데이터 폴더 | 기본 `WKWebsiteDataStore`(영구) | `profile_identifier`(macOS 14+)로 초기화 기능 | 소스 확인 |
| 서드파티 쿠키 | Chromium 정책 | ITP가 기본 차단 | SSO의 교차 사이트 iframe 사용 여부 실측 | WebKit 문서 확인 / 미검증 |
| 릴리스 빌드 DevTools | 제약 없음 | 비공개 API(App Store 불가) | Developer ID + 공증 배포면 사용 가능 | 소스 확인 |
| 폴더 열기 | `explorer` | Finder | opener 플러그인 또는 `open -R` | 저장소 코드 확인 |
| 파일명 정규화 | 대개 NFC | NFD일 수 있음 | 비교 전 NFC 정규화 | 추론(출처 없음) |

세션 쪽 위험도 하나 짚어 둔다. WebKit의 추적 방지(ITP)는 서드파티 쿠키를 기본으로 차단한다 ([WebKit Tracking Prevention](https://webkit.org/tracking-prevention/)). 네이버 웍스는 최상위 문서로 로드되므로 자체 로그인 쿠키는 퍼스트파티 쿠키이고 영향을 받지 않는다. 하지만 고객사 SSO가 다른 도메인의 iframe을 거친다면 로그인이 깨질 수 있다(추론). 반대로 DevTools는 macOS에서 득이 될 수 있다. 릴리스 빌드에서 DevTools를 여는 `devtools` 기능은 macOS에서 비공개 API를 쓰므로 App Store 배포에는 쓸 수 없다 ([tauri lib.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/lib.rs)). 그러나 Developer ID 서명과 공증으로 직접 배포한다면, 현장에서 네이버 웍스 DOM 변경을 디버깅하는 데 오히려 유용하다.

## Electron 45는 같은 엔진, 한 벌의 코드로 R1~R6을 덮는다

"매끄럽게 작동하는 더 나은 스택이 있는가"라는 질문의 답은 Electron이다. 최신 안정판은 **Electron 45.5.0(2026-11-25, Chromium 156, Node 24.22.3)**이고, 메이저 버전은 약 8주마다 나온다 ([Electron Releases](https://releases.electronjs.org/), [Electron 40 블로그](https://www.electronjs.org/blog/electron-40-0)). Electron 44부터는 macOS 13 이상이 필요하다 ([Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes)). 결정적인 장점은 기능 목록이 아니라 엔진에 있다. 네이버 웍스가 두 OS 모두에서 공식 지원 엔진인 Chromium 위에서 돌고, 그 엔진은 지금 Windows 빌드에서 이미 검증되었다.

### R3이 재연 없이 preload 열 줄로 줄어든다

R3은 Electron에서 가장 깔끔하다. Electron 32에서 `File.path`가 제거되고 렌더러 API인 `webUtils.getPathForFile`로 대체되었다. contextIsolation 환경에서는 이 API를 preload에서 호출해야 한다 ([Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes), [webUtils 문서](https://www.electronjs.org/docs/latest/api/web-utils)).

설계는 이렇다. 네이버 웍스를 `WebContentsView`에 `partition: 'persist:works'`, `sandbox: true`, `contextIsolation: true` 설정으로 띄운다. preload에서 `window`에 capture 단계 `drop` 리스너를 등록한다. 리스너는 `dataTransfer.files`의 경로를 `getPathForFile`로 읽어 IPC로 보내고, `preventDefault`는 호출하지 않는다. 그러면 네이버 웍스는 OS의 진짜 드롭을 자기 핸들러로 받고, 앱은 절대 경로를 얻는다. 이 코드는 두 OS에서 동일하고 재연도 필요 없다. `contextBridge`로 아무것도 노출하지 않으면 서드파티 페이지는 `webUtils`에 접근할 수 없다.

이 방식에는 근거가 있다. sandbox와 contextIsolation을 켠 preload에서 드롭된 파일을 이 API로 처리하는 실제 사례가 있고 ([coffret PR #335](https://github.com/x7c1/coffret/pull/335)), VS Code도 네이티브 탐색기에서 온 드롭에 이 API를 쓴다 ([vscode PR #213031](https://github.com/microsoft/vscode/pull/213031)). 약점은 **공식 문서가 디렉터리를 드롭했을 때의 동작을 언급하지 않는다는 점**이다. 폴더 경로를 얻는 사례로 찾은 것은 수동 테스트도 하지 않은 PR 하나뿐이다 ([Lody PR #312](https://github.com/LodyAI/Lody/pull/312)).

그래도 이 위험에는 상한이 있다. `webContents.debugger`로 CDP 명령을 보낼 수 있으므로 ([Debugger 문서](https://www.electronjs.org/docs/latest/api/debugger)), 최악의 경우 지금 Windows에서 네이버 웍스와 실제로 동작하는 `Input.dispatchDragEvent` 재연 코드를 두 OS에 그대로 옮기면 된다. 엔진이 같은 Chromium이므로 macOS에서도 동작할 가능성이 높다(추론). Tauri를 macOS로 옮길 때의 최악의 경우, 즉 네이버 웍스가 WebKit에서 동작하지 않는 상황에는 우회책이 없다는 점과 대비된다.

### 나머지 요구사항도 문서화된 API에 대응된다

R1은 `persist:` 파티션으로 영구 세션을 얻는다 ([webview 태그 문서](https://www.electronjs.org/docs/latest/api/webview-tag)). R2는 `executeJavaScript`가 결과값을 담은 Promise를 돌려주므로 지금의 500 ms 폴링을 그대로 옮길 수 있다. 같은 preload에서 `MutationObserver`로 실패 대화상자를 감지해 IPC로 보내면 폴링 자체를 없앨 수도 있다(추론).

R5는 저절로 해결되지 않는다. `WebContentsView`도 네이티브 뷰라서 HTML 모달이 그 위로 올라가지 못한다. 대안은 두 가지다. 첫째는 모달을 열 때 투명한 오버레이 뷰를 `addChildView`로 다시 추가해 최상단에 올리는 방법이다. 이미 있는 자식 뷰를 다시 추가하면 최상단으로 재정렬된다 ([View 문서](https://www.electronjs.org/docs/latest/api/view)). 둘째는 OOPIF로 합성되는 `<webview>` 태그를 쓰는 방법이다. Electron은 이 태그를 "현재 권장하지 않는다"고 하지만 E45까지 제거하지 않았다 ([webview 태그 문서](https://www.electronjs.org/docs/latest/api/webview-tag)). `<webview>` 위에 CSS z-index 모달이 정상적으로 그려지는지는 구조에서 나온 추론이다. 실제로 그렇다면 지금의 '모달 동안 숨기기' 우회책이 아예 필요 없어진다.

R6에서 남는 차이는 OS 수준의 차이뿐이다. Electron의 UA에는 `Electron/` 토큰이 들어가므로, 필요하면 `session.setUserAgent`로 정리한다.

### 비용과 Tauri 유지론

비용은 구체적이다. Rust 백엔드는 `lib.rs` 739줄과 `drop_target.rs` 97줄로 작고, 그중 CDP 재연과 WebView2 COM 코드는 Electron에서 아예 필요 없다. 설정 저장, 파일 검색, 백업 복사, 폴더 열기는 Node의 `fs`와 `shell.showItemInFolder`로 옮기거나, 기존 Rust를 napi-rs로 감싸면 된다. Svelte 5 UI는 그대로 쓰되, `+page.svelte`의 `invoke` 호출 약 20곳(명령 18개)을 `contextBridge` API로 바꿔야 한다.

앱 크기 비교는 출처마다 크게 다르다. 같은 출판사의 글 하나는 Electron 323 MB 대 Tauri 57 MB(유휴 메모리 128 MB 대 109 MB)로 제시하고, 다른 글은 약 150 MB 대 25 MB로 제시한다 ([Better Stack 비교](https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/)). 어느 쪽이든 Electron이 몇 배 크다. macOS 서명과 공증은 어느 스택이든 필요하지만, Electron에는 Squirrel.Mac이 "서명되지 않은 앱에서는 자동 업데이트가 아예 동작하지 않는다"는 조건이 더해진다 ([Electron 코드 서명 문서](https://www.electronjs.org/docs/latest/tutorial/code-signing)). Chromium 보안 패치를 따라가려면 정기적으로 릴리스해야 한다는 운영 부담도 있다.

Tauri를 유지하자는 쪽의 논리도 공정하게 봐야 한다. Windows 빌드는 지금 동작하고, 앱은 작고, 백엔드는 이미 Rust로 짜여 있다. Electron으로 옮겨도 R5에는 여전히 손이 가고, 핵심인 `getPathForFile`의 디렉터리 동작도 아직 검증되지 않았다. Safari 실측을 통과한다면 macOS 포팅 작업 목록은 짧다. 업그레이드, `eval_with_callback`, 포크 한 줄, UA 지정, 입력 가드, `explorer` 교체, NFC 정규화가 전부다. 이 논리의 약점은 시간이 지날수록 쌓이는 비용이다. 네이버 웍스는 업데이트를 Chromium에서만 시험하므로, macOS판이 깨지면 사용자가 먼저 발견하게 된다. LostFinder의 가치가 전부 네이버 웍스 DOM에 달려 있다는 점을 생각하면 이 비용은 작지 않다.

## 다른 다섯 후보는 지금 탈락이고, Tauri 3 CEF만 지켜볼 만하다

| 후보 (2026-11 기준) | 엔진 Win / mac | R2 반환값 | R3 경로 + 페이지 드롭 | R5 모달 | 성숙도 | 판정 |
|---|---|---|---|---|---|---|
| Tauri 2.13 (wry) | WebView2 / WKWebView | ✅ `eval_with_callback` | Win은 CDP 재연, mac은 포크 | 숨김 | 안정(멀티웹뷰는 `unstable`) | Safari 실측 통과 시 유지 가능 |
| Electron 45.5 | Chromium / Chromium | ✅ Promise | ✅ preload + `getPathForFile`(디렉터리 미검증), CDP 대안 | 오버레이 뷰 또는 `<webview>` | 안정 | 엔진 동일성 기준 최선 |
| Tauri 3 + CEF | Chromium / Chromium | 문서 없음 | CEF 드래그 핸들러는 있으나 Tauri 노출 문서 없음 | 미상 | 알파 | 지켜볼 것 |
| Electrobun 2 + CEF | Chromium / Chromium | 반환값 없음(preload 푸시로 대체) | 문서 없음 | ✅ 마스크 | 신생, 1인 유지 | 탈락 |
| Wails v3.1 | WebView2 / WKWebView | ❌ 반환값 없음 | ❌ macOS에서 드롭을 소비 | 창 내 멀티웹뷰 자체가 없음 | 갓 나온 안정판 | 탈락 |
| Qt WebEngine | Chromium / Chromium | ✅(이번 조사에서 재확인 안 함) | 이벤트 필터(가능성 있음) | ✅ QML 오버레이 | 안정 | UI 전면 재작성 필요로 탈락 |

Tauri CEF 런타임은 Rust와 Svelte를 그대로 두고 엔진만 Chromium으로 바꾸는 선택지라 LostFinder와 가장 잘 맞아 보인다. 하지만 지금 쓸 수 있는 상태가 아니다. 공식 문서는 CEF 런타임이 "Tauri 3.0 알파에서 새로 도입되었고 Tauri 2.0에서는 사용할 수 없다"고 밝힌다 ([Tauri v3 CEF 문서](https://v3.tauri.app/develop/cef/)). `tauri-runtime-cef`의 최신 버전은 **3.0.0-alpha.7(2026-11-06)이며 안정판은 없다** ([crates.io](https://crates.io/api/v1/crates/tauri-runtime-cef)). Windows에서는 렌더러가 샌드박스 없이 돌고, 번들은 "수백 MB" 커지며, 첫 빌드 때 약 1 GB의 CEF 바이너리를 내려받는다. JS 반환값, 드래그 앤 드롭, 초기화 스크립트도 문서화되어 있지 않다.

눈여겨볼 점은 초기 도입자들이 macOS만 CEF로, Windows와 Linux는 wry로 출시하고 있다는 것이다 ([hazel PR #612](https://github.com/MapleTechLabs/hazel/pull/612)). 한 바이너리는 런타임을 하나만 쓰므로 ([Tauri v3 Webview Runtime](https://v3.tauri.app/develop/webview-runtime/)), 사실상 OS별로 빌드를 나누는 방식이다. 이를 LostFinder에 적용하면 Windows는 이미 Chromium인 WebView2를 그대로 쓰면서 Windows CEF의 비샌드박스 문제도 피하고, macOS만 CEF로 돌린다. 결국 기존 코드를 유지하면서 두 OS 모두 Chromium을 쓰게 된다. CEF에는 드래그가 들어올 때 데이터를 읽은 뒤 `false`를 반환해 기본 드롭을 진행시키는 `CefDragHandler::OnDragEnter`도 있다 ([CEF cef_drag_handler.h](https://github.com/chromiumembedded/cef/blob/master/include/cef_drag_handler.h)). Tauri가 이 핸들러를 노출하면 R3도 깔끔하게 풀린다. 베타나 안정판이 나오면 다시 평가할 가치가 있다.

### 나머지 세 후보가 탈락하는 이유

Electrobun은 v2.0.7 안정판(2026-11-20)까지 나왔다 ([Electrobun releases](https://github.com/blackboardsh/electrobun/releases)). 네이티브 뷰에 사각형 구멍을 뚫어 호스트 HTML 모달을 위에 보여 주는 마스크 기능은 후보 중 R5를 가장 잘 해결한다. 하지만 Windows의 WebView2는 이 마스크를 무시하므로 CEF가 필요하다. 드롭된 파일의 경로에 관한 문서도 없고, `executeJavascript`는 반환값 없는 호출만 문서화되어 있다 ([Electrobun webview 태그 문서](https://docs.electrobun.dev/electrobun/apis/browser/electrobun-webview-tag/)). 공식 지원 플랫폼은 macOS 14 이상과 Windows 11 이상뿐이다. README에는 이슈와 PR이 검토되리라는 "기대를 하지 말라"는 문구까지 있다 ([Electrobun README](https://github.com/blackboardsh/electrobun)). Windows 10을 쓰는 업무용 PC가 빠지고 사실상 1인이 유지한다는 점은 업무용 앱에 큰 위험이다.

Wails v3는 2026-10-26에 v3.0.0 안정판이 나왔지만 ([Wails v3.0.0](https://github.com/wailsapp/wails/releases/tag/v3.0.0)), 한 창에 여러 웹뷰를 넣는 기능이 없다. 관련 PR #4880은 아직 열려 있고 설계 제안 #6629는 2026-11-29에야 올라왔다 ([Wails #4880](https://github.com/wailsapp/wails/pull/4880), [Wails #6629](https://github.com/wailsapp/wails/issues/6629)). `ExecJS`에는 반환값이 없다 ([webview_window.go @ v3.1.0](https://github.com/wailsapp/wails/blob/v3.1.0/v3/pkg/application/webview_window.go)). macOS의 `performDragOperation:`은 경로를 수집한 뒤 `NO`를 반환해 드롭을 소비해 버린다 ([webview_window_darwin.m @ v3.1.0](https://github.com/wailsapp/wails/blob/v3.1.0/v3/pkg/application/webview_window_darwin.m)). 엔진은 Tauri와 같아서 네이버 웍스 문제도 그대로 안고 있으므로, 이 앱에서는 모든 면에서 Tauri보다 불리하다.

Qt WebEngine은 기술적으로는 요구사항을 맞출 수 있다. 하지만 Svelte UI를 Qt로 전면 재작성해야 하고, QtWebEngineProcess, `.pak` 리소스, ICU, macOS 헬퍼 엔타이틀먼트까지 함께 배포해야 한다 ([Qt WebEngine 배포 문서](https://doc-snapshots.qt.io/qtwebengine/qtwebengine-deploying.html)).

## 웹뷰 밖의 길: 공식 API는 문제 자체를 없애고, 브라우저 확장은 기능을 줄인다

R1, R2, R3, R5가 어려운 이유는 결국 LostFinder가 서드파티 웹 UI를 임베드하고 그 DOM을 긁기 때문이다. 네이버 웍스 Drive API 2.0을 쓰면 이 전제 자체를 바꿀 수 있다.

### Drive API 2.0: 대조만 해도 R2가 DOM에서 분리된다

Drive API는 내 드라이브와 공용 드라이브에서 목록 조회, 폴더 생성, 업로드, 다운로드, 복사, 이동, 이름 변경을 모두 제공한다 ([Drive API 개요](https://developers.worksmobile.com/kr/docs/drive)). 하위 항목 목록 API는 항목마다 `fileName`, `fileSize`, `filePath`, `fileType`과 `IN_PROGRESS` 같은 `statuses`를 돌려주고, 커서 방식으로 한 번에 최대 200개씩 페이지를 넘긴다 ([파일 목록 API](https://developers.worksmobile.com/kr/docs/drive-file-list)). 해시는 제공하지 않는다. 그래도 상대 경로와 바이트 크기로 로컬 트리와 원격 트리를 비교하면 대화상자 없이 '올리기 실패' 목록을 계산할 수 있다(추론). 그러면 R2가 `.ly_upload_fail` 셀렉터에 의존하지 않게 된다. 사용자가 앱 안에서 로컬 폴더와 원격 폴더를 직접 고르게 하면 R1, R3, R5까지 사라진다. 그 경우 `unstable` 멀티웹뷰 없이 평범한 Tauri 앱으로 두 OS를 쉽게 지원할 수 있다.

제약도 분명하다. Drive API는 사용자 계정의 OAuth 토큰만 받고, **서비스 계정 토큰은 명시적으로 거부한다** ([Drive API 개요](https://developers.worksmobile.com/kr/docs/drive)). 토큰 엔드포인트가 `client_secret`을 요구하므로 배포하는 바이너리에 시크릿을 넣어야 한다. PKCE나 루프백 리디렉트를 허용하는지는 문서에 나오지 않는다 ([OAuth 문서](https://developers.worksmobile.com/kr/docs/auth-oauth)). 관리자 권한 표에 "Developers" 메뉴가 있는 것으로 보아 Developer Console은 관리자 전용으로 보인다 ([관리자 권한 관리](https://help.worksmobile.com/en/admin-guides/security/administrator-authorities/manage-administrator-authorities)). 이는 추론이지만, 맞다면 테넌트 관리자가 앱을 한 번 만들어 줘야 한다. 호출 한도는 Free 플랜이 분당 60회, 유료 플랜이 분당 240회이고 동시 요청은 5개까지다 ([Rate limits](https://developers.worksmobile.com/kr/docs/rate-limits)). 수백~천 장 규모의 폴더를 대조하기에는 충분하다. 다만 웹 업로드가 실패했을 때 원격에 부분 항목이 남는지, 실제로 동작하는 서드파티 업로더 사례가 있는지는 확인하지 못했다. 웹 업로드는 그대로 두고 `file.read` 범위로 대조만 하는 하이브리드가 위험이 가장 낮은 첫걸음이다.

### 드라이브 탐색기: 업로드 수단을 바꾸는 제품 차원의 질문

공식 데스크톱 클라이언트인 드라이브 탐색기는 Windows에서는 가상 드라이브(`NAVER WORKS Drive (W:)`)로, macOS에서는 File Provider 기반의 Finder 항목으로 동작한다 ([드라이브 탐색기 설치](https://help.worksmobile.com/ko/use-guides/drive/explorer/install/), [macOS 설치](https://help.worksmobile.com/ko/use-guides/drive/explorer/macos/install/)). 실패한 항목의 이름과 원인을 목록으로 보여 주는 기능도 있다 ([동기화 실패 및 충돌](https://help.worksmobile.com/ko/use-guides/drive/explorer/windows/sync-fail-conflict/)). 대신 Standard 이상 플랜과 PC 관리자 권한이 필요하고, 계정당 PC는 3대까지이며, 문서화된 자동 재시도 기능은 없다. 사용자가 업로드 수단을 드라이브 탐색기로 바꾼다면 LostFinder가 하는 일의 상당 부분이 필요 없어진다. 이는 기술 선택이라기보다 제품 차원의 질문이다.

### 브라우저 확장: 가능하지만 현재 기능 세 가지를 잃는다

브라우저 확장은 기술적으로는 가능하지만 지금 앱을 그대로 대체하지는 못한다. Chromium은 드롭된 항목에 읽기 권한을 자동으로 준다 ([Chromium 권한 컨텍스트](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)). 하지만 콘텐츠 스크립트의 격리된 환경에서 `getAsFileSystemHandle`이 동작한다는 출처는 찾지 못했다. 이렇게 얻은 핸들은 네이버 웍스 사이트의 origin에 묶여 있어서, 스펙상 origin이 다른 확장 페이지로 넘기면 `DataCloneError`가 난다 ([File System Standard](https://fs.spec.whatwg.org/)).

이 API로는 부모 폴더로 올라갈 수도, 절대 경로를 얻을 수도 없다. 그래서 원본 옆에 `<source>_backup`을 자동으로 만들 수 없다. 탐색기나 Finder로 폴더를 열어 주는 수단도 Downloads 안의 파일에 쓰는 `chrome.downloads.show()`뿐이다 ([chrome.downloads](https://developer.chrome.com/docs/extensions/reference/api/downloads)). 복사 성능도 부담이다. Chrome 154 macOS에서 익숙하지 않은 확장자 파일은 쓰기를 마칠 때 파일당 약 45~75 ms가 걸렸다 ([drawbar #228](https://github.com/jmoo/drawbar/issues/228)). Safe Browsing 판정에 따라 쓰기가 막힐 수도 있다 ([MDN createWritable](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)). Safari와 Firefox는 이 API를 지원하지 않는다 ([caniuse](https://caniuse.com/native-filesystem-api)). 결국 자동 백업 폴더 생성, 폴더 열기, 절대 경로 표시라는 현재의 사용자 경험 세 가지를 포기할 수 있을 때만 검토할 만하다.

## 결정 전에 돌려야 할 검증 네 가지

아래 검증은 순서가 중요하다. 1번 결과에 따라 2번과 3번 중 어느 쪽에 힘을 실을지가 정해진다. 각 검증의 소요 기간은 조사 노트가 제안한 1~2일 규모를 기준으로 한 추정치이며, 실제로 측정한 값은 아니다.

| 순서 | 검증 | 통과 기준 | 실패 시 의미 |
|---|---|---|---|
| 1 | Mac의 Safari.app에서 네이버 웍스 Drive 로그인(SSO 포함) → 중첩 폴더 드래그 앤 드롭 → 업로드 실패 유도 | 폴더 구조가 그대로 올라감, `.ly_upload_fail` 대화상자와 실패 파일명이 Chrome과 같은 DOM으로 나타남, 미지원 브라우저 배너가 없음 | WKWebView 기반 스택(Tauri wry, Wails) 전부 탈락 → Electron(또는 향후 Tauri 3 CEF) |
| 2 | Tauri 2.13으로 업그레이드한 macOS 스파이크: 반환값을 `false`로 바꾼 포크, `eval_with_callback`, Safari 형식 UA | 드롭 시 Rust가 절대 경로를 받고 네이버 웍스 업로드도 시작됨, 실패 대화상자 추출 성공, 입력란에서 방향키를 눌러도 제어문자가 들어가지 않음(#10194), 재실행 후 로그인 유지 | 포크나 입력 버그를 감당할 수 없음 → Electron |
| 3 | 두 OS에서 Electron 스파이크: `WebContentsView` + sandbox preload, Explorer와 Finder에서 폴더 드롭 | `getPathForFile`이 폴더 절대 경로를 반환하고 네이버 웍스 자체 업로드도 시작됨, `<webview>` 또는 오버레이 뷰로 모달이 표시됨 | 디렉터리 경로를 못 얻으면 `webContents.debugger` CDP 재연으로 대체(Electron은 유지 가능하나 장점 일부를 잃음) |
| 4 | 테넌트 관리자에게 Developer Console OAuth 앱을 만들 수 있는지 확인하고, 웹 업로드 실패 후 하위 항목 목록을 조회 | 앱 생성 가능, 실패 파일이 목록에 없거나 상태 값으로 구별됨 | API 대조 경로는 보류하고 DOM 스크래핑 유지 |

판단 규칙은 이렇다. 1번이 실패하면 고민할 것 없이 Electron이다. 1번과 2번이 모두 통과하면 Tauri를 유지할 수 있다. 다만 이는 엔진이 둘로 나뉘는 것을 감수하겠다는 결정이므로, 네이버 웍스가 업데이트될 때마다 macOS에서 확인할 체크리스트를 운영 절차에 넣어야 한다. macOS가 가끔 쓰는 보조 플랫폼이 아니라 Windows와 동등한 1급 플랫폼이라면, 1번과 2번이 통과하더라도 3번 결과를 보고 Electron 쪽으로 기우는 것이 합리적이다. 4번은 어떤 스택을 고르든 R2를 DOM에서 떼어 낼 수 있는 별개의 개선이므로 함께 진행할 가치가 있다. 2번 스파이크에는 Tauri 2.9 → 2.13 업그레이드가 포함된다. Tauri를 유지하게 되면 이 업그레이드 덕분에 Windows 빌드에서도 `unsafe` COM 코드를 걷어 낼 수 있다.

## 결론

이번 재검토에서 가장 크게 바뀐 인식은, 질문이 "어떤 프레임워크를 쓸 것인가"에서 "macOS에서 네이버 웍스를 어떤 엔진으로 돌릴 것인가"로 바뀌었다는 점이다. Tauri가 2.11~2.13에서 메운 공백은 실제 진전이다. 반환값을 받는 eval, 프로필, macOS 좌표와 포커스 수정이 그렇다. 하지만 LostFinder를 묶고 있는 것은 Tauri가 아니다. 네이버 웍스가 Chromium만 지원한다는 사실과 앱이 그 DOM에 의존한다는 사실이다. 그래서 두 후보의 위험은 비대칭이다. Electron의 최악의 경우는 이미 Windows에서 동작하는 CDP 재연을 두 OS로 옮기는 것이다. macOS에서 Tauri를 쓸 때의 최악의 경우에는 우회책이 없다.

두 번째 통찰은 macOS 포팅이 오히려 Windows 구현의 약점을 드러낸다는 점이다. macOS의 두 해법인 wry 통과 방식과 Electron preload는 모두 드롭을 관찰만 하고 소비하지 않는다. 반면 Windows의 CDP 재연은 Tauri가 WebView2 드롭을 끄는 바람에 생긴, 시스템에서 가장 취약한 부품이다. Electron으로 가면 이 부품이 Windows에서도 사라진다. 길게 보면 Tauri 3의 'macOS만 CEF' 구성은 엔진 분열을, Drive API 대조는 DOM 의존을 풀어 줄 수 있다. 이렇게 출구가 두 갈래 열려 있으므로, 지금의 스택 선택을 되돌릴 수 없는 결정으로 볼 필요는 없다.
