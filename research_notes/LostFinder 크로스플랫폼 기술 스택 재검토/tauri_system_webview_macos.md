# Tauri 2 (system webview: WKWebView / WebView2) for LostFinder on macOS + Windows, plus a brief look at Wails v3 (as of 2026-11-30)

Scope: Tauri 2 on the system webview only (no CEF/Chromium runtime). Versions checked directly from GitHub source and releases: **tauri 2.13.0 (released 2026-11-28)**, **tauri-runtime-wry 2.13.0**, **wry 0.58.2 (2026-11-26)**, **Wails v3.1.0 (2026-11-01)**. Source code was read at those tags, so the code-level claims below describe the latest releases, not older blog posts.

---

## Q1. Is Tauri 2 multiwebview (`Window::add_child`) still behind `unstable`, and what macOS bugs are known (positioning, resizing, focus, z-order, hide/show, HiDPI, input)?

### Takeaway
Yes. In tauri 2.13.0 (2026-11-28), `Window::add_child` and the related multiwebview APIs still require the `unstable` Cargo feature. On macOS, side-by-side child webviews work, and recent wry releases fixed several bounds, focus and drag issues. The serious macOS-specific risk that remains is **keyboard input corruption in child webviews**: arrow keys insert control characters, and some sites see doubled characters. These issues are still open and directly affect typing inside the embedded NAVER WORKS page.

### Cited Findings
- Latest release: `tauri-v2.13.0` was published 2026-11-28. The earlier 2.x line: 2.12.0 on 2026-09-26, 2.11.0 on 2026-04-30, 2.10.0 on 2026-02-02, and 2.9.0 (the version LostFinder uses) on 2025-10-20 — [tauri GitHub releases](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)
- At 2.13.0, `Cargo.toml` still defines `unstable = ["tauri-runtime-wry?/unstable"]`, and the `multiwebview` example declares `required-features = ["unstable"]`. In `webview/mod.rs`, the multiwebview APIs are gated with `#[cfg(feature = "unstable")]` / `doc(cfg(feature = "unstable"))` — [tauri Cargo.toml @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/Cargo.toml); [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)
- Multiwebview was first added behind `unstable` in the v2 alpha cycle (PR #8280). It has stayed behind the flag throughout 2.x — [tauri CHANGELOG](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/CHANGELOG.md)
- The only multiwebview change in 2.13.0 is Linux-only: child webviews from `add_child` are now placed at their bounds on GTK. There is no macOS child-webview change in 2.13.0 — [tauri 2.13.0 release notes](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)
- The 2.13 docs describe child webviews from `Window::add_child` (`unstable`) as having "a fixed position and size by default". `Webview::set_auto_resize` / `WebviewBuilder::auto_resize` scale the bounds with the window client area — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)
- Recent macOS child-webview fixes in wry. 0.57.4 (2026-11-25): "fix `WebView::bounds` returning a wrong `y` position for a child webview whose parent view uses a flipped coordinate system". 0.57.1 (2026-10-23): "only activate the application and request initial keyboard focus when the new webview is both visible and focused. Creating hidden or unfocused webviews no longer steals focus". Older: "Handle flipped coordinates when adding a WebView as a child", plus fixes for menu keyboard shortcuts when the webview is added as a child — [wry CHANGELOG @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/CHANGELOG.md)
- tauri-runtime-wry 2.13.0 depends on `wry = "0.58.2"` — [tauri-runtime-wry Cargo.toml](https://github.com/tauri-apps/tauri/blob/tauri-runtime-wry-v2.13.0/crates/tauri-runtime-wry/Cargo.toml)
- **Open: arrow keys insert invalid characters in input fields under the `unstable` feature on macOS** (tauri #10194, opened 2024-07-04, last updated 2026-07-02). A shipping Tauri v2 app reported on 2026-07-02 that the bug happens "only on the `unstable` / `new_as_child` multiwebview path (a child webview created via `window.add_child`)". Arrow keys insert C0 control characters such as U+001D into plain `<input>`/`<textarea>`, and these "persist to disk and silently corrupt saved user data". The reporter's root-cause reading: an arrow-key guard from wry #769 was removed in wry #798 and was "never re-applied to the child-webview path — still unguarded as of wry 0.55.1". Workaround they shipped: a JS `beforeinput` guard that cancels control-character `insertText` — [tauri #10194](https://github.com/tauri-apps/tauri/issues/10194)
- **Open: double character input in multiwebview on macOS** (tauri #8705, 2024-01-30). Reproduced on twitter.com in an `add_child` webview, and "it still happens in latest tauri (but not in wry)" as of 2024-03. There has been no activity since 2024-05, so it is unclear whether it still reproduces — [tauri #8705](https://github.com/tauri-apps/tauri/issues/8705)
- **Open: cursor flicker on macOS when a child WKWebView is layered over the host WKWebView** (wry #1763, 2026-07-08, Tauri 2.11.1 / wry 0.55.1). Both the host and the child keep receiving `mousemove` events and updating the cursor in the overlapping area — [wry #1763](https://github.com/tauri-apps/wry/issues/1763)
- Older bug, since fixed: in 2024, "multiwebview appears to only render the last child" on macOS (tauri #11376). A user reported it "Fixed by this patch" (PR #11616, "Fix regression in creating child webviews on macOS and Windows, covering the whole window") — [tauri #11376](https://github.com/tauri-apps/tauri/issues/11376); [tauri CHANGELOG](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/CHANGELOG.md)
- Open since 2024: "MacOS v2 right-click open link in new window does nothing" (tauri #8925) — [GitHub search result, tauri #8925](https://github.com/tauri-apps/tauri/issues/8925)
- In wry 0.58.2, the macOS `WryWebViewParent::keyDown:` only forwards the event to `mainMenu.performKeyEquivalent`. No arrow-keycode guard is visible in that class — [wry_web_view_parent.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/class/wry_web_view_parent.rs)
- `WebviewBuilder::accept_first_mouse` exists ("Sets whether clicking an inactive window also clicks through to the webview"). This is a macOS-specific behavior to configure — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)

### Inferences
- LostFinder's layout puts the child webview **next to** the UI, not on top of it, so the cursor-flicker bug (#1763) probably does not apply. It would apply if the layout ever overlaps the two webviews.
- The arrow-key/control-character bug (#10194) matters: NAVER WORKS Drive has text inputs (search, rename, new folder). The wry 0.55.1 → 0.58.2 changelog shows no fix, so assume it is still present in 2.13.0 until it is tested. The JS `beforeinput` guard could be injected with `initialization_script` into the NAVER WORKS webview as a mitigation, but injecting into a third-party page's editors may have side effects.
- Each `add_child` webview on macOS is an NSView subview (wry `build_as_child`). Bounds are in logical points, and the macOS fixes listed above suggest HiDPI/flipped-coordinate handling has been worked through. Expect some resize-sync work: LostFinder already sets bounds manually on Windows, and the same code path should work.

### Gaps
- I found no official Tauri statement or timeline for removing the `unstable` gate on multiwebview in 2.x. Issues mention v3 / CEF work.
- I could not confirm whether #8705 (double characters) still reproduces on Tauri 2.13 / wry 0.58. #10194 has no linked fix PR.
- I found no macOS-specific reports about `Webview::hide()`/`show()` on child webviews failing. Absence of reports is not proof the methods work.

---

## Q2. Does Tauri 2 now offer JS evaluation with a return value? If not, how would it be done on macOS?

### Takeaway
**Yes. Since tauri 2.11.0 (2026-04-30), `Webview::eval_with_callback(js, Fn(String))` exists on all platforms.** On macOS it calls `WKWebView evaluateJavaScript:completionHandler:` and passes the result to the callback as a JSON string. On Windows it uses WebView2's `ExecuteScript` completion. LostFinder can replace its Windows-only `with_webview` → `ICoreWebView2::ExecuteScript` code with this single cross-platform API. **Caveat:** JS exceptions are not reported. Return a `JSON.stringify(...)`'d string and wrap the script in try/catch.

### Cited Findings
- tauri CHANGELOG 2.11.0: "Add `eval_with_callback` to the Tauri webview APIs and runtime dispatch layers" (PR #14925, merged 2026-02-10). 2.11.0 was released 2026-04-30 — [tauri CHANGELOG](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/CHANGELOG.md); [PR #14925](https://github.com/tauri-apps/tauri/pull/14925); [tauri releases](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.11.0)
- A related 2022 feature request, tauri #5441 "Call javascript function from Rust (expose wry's eval_with_callback in tauri)", shows as closed. I did not verify whether #14925 is what closed it — [tauri #5441](https://github.com/tauri-apps/tauri/issues/5441)
- API docs at 2.13.0: `pub fn eval_with_callback(&self, js: impl Into<String>, callback: impl Fn(String) + Send + 'static)`. "The evaluation result will be serialized into a JSON string and passed to the callback function. Exception is ignored because of the limitation on Windows. You can catch it yourself and return as string as a workaround." — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)
- wry's macOS `eval` with a callback calls `evaluateJavaScript_completionHandler`, serializes a non-null result with `NSJSONSerialization ... FragmentsAllowed`, and passes `""` when the value is null. Errors are only logged with the `tracing` feature at debug level. Scripts are queued in `pending_scripts` until the page is ready — [wry wkwebview/mod.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- wry 0.57.1 changelog: "Log `eval` exceptions when `tracing` feature's enabled at `debug` level" — [wry CHANGELOG](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/CHANGELOG.md)
- Fallback if needed: on macOS, `PlatformWebview::inner()` "Returns the [WKWebView] handle" as `*mut c_void`, and `controller()` and `ns_window()` are also exposed. Through `Webview::with_webview`, this allows calling WKWebView APIs directly via `objc2` / `objc2-web-kit` (for example `evaluateJavaScript:inFrame:inContentWorld:completionHandler:` to target frames or content worlds) — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)

### Inferences
- For the 500 ms poll of `.ly_upload_fail`, have the script always return a string, for example `(() => { try { return JSON.stringify({...}); } catch (e) { return JSON.stringify({error: String(e)}); } })()`. The reasons: exceptions are swallowed on both platforms; WKWebView rejects some result types (DOM nodes, Promises, `undefined`); and wry's macOS code `.unwrap()`s `NSJSONSerialization`. Returning a raw `Date`-like object might panic. That last point is inferred from the code and was not tested.
- The callback string is JSON-encoded, so a JSON string returned by the script arrives double-encoded and needs two `serde_json` decodes. This is consistent with "serialized into a JSON string" in the docs.
- The current Windows `ExecuteScript` code can stay as a fallback, but upgrading 2.9 → ≥2.11 makes R2 a single code path on both OSes.

### Gaps
- I did not find documentation on whether `eval_with_callback` runs only in the main frame on macOS. If the NAVER WORKS failure dialog is rendered inside an iframe, `evaluateJavaScript:inFrame:...` through `with_webview` may be needed. I did not verify how NAVER WORKS renders the dialog.

---

## Q3. File drag & drop on macOS: do Tauri drop events fire with paths on a child webview? Does the page still receive the drop? Can the app get paths without Tauri's handler? Can a drop be replayed into WKWebView?

### Takeaway
**The macOS situation differs structurally from Windows, and it is in some ways better.** wry's macOS drag-drop handler sits inside WKWebView's own `NSDraggingDestination` overrides. If the handler returns `false`, wry forwards the drag to WebKit (`super`). So on macOS the app *can* get the absolute paths **and** let the page receive the real HTML5 drop in one pass, with no replay and no CDP. **However, Tauri 2.13.0 hard-codes `true` in its handler**, which blocks the page. Tauri maintainers acknowledged in Oct 2026 that "on macos and linux having the native handler and html5 events at the same time is possible, we just break it for all platforms in tauri." Workarounds:
- (a) Patch or fork `tauri-runtime-wry` (one line, via `[patch.crates-io]`) so it returns `false` on macOS.
- (b) Disable Tauri's handler on the child webview and intercept `performDragOperation:` yourself through the Objective-C runtime.

There is no CDP on WKWebView, so the Windows `Input.dispatchDragEvent` replay technique has no macOS equivalent. It also isn't needed.

### Cited Findings
- tauri-runtime-wry 2.13.0: when `drag_drop_handler_enabled`, Tauri installs `with_drag_drop_handler(move |event| { ...; true })`. It always returns `true`. For non-window-content (child) webviews it emits `WebviewEvent::DragDrop(Enter{paths,..}/Over/Drop{paths,..}/Leave)`, so child webviews do get path-carrying events — [tauri-runtime-wry lib.rs @ 2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-runtime-wry-v2.13.0/crates/tauri-runtime-wry/src/lib.rs)
- wry 0.58.2 macOS `drag_drop.rs`:
  - `dragging_entered`, `dragging_updated`, `perform_drag_operation` and `dragging_exited` call the handler first.
  - `if !listener(...) { msg_send![super(this), performDragOperation: drag_info] } else { Bool::YES }`. Returning `true` means WebKit never sees the drag. Returning `false` means WebKit handles it normally.
  - Paths come from `NSPasteboard readObjectsForClasses:[NSURL]` (file URLs resolved with `filePathURL`), with a fallback to the legacy `NSFilenamesPboardType`.
  - [wry drag_drop.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/drag_drop.rs)
- If no handler is installed (Tauri `disable_drag_drop_handler()` / `dragDropEnabled: false`), wry uses `Box::new(|_| false)`. Every drag then goes to WebKit, and the app gets no path event — [wry wkwebview/mod.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- Maintainer statement (FabianLars, 2026-10-22, on wry PR #1829): "on macos and linux having the native handler and html5 events at the same time is possible, we just break it for all platforms in tauri", with a link to the `true` return in tauri-runtime-wry. While verifying the docs PR #1764 (2026-07-09), he also wrote: "it works on macOS … In Tauri we always return `true` from the drag_drop handler (why?)" — [wry PR #1829](https://github.com/tauri-apps/wry/pull/1829); [wry PR #1764](https://github.com/tauri-apps/wry/pull/1764)
- wry PR #1829 ("forward non-file drags to WebKit", open since 2026-09-03) only targets non-file drags. A maintainer responded that apps can already "decide whether or not to block the behavior in the drag drop handler" — [wry PR #1829](https://github.com/tauri-apps/wry/pull/1829)
- tauri #14373 (open, 2025-10-27): `dragDropEnabled` effectively means "Tauri's internal drag and drop system is enabled, and DOM drag and drop is disabled". FabianLars (2025-12-25): "this is a technical limitation (on Windows at least) that we can't directly fix ourselves" — [tauri #14373](https://github.com/tauri-apps/tauri/issues/14373)
- The Tauri doc comment for `disable_drag_drop_handler` still says: "This is required to use HTML5 drag and drop APIs on the frontend on Windows since we replace the drag drop handler of WebView2" — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)
- Windows contrast: wry "On Windows, disable Webview2's file drop when using `WebViewBuilder::with_drag_drop_handler`". Recent Windows drop fixes include long-path (≥260 chars) drops in 0.57.1 and revoking drop targets before window destruction in 0.57.4 — [wry CHANGELOG](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/CHANGELOG.md)
- Cosmetic macOS bug when the handler is disabled (wry #1967, open, 2026-11-26): with `dragDropEnabled: false`, wry's `dragging_updated` converts WebKit's `NSDragOperation::None` into `Copy`. The green "+" badge then shows even where the page refuses the drop. "The drop itself behaves correctly; only the cursor is wrong." — [wry #1967](https://github.com/tauri-apps/wry/issues/1967)
- macOS path-collection robustness fix in wry 0.57.1: paths are collected via `readObjectsForClasses:options:` instead of the deprecated `NSFilenamesPboardType`, "fixing a panic in `drag_drop::collect_paths` when the drag source only publishes per-item `public.file-url` types or file reference URLs" (wry #1756 / #1844) — [wry CHANGELOG](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/CHANGELOG.md)

### Inferences
- **Recommended macOS approach for R3 (option a):** fork `tauri-runtime-wry` 2.13.x and change the closure's final `true` to `false` on `cfg(target_os = "macos")`, ideally only for the NAVER WORKS webview label. wry then (1) emits the `DragDrop::Drop{paths}` event, so Rust learns the absolute folder path, and (2) calls WKWebView's `performDragOperation:`, so NAVER WORKS gets a native drop with real `DataTransfer` items. This is simpler and more faithful than the Windows CDP replay. Cost: maintaining a `[patch.crates-io]` fork of tauri-runtime-wry and rebasing it on each Tauri release. Note that the fork returns `false` for Enter/Over/Leave as well, so WebKit sees the whole drag sequence.
- **Option b, no fork:** call `disable_drag_drop_handler()` on the child webview. In `with_webview`, take `inner()` (the WKWebView). Use the objc runtime (`object_getClass` + `class_replaceMethod` / `method_setImplementation` via `objc2`) to wrap `performDragOperation:` (and optionally `draggingEntered:`) on wry's `WryWebView` class. The wrapper reads `[[sender draggingPasteboard] readObjectsForClasses:@[NSURL.class] ...]`, sends the paths to Rust, then calls the original IMP. This touches a private wry class at runtime, so it may break on wry upgrades. I found no published example of this exact technique for Tauri.
- **Option c (JS only) cannot meet R3.** JS in the page can read only file names and the entry's virtual `fullPath` (relative to the dropped root), never the absolute local path. LostFinder needs the absolute path to know the "original folder".
- **Replay into WKWebView:** there is no public API to synthesize an `NSDraggingInfo` drop into WKWebView, and no CDP. A Windows-style "capture, then replay" design should therefore not be ported. Use pass-through instead (a or b).
- The Tauri `Drop.position` on macOS is computed from `draggingLocation` (window coordinates) and the webview's `frame` height, then labeled `PhysicalPosition`. For a child webview offset inside the window, and on Retina displays, the position may not be in the child's physical-pixel space. With the pass-through design, LostFinder doesn't need the position.
- With the fork, LostFinder's Windows and macOS code paths still differ: Windows needs capture plus CDP replay, macOS needs pass-through. The Rust-side event (`tauri://drag-drop` with paths) can be identical on both, so the frontend logic can stay shared.

### Gaps
- I did not find a Tauri issue or PR proposing to make the handler's return value configurable (for example "observe-only" drag-drop) for 2.x. The topic appears in discussions (#14373, wry #1829), but nothing has shipped as of 2.13.0.
- I did not test whether NAVER WORKS's drop handler behaves identically when WebKit delivers the drop after wry has observed it. Code reading says WebKit receives the unmodified `NSDraggingInfo`, but this should be verified on a Mac.

---

## Q4. Does dropping a folder onto a web page (webkitGetAsEntry / DataTransferItem directory upload) work in an embedded WKWebView the same as in Safari? Any WKWebView restrictions?

### Takeaway
WebKit (and therefore WKWebView, since Safari is itself a WKWebView client) implements `DataTransferItem.webkitGetAsEntry()` and directory entries. A folder dropped onto WKWebView through the normal WebKit path should therefore expose directory entries as it does in Safari. Two caveats: (1) I found no authoritative test of folder drops in a third-party WKWebView app on current macOS; (2) **NAVER WORKS officially supports only Chrome and Edge on PC web.** Safari/WebKit is not a supported browser for the site LostFinder embeds, so folder-upload behavior in WebKit is unverified by the vendor.

### Cited Findings
- WebKit added basic directory upload (`input.webkitdirectory`) in 2017, noting that "dataTransferItem.webkitGetAsEntry() for proper drag and drop support" would come in follow-up patches. It was initially behind an experimental flag — [WebKit changeset r221177](https://trac.webkit.org/r221177) (via search result summary; 2017, old)
- MDN describes `webkitGetAsEntry()` as returning a `FileSystemDirectoryEntry` for directories, readable recursively with `createReader().readEntries()`. It "only reads data in `dragstart` and `drop` handlers", and "WebKit and Firefox" name it `webkitGetAsEntry()` — [MDN webkitGetAsEntry](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/webkitGetAsEntry)
- An open WebKit bug (284457, 2024-12, NEW) reports that `webkitdirectory` in Safari 17.5/18.0 lets users pick individual files, and that selecting a file inside a folder "returns an empty list". This concerns the file-picker path, not drag and drop. A WebKit engineer noted that restricting the selection "would need to be done by the WebKit/WKWebView client (in this case Safari)" — [WebKit bug 284457](https://bugs.webkit.org/show_bug.cgi?id=284457)
- WKWebView clients implement the file-picker UI themselves. wry's `runOpenPanelWithParameters` sets `setCanChooseFiles(true)`, `setCanChooseDirectories(params.allowsDirectories())` and multi-select from the page's parameters. NAVER WORKS's "폴더 올리기" (`webkitdirectory`) button should therefore open an NSOpenPanel that allows folders — [wry wry_web_view_ui_delegate.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/class/wry_web_view_ui_delegate.rs)
- NAVER WORKS system requirements list **PC web: "Google Chrome latest version", "Microsoft Edge latest version"** only. Safari is not listed. PC apps support macOS 13.0+, and Drive Explorer supports macOS 12.0+. "Stable operation is not guaranteed when your system is below recommended system requirements." — [NAVER WORKS System requirements](https://help.worksmobile.com/en/use-guides/settings/supported-environment)
- NAVER WORKS Drive PC web supports folder upload via "새로 만들기 → 폴더 올리기" and "내 PC의 폴더를 드라이브 화면에 끌어다 놓는 방법" (dragging a folder from the PC onto the Drive screen) — [NAVER WORKS 사진 및 파일 올리기](https://help.worksmobile.com/ko/use-guides/drive/upload-download/upload-photo-or-file/)

### Inferences
- Under the pass-through design from Q3, the drop WebKit receives is the real Finder drag. WebKit should populate `DataTransfer.items` with directory entries exactly as Safari does, because Safari uses the same WebKit drop path.
- The bigger compatibility risk is NAVER WORKS itself. Its upload code is tested on Chromium only, so behaviors like recursive `readEntries` batching, upload progress, and the failure dialog `.ly_upload_fail` may differ on WebKit. The vendor's documentation does not establish that Safari folder drop works on NAVER WORKS. **Test manually in Safari on macOS before committing.** If drag-drop folder upload works in Safari.app, it almost certainly works in WKWebView.
- A sandboxed (Mac App Store) build adds file-access restrictions. LostFinder would presumably ship outside the App Store (Developer ID + notarization), where Tauri apps are not sandboxed by default, so WebKit's handling of dropped-file access should match Safari's.

### Gaps
- I found no source that confirms or denies folder drag-drop upload on NAVER WORKS Drive in Safari. A search summary quoted a NAVER WORKS help sentence saying folder upload is not properly supported outside Chrome/Edge, but the upload help page I fetched does not contain it. I could not locate the source page, so treat that claim as **unverified**.
- I found no WebKit release-notes entry that describes the current macOS state of `webkitGetAsEntry` for directory drops. The claim that it works rests on WebKit having implemented it and on MDN.

---

## Q5. Other WKWebView vs WebView2 differences relevant to LostFinder (cookies/session, ITP, user agent, devtools, popups/new windows, downloads, macOS FS details)

### Takeaway
- **Cookies:** by default, cookies persist on macOS in the app's default `WKWebsiteDataStore`. Tauri 2.13 adds a cross-platform `profile_identifier` (macOS 14+ / WebView2 named profiles) for isolated stores.
- **ITP:** blocks third-party cookies inside WKWebView. NAVER WORKS is loaded top-level, so its first-party login cookies should be unaffected. Cross-site SSO iframes could be affected.
- **User agent:** WKWebView's default UA lacks Safari's `Version/x Safari/y` tokens, and NAVER WORKS officially supports only Chrome/Edge. A custom Safari UA is likely needed, and site compatibility is the largest unknown.
- **Devtools:** available in release builds only through the `devtools` feature, which uses a private API on macOS (not allowed on the App Store).
- **Popups and downloads:** `on_new_window` and `on_download` exist on both platforms.

### Cited Findings
- Data store selection in wry 0.58.2 (macOS): `incognito` gives `nonPersistentDataStore`. A `data_store_identifier` with macOS ≥ 14 gives `dataStoreForIdentifier`. Otherwise `defaultDataStore` (persistent) is used — [wry wkwebview/mod.rs @ 0.58.2](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- Tauri 2.13.0 added `WebviewBuilder::profile_identifier` / `profileIdentifier`. "On macOS and iOS it maps to a `WKWebsiteDataStore` identifier, and on Windows to a WebView2 named profile, so webviews sharing a data directory get isolated cookies and storage while still sharing a single browser process". It also added `AppHandle::fetch_profile_identifiers` / `remove_profile`, and deprecated the macOS-only `data_store_identifier`. It also fixed "the `dataDirectory` and `dataStoreIdentifier` window config and JS webview options being ignored" — [tauri 2.13.0 release notes](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)
- Doc for `profile_identifier`: macOS requires ≥ 14. Windows requires WebView2 Runtime 101+ ("older runtimes ignore this setting"). Linux is unsupported — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs)
- ITP: WebKit's tracking-prevention documentation states that third-party cookies are blocked by default, with access only via the Storage Access API or a temporary popup compatibility fix — [WebKit Tracking Prevention](https://webkit.org/tracking-prevention/) (via search summary). The WebKit post "Full Third-Party Cookie Blocking and More" is dated 2020-03-24 — [WebKit blog](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/). Secondary source: Apple enabled ITP by default in WKWebView-based apps starting with iOS 14 / macOS Big Sur — [Simo Ahava](https://www.simoahava.com/privacy/intelligent-tracking-prevention-ios-14-ipados-14-safari-14/) (2020, secondary). A 2019 WebKit request for a WKWebView ITP on/off switch exists, and I could not confirm its current status — [WebKit bug 201563](https://bugs.webkit.org/show_bug.cgi?id=201563)
- User agent: WebKit bug 278284 (2024-08) reports that "the WKWebView default user agent on macOS omits the Safari version", and proposes adding `Version/<safariVersion> Safari/<wkVersion>`. The bug was still NEW in the search results — [WebKit bug 278284](https://bugs.webkit.org/show_bug.cgi?id=278284)
- Tauri exposes `WebviewBuilder::user_agent(&str)`. wry on macOS calls `setCustomUserAgent` — [webview/mod.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs); [wry wkwebview/mod.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- Precedent for UA problems: tauri #8705's reproduction required changing the UA so twitter.com would load in a Tauri macOS webview. tauri #11612 (open, 2024) reports "Error loading docs.google.com in a webview" — [tauri #8705](https://github.com/tauri-apps/tauri/issues/8705); [tauri #11612](https://github.com/tauri-apps/tauri/issues/11612)
- NAVER WORKS PC web officially supports only the latest Chrome and Edge — [NAVER WORKS System requirements](https://help.worksmobile.com/en/use-guides/settings/supported-environment)
- Devtools: the Tauri `devtools` feature "Enables the developer tools (Web inspector)… Enabled by default on debug builds. On macOS it uses private APIs, so you can't enable it if your app will be published to the App Store". `WebviewBuilder::devtools` "requires `devtools` feature flag to enable it in **release** builds". wry sets `isInspectable` (macOS 13.3+, for Safari Web Inspector) and the private `developerExtrasEnabled` key — [tauri lib.rs @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/lib.rs); [webview/mod.rs](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs); [wry wkwebview/mod.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- Popups/new windows: `WebviewBuilder::on_new_window(Fn(Url, NewWindowFeatures) -> NewWindowResponse)` exists. Tauri 2.13.0 added `WindowConfig::on_new_window` for static configuration. On macOS, wry implements it via `WKUIDelegate webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:`. An open feature request (tauri #16426, 2026-10-28) asks for "on_new_window: allow answering with a Webview, so a child-webview app can hand a script-opened tab back to the opener" — [webview/mod.rs](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs); [tauri 2.13.0 notes](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0); [wry ui delegate](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/class/wry_web_view_ui_delegate.rs); [tauri #16426](https://github.com/tauri-apps/tauri/issues/16426)
- Downloads: `WebviewBuilder::on_download(Fn(Webview, DownloadEvent) -> bool)` exists. wry has a macOS `download.rs` / `WryDownloadDelegate` (WKDownload) — [webview/mod.rs](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/src/webview/mod.rs); [wry wkwebview dir](https://github.com/tauri-apps/wry/tree/wry-v0.58.2/src/wkwebview)
- Windows-only knobs with no macOS equivalent: Tauri 2.13.0 added `browser_accelerator_keys` (F5, Ctrl+R, and so on) for Windows only — [tauri 2.13.0 notes](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)
- Tauri 2.13.0 changed the macOS app URL from `tauri://localhost` to `tauri://localhost/` to match the Windows `http://tauri.localhost/` URL. This affects only the app's own UI webview, not the external site — [tauri 2.13.0 notes](https://github.com/tauri-apps/tauri/releases/tag/tauri-v2.13.0)

### Inferences
- **R1 (persistent login):** on macOS, the default store persists cookies across launches by default, so the NAVER WORKS login should persist. The UI webview and the NAVER WORKS child share that store unless `profile_identifier` is used. wry's macOS code does not use `data_directory`; I found no handling for it there. A Windows-style custom data folder for cookie wiping is therefore not available on macOS. Use `profile_identifier` + `remove_profile` (macOS 14+) to get a "log out / reset" feature on both platforms.
- **ITP:** NAVER WORKS loads as the top-level document, so its own cookies are first-party. Problems would arise only if login or SSO depends on cross-site iframes (for example a separate auth domain embedded in an iframe). Popups are covered by WebKit's temporary popup compatibility fix. This should be tested with an actual NAVER WORKS tenant login, including SSO if the customer uses it.
- **UA:** start the child webview with a Safari-like UA (`... Version/18.x Safari/605.1.15`). Spoofing a Chrome UA on WebKit risks NAVER WORKS taking Chromium-only code paths. Because NAVER WORKS does not list Safari as supported, expect possible "unsupported browser" banners or degraded features. This is the main R6 ("behave the same") risk that the framework cannot fix.
- **Devtools in release builds:** a non-App-Store build can enable the `devtools` feature to debug NAVER WORKS DOM changes in the field. Windows (WebView2) supports devtools without private APIs.
- **R4 (Rust FS work):** recursive search and copy with `std::fs`/`walkdir` are portable. "Reveal in Finder" needs `open -R <path>` or Tauri's opener plugin instead of Explorer. **macOS-specific pitfall (inferred, not sourced in this research):** file names coming from Finder/HFS+ legacy sources may be Unicode NFD-decomposed. Korean file names scraped from the NAVER WORKS page (likely NFC) should be NFC-normalized on both sides before matching, or the "failed files" search can silently miss matches. TCC privacy prompts for Desktop/Documents/Downloads also apply to non-sandboxed apps.
- **R5 (modal overlay):** on macOS the child is an NSView subview stacked above the main WKWebView, so HTML modals cannot cover it, the same as on Windows. `Webview::hide()` should map to wry `set_visible(false)`, which uses `setHidden:`. wry already calls `setHidden(true)` for webviews created invisible. The current hide-while-modal approach should port unchanged.

### Gaps
- I found no source documenting the exact on-disk location or retention behavior of the default `WKWebsiteDataStore` for a non-sandboxed Tauri app, or whether ITP's 7-day cap on script-writable storage affects NAVER WORKS's localStorage or cookies in an app WebView.
- I did not verify whether NAVER WORKS shows an "unsupported browser" notice for Safari or WKWebView user agents.
- The NFD/NFC and TCC points are inferences from general macOS behavior and were not sourced in this pass.

---

## Q6. Wails v3: release status (late 2026) and whether it solves the macOS gaps better than Tauri

### Takeaway
Wails v3 reached **stable v3.0.0 on 2026-10-26**, with v3.1.0 following on 2026-11-01 and 3.2 nightlies after that. It does **not** solve LostFinder's macOS gaps better than Tauri:
- It has **no in-window multi-webview**. The `WebviewPanel` PR is still unmerged, and a design proposal was filed 2026-11-29.
- `ExecJS` has **no return value**.
- Its file-drop feature returns paths for elements marked with `data-file-drop-target` in your own page. Its macOS implementation consumes the drop (`performDragOperation` returns NO after collecting paths), with no pass-through to a third-party page.

Wails uses the same WKWebView/WebView2 engines, so all WebKit-side and NAVER WORKS compatibility issues are identical.

### Cited Findings
- Releases: `v3.0.0` published 2026-10-26 (not prerelease), `v3.1.0` 2026-11-01, `v3.2.0-nightly.*` through 2026-11-23. v2 continues (v2.17.1, 2026-11-01) — [Wails GitHub releases](https://github.com/wailsapp/wails/releases/tag/v3.0.0)
- v3.0.0 notes: "Wails v3 is here… using each platform's native WebView instead of a bundled browser… It has been nearly four years since the first v3 alpha in January 2023". Highlights include multiple windows, services and static-analysis bindings. Requires Go 1.26+ — [Wails v3.0.0 release](https://github.com/wailsapp/wails/releases/tag/v3.0.0)
- Beta history: v3 was promoted from alpha to beta around 2026-08-02 (v3.0.0-beta.2) and went through beta.34 (2026-10-20) — [search results: docs-preview.wails.io changelog](https://docs-preview.wails.io/changelog/); [Wails releases](https://github.com/wailsapp/wails/releases)
- Multi-webview in one window: PR #4880 "feat(v3): Add WebviewPanel for embedding multiple webviews in a window" (opened 2026-01-14, still **open**). WEP #6629 "Native webview panels in a window" was opened 2026-11-29, with #4880 as the reference implementation. A long-standing request, #1997 "Multiple Containers in the same Window" (2022), is still open — [Wails #4880](https://github.com/wailsapp/wails/pull/4880); [Wails #6629](https://github.com/wailsapp/wails/issues/6629); [Wails #1997](https://github.com/wailsapp/wails/issues/1997)
- JS eval: v3.1.0 `func (w *WebviewWindow) ExecJS(js string)` has no return value or callback — [webview_window.go @ v3.1.0](https://github.com/wailsapp/wails/blob/v3.1.0/v3/pkg/application/webview_window.go)
- File drop: the `EnableFileDrop` option reads "files dragged from the OS onto elements with the `data-file-drop-target` attribute will trigger a FilesDropped event", which carries dropped file names and drop-target details — [webview_window_options.go @ v3.1.0](https://github.com/wailsapp/wails/blob/v3.1.0/v3/pkg/application/webview_window_options.go); [webview_window.go](https://github.com/wailsapp/wails/blob/v3.1.0/v3/pkg/application/webview_window.go)
- macOS implementation (v3.1.0 `webview_window_darwin.m`): `performDragOperation:` reads `NSFilenamesPboardType`, computes the drop point in WKWebView coordinates, calls `processDragItems(...)`, and `return NO` — [webview_window_darwin.m @ v3.1.0](https://github.com/wailsapp/wails/blob/v3.1.0/v3/pkg/application/webview_window_darwin.m)
- Open macOS input issue in Wails v3: "[v3][macOS]: Third-party IME causes Wails v3 button click event loss" (#6516, 2026-10-30) — [Wails #6516](https://github.com/wailsapp/wails/issues/6516)

### Inferences
- Wails v3 would need custom native code (cgo/Objective-C) for three things: a second WKWebView in the window, `evaluateJavaScript:completionHandler:`, and drag pass-through. That is more native work than Tauri 2.13, where (1) child webviews exist (even if `unstable`), (2) `eval_with_callback` is built in, and (3) drag pass-through is a one-line fork.
- Wails's dependence on `NSFilenamesPboardType` for drops is the same legacy approach wry moved away from in 0.57.1 after a panic when drag sources publish only `public.file-url` types. This is a minor robustness point in Tauri's favor.
- Wails v3 is newly stable (about one month old as of 2026-11-30) and its API is still evolving, for example the WebviewPanel proposal. For this app, it offers no capability advantage over Tauri on macOS.

### Gaps
- I did not check Wails v3's Windows file-drop implementation or whether it supports drop pass-through to WebView2.
- I did not verify whether Wails v3's macOS drop handler is reached when the drop lands on the WKWebView itself (WKWebView registers its own drag types), as opposed to the window delegate. The quoted code is on `WebviewWindowDelegate`.

---

## Q7 (summary). R1–R6 on macOS with Tauri 2.13.0: works / breaks / workaround

### Takeaway
On macOS with Tauri 2.13.0:
- **R1, R2, R4 and R5 are achievable** with modest work.
- **R3 is achievable, but only by forking `tauri-runtime-wry` (one line) or by swizzling methods with the objc runtime.** The fork route is architecturally cleaner than the Windows CDP replay.
- **R6 ("behaves the same") is limited mainly by things the framework cannot fix:** NAVER WORKS officially supports only Chrome/Edge, so WebKit behavior is unverified, and macOS child webviews have an open keyboard-input bug.

### Cited Findings
- R1 (embed with persistent cookies, side by side): `add_child` is still `unstable` in 2.13.0, and the default `WKWebsiteDataStore` is persistent. **Works**, with the risks noted in Q1/Q5 — [Cargo.toml @ v2.13.0](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/Cargo.toml); [wry wkwebview/mod.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- R2 (inject JS and get return values): `Webview::eval_with_callback` (tauri ≥ 2.11.0) uses `evaluateJavaScript:completionHandler:` on macOS. **Works**, and replaces the Windows-only `ExecuteScript` code — [tauri CHANGELOG](https://github.com/tauri-apps/tauri/blob/tauri-v2.13.0/crates/tauri/CHANGELOG.md)
- R3 (drop gives absolute path and the page still receives the drop): **breaks with stock Tauri on macOS** (handler returns `true`, so the page never sees the drop). **Workaround:** handler returning `false`, which requires a fork, gives both — [tauri-runtime-wry lib.rs](https://github.com/tauri-apps/tauri/blob/tauri-runtime-wry-v2.13.0/crates/tauri-runtime-wry/src/lib.rs); [wry drag_drop.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/drag_drop.rs); [wry PR #1829 maintainer comment](https://github.com/tauri-apps/wry/pull/1829)
- R5 (hide the child while an HTML modal is open): the child is an NSView above the main webview. The same hide approach applies, and wry uses `setHidden:` — [wry wkwebview/mod.rs](https://github.com/tauri-apps/wry/blob/wry-v0.58.2/src/wkwebview/mod.rs)
- R6 risks: open macOS child-webview input bug — [tauri #10194](https://github.com/tauri-apps/tauri/issues/10194); NAVER WORKS supported browsers are Chrome/Edge only — [NAVER WORKS System requirements](https://help.worksmobile.com/en/use-guides/settings/supported-environment)

### Inferences
- R4 (Rust file-system work): **works**. Swap Explorer for Finder (`open -R`) and normalize Unicode (NFC) when matching Korean file names (unsourced, see Q5).
- Upgrade path from 2.9: moving to 2.13 brings `eval_with_callback`, `profile_identifier`, `on_new_window` config, and many wry macOS drag/focus fixes. The upgrade is worth doing before any macOS port.
- Before choosing a stack, run a 1–2 day spike on a Mac:
  1. In Safari.app, log in to NAVER WORKS Drive, drag-drop a nested folder, and trigger the upload-failure dialog. If this fails in Safari, no WKWebView-based stack (Tauri or Wails) can meet R6, and a bundled-Chromium option, covered by the other researcher, becomes necessary.
  2. Build the Tauri 2.13 child webview with the forked handler that returns `false`, and verify both the path event and the page upload.
  3. Type in NAVER WORKS inputs in the child webview to check whether #10194 reproduces.

### Gaps
- None of the above was executed on real macOS hardware in this research. All conclusions come from source-code reading at the release tags plus issue threads.
