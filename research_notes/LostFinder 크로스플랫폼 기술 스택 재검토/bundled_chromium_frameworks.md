# Bundled-Chromium desktop frameworks for LostFinder (Electron, Tauri CEF runtime, Electrobun+CEF, Qt WebEngine) — state as of 2026-11-30

Requirement key used below (from the LostFinder brief): R1 embed NAVER WORKS Drive with persistent login next to app UI · R2 inject JS + get return values (500 ms poll for "failed uploads" dialog) · R3 learn absolute local path of a folder dropped on the embedded page while the page still receives the drop · R4 local FS work · R5 app HTML modals above the embedded site · R6 identical Windows/macOS behaviour.

## Electron (latest stable, late 2026): how well does it satisfy R1–R6, and what does it cost?

### Takeaway
Electron 45.x (Chromium 156) is the most mature option and runs the same Chromium on both OSes. The best fit for R3 is a preload in the embedded `WebContentsView`: a capture-phase `drop` listener calls `webUtils.getPathForFile()` and sends the path over IPC, and never calls `preventDefault`, so the page still gets its native drop. No CDP replay is needed, and the code is identical on both OSes. The one thing to check is that `getPathForFile` returns the folder path for a *directory* entry. No official doc states this. If it fails, `webContents.debugger` gives the same CDP fallback on both OSes. R5 can still hit the native-view z-order problem with `WebContentsView`. It goes away if you use the (discouraged but still supported) `<webview>` tag, or a transparent overlay `WebContentsView` added on top.

### Cited Findings
**Version / maturity**
- Latest stable is **Electron 45.5.0, released 2026-11-25** (Chromium 156.0.8078.109, Node 24.22.3). Other supported lines got same-day patches: 44.11.6 (Chromium 152) and 43.8.13 (Chromium 150). — [Electron Releases](https://releases.electronjs.org/)
- Electron 40.0.0 (Jan 2026) shipped Chromium 144. Releases follow an ~8-week cadence (E40 Jan '26, E41 Mar '26, E42 May '26). — [Electron 40 blog](https://www.electronjs.org/blog/electron-40-0)
- **Electron 44+ requires macOS 13 (Ventura) or later**, and macOS 12 support was removed. — [Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes)
- Electron 45 changes for sandboxed preloads: Node module shims, `Buffer` and `setImmediate` were removed, and `ipcRenderer`/`process` now use a native EventEmitter. Electron 44 stopped exposing `clipboard` to renderers. — [Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes)

**R1 – embedding the external site, persistence**
- `BrowserView` was deprecated in Electron 30 and replaced by `WebContentsView`. Since E30, `BrowserView` is only a wrapper around `WebContentsView`. — [Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes)
- `WebContentsView` is placed with `win.contentView.addChildView(view)` and `view.setBounds({...})`. The docs' example puts two views side by side in one window. — [WebContentsView docs](https://www.electronjs.org/docs/latest/api/web-contents-view)
- With a `persist:` prefix, a partition gives "a persistent session available to all pages in the app". Without the prefix the session is in-memory. — [webview tag docs](https://www.electronjs.org/docs/latest/api/webview-tag) (the same `partition` semantics apply to `webPreferences.partition`)
- `<webview>` tag status: it is still documented and supported. It is disabled by default since Electron 5 and enabled with `webPreferences.webviewTag`. The docs say "We currently recommend to not use the `webview` tag", citing Chromium architectural changes, and suggest `iframe`/`WebContentsView` instead. It is implemented with **out-of-process iframes (OOPIF)**, wrapped in a shadow-DOM custom element. — [webview tag docs](https://www.electronjs.org/docs/latest/api/webview-tag)
- The breaking-changes list up to E45 shows no removal of `<webview>`. The only webview entry is the E28/E29 `crashed` → `render-process-gone` event change. — [Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes)

**R2 – JS injection with return values, CDP**
- `executeJavaScript(code)` returns `Promise<any>` that "resolves with the result of the executed code". — [webview tag docs](https://www.electronjs.org/docs/latest/api/webview-tag) (WebContents has the same API)
- `webContents.debugger` (main process): `attach('1.1')` and `sendCommand(method, params, sessionId)` → `Promise<any>`, plus `message`/`detach` events. The session ends if DevTools is opened on that webContents. — [Debugger docs](https://www.electronjs.org/docs/latest/api/debugger)

**R3 – dropped-folder path while the page still handles the drop**
- **`File.path` was removed in Electron 32.0** in favour of `webUtils.getPathForFile`. — [Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes)
- `webUtils.getPathForFile(file)` is a **renderer** API. It returns the file system path the `File` points to, an empty string for JS-created files, and throws for non-File inputs. With contextIsolation enabled it must be called in the **preload** and exposed via `contextBridge`. The docs advise against exposing full paths to web content. The docs do **not** mention directories. — [webUtils docs](https://www.electronjs.org/docs/latest/api/web-utils)
- A real-world **sandboxed, context-isolated preload** maps dropped `File`s through `webUtils.getPathForFile` and sends only top-level paths to main, where folders are walked in Rust. This shows the call works in sandboxed preloads and on drops. — [coffret PR #335](https://github.com/x7c1/coffret/pull/335)
- Another project resolves a **dropped folder's** absolute path with `webUtils.getPathForFile` after detecting `webkitGetAsEntry().isDirectory`. However, a reviewer on that PR flagged that its bridge might not actually expose `webUtils`, and the PR says no manual desktop test was run. Treat it as weak evidence. — [Lody PR #312](https://github.com/LodyAI/Lody/pull/312)
- VS Code replaced `File.path` with `webUtils.getPathForFile` for drops from the native explorer. Its test plan covers dropping files into the file tree and terminal. — [microsoft/vscode PR #213031](https://github.com/microsoft/vscode/pull/213031)
- Edge cases: Chrome on macOS can produce a drop with no files at all. — [NativePHP PR #170](https://github.com/NativePHP/desktop/pull/170). `dataTransfer.files` is sometimes empty on some Linux distros (E29), which doesn't matter here. — [electron#41977](https://github.com/electron/electron/issues/41977)
- A recent Electron fix covers drags started *inside* a WebContentsView being refused by cross-site iframes. This is about in-page drags, not OS→page drops. Backports to 43/44 were pending. — [releases.electronjs.org PR 53669](https://releases.electronjs.org/pr/53669)

**R5 – layering**
- `View.addChildView(view[, index])` appends by default. Re-adding an existing child "will be reordered such that it becomes the topmost view". `setBackgroundColor` accepts alpha (ARGB hex/rgba). With `setBorderRadius`, the cut-out corners still capture clicks, which implies transparent areas still hit-test. — [View docs](https://www.electronjs.org/docs/latest/api/view)
- Since E30, WebContentsViews are ordered via Chromium's Views API, not macOS NSView ordering. One issue reports native reordering problems as a result. — [electron#41979](https://github.com/electron/electron/issues/41979) (from search snippet, not fully read)

**Costs: size, memory, signing, update**
- Size and memory benchmarks conflict widely. One comparison puts Electron at 323 MB / 128 MB idle RAM, Tauri at 57 MB / 109 MB, and Electrobun at 418 MB / 208 MB. Another guide from the same publisher gives Electron ~150 MB, Tauri ~25 MB and Electrobun ~14 MB. — [Better Stack comparison](https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/) (numbers are from search snippets; methodology differs)
- macOS: the docs recommend **Electron Forge**, which uses `@electron/osx-sign` + `@electron/notarize`. Packager has `osxSign`/`osxNotarize`. **"Squirrel.Mac requires the app to be signed for automatic updates to work at all."** `safeStorage` and the cookieEncryption fuse also need signing. Windows: Azure Artifact Signing (formerly Trusted Signing) is "the cheapest option", and EV/cloud HSM certificates are required since June 2023. `@electron/windows-sign` is shared across tools. electron-builder has its own Azure guide. — [Electron code-signing tutorial](https://www.electronjs.org/docs/latest/tutorial/code-signing)

### Inferences
- **Cleanest R3 in Electron (identical on Win/mac):**
  1. Load NAVER WORKS in a `WebContentsView` with `webPreferences: { preload, partition: 'persist:works', contextIsolation: true, sandbox: true }`.
  2. In the preload, register `window.addEventListener('drop', e => { const paths = [...e.dataTransfer.files].map(f => webUtils.getPathForFile(f)).filter(Boolean); ipcRenderer.send('works-drop', paths); }, true)`.
  3. Do not call `preventDefault`/`stopPropagation`. The page's own handler then runs on the real native drop, including `webkitGetAsEntry()` folder traversal, so its upload starts normally.
  4. Expose nothing to the page through `contextBridge`. The listener lives in the isolated world, so the third-party page can't reach `webUtils`/`ipcRenderer`.

  This removes the Tauri-era "capture OS drop, then replay via CDP `Input.dispatchDragEvent`" hack. Chromium handles the OS drag natively on both OSes.
- Directory paths: the removed `File.path` historically returned the folder path for dropped folders (Chromium's `dataTransfer.files` contains a File entry for the directory). `getPathForFile` reads the same backing path, so it very likely works for folders. No official source confirms this, so it must be prototyped on both OSes. Fallback if it doesn't work: `webContents.debugger` + the existing CDP approach now works on macOS too, because it's the same Chromium.
- If NAVER WORKS's drop zone sits inside a (cross-origin) iframe, the preload only runs in the main frame by default. You'd need `nodeIntegrationInSubFrames: true` so preloads load in subframes. The listener on the top window should still see drops that land on the top document. Verify the drop zone's frame. (Based on Electron webPreferences semantics, not re-fetched.)
- R2 improvement: instead of polling `executeJavaScript` every 500 ms, the same preload can run a `MutationObserver` for the "failed uploads" dialog and push `{filenames, folder}` via `ipcRenderer`. That makes it event-driven, with no main-process eval. `executeJavaScript` (returns a Promise with the value) remains available and behaves identically on both OSes.
- R5 options:
  - **(a)** Keep the app UI and NAVER WORKS as sibling `WebContentsView`s. When a modal opens, re-add a transparent full-window "overlay" `WebContentsView` (or the app-UI view itself, resized to full window) on top via `addChildView`. Transparent regions still capture input, which is fine for modals but means the overlay must be removed/hidden when closed. Modal state must be synced via IPC.
  - **(b)** Use `<webview>` inside the single Svelte renderer. Because it's an OOPIF composited into the embedder page, ordinary CSS `z-index` modals should render over it, with no native z-order problem. The cost is relying on a tag Electron "recommends not to use". It's still supported through E45, but may change in future.
  - **(c)** A plain `<iframe>` would need X-Frame-Options/CSP stripping via `session.webRequest` plus third-party-cookie workarounds. Too hacky for a login-protected third-party site.
- R4: Node's `fs` (recursive readdir, `fs.cp` with recursive) plus `shell.showItemInFolder`/`shell.openPath` covers search, copy and reveal identically on Win/mac. The existing Rust commands would need porting to TS, or wrapping via napi-rs.
- R6: Same Chromium and the same Node APIs on both OSes. Remaining differences are OS-level (window chrome, menus, Finder vs Explorer drag sources, macOS-only signing/notarization). The Electron UA string contains "Electron/…". If NAVER WORKS sniffs UAs, `session.setUserAgent` can normalize it.
- Svelte 5 + Vite works unchanged as the renderer UI. Only Tauri `invoke` calls need replacing with a `contextBridge` IPC API.

### Gaps
- No official Electron source confirms `webUtils.getPathForFile` behaviour for a **directory** `File` from a Finder/Explorer drop. Must be prototyped on both OSes.
- Could not verify from official docs whether a transparent top `WebContentsView` passes clicks through. The `setBorderRadius` note suggests it doesn't.
- Reliable, comparable installer-size and RAM figures for Electron 45 specifically were not found. Benchmarks conflict and mostly use older Electron versions.
- electron-builder's current (late-2026) notarization/auto-update details were not fetched. The Electron docs focus on Forge.

## Tauri CEF runtime (tauri-runtime-cef): status in late 2026 and fit

### Takeaway
The CEF runtime exists but is **alpha-only and tied to Tauri 3** (tauri-runtime-cef 3.0.0-alpha.0 on 2026-09-13 → alpha.7 on 2026-11-06, no stable release). It is not available in Tauri 2.x. It would keep LostFinder's Rust + Svelte code and gives the same Chromium on Win/mac/Linux, with multiwebview (behind `unstable`), CDP hooks and persistent cookies. However, Windows renderers run **unsandboxed**, the APIs carry no stability guarantee, and the R3/R5 hooks LostFinder needs (CEF drag handler, overlay) aren't documented. It is promising, but not something to ship a cross-platform rewrite on in Nov 2026.

### Cited Findings
- The official docs say the CEF runtime "is new in the Tauri 3.0 alpha and is not available in Tauri 2.0. Its APIs may still change before the stable release." They advise pinning to a minor version because CEF types have no API-stability guarantee. The page was last updated 2026-09-13. — [Tauri v3 docs: CEF](https://v3.tauri.app/develop/cef/)
- crates.io: `tauri-runtime-cef` has max_version **3.0.0-alpha.7 (2026-11-06)**, `max_stable_version: null`. Releases: alpha.0 2026-09-13, alpha.1 09-15, alpha.2 09-21, alpha.4 09-26, alpha.5 10-01, alpha.6 10-14, alpha.7 11-06. — [crates.io API: tauri-runtime-cef](https://crates.io/api/v1/crates/tauri-runtime-cef)
- Runtimes in Tauri 3: wry (system webview; Win/mac/Linux/Android/iOS) vs CEF (bundled Chromium; Win/mac/Linux). CEF uses **winit** windowing, while wry uses tao. "A binary can only run one runtime", and no per-platform selection within one build is described. CEF serves custom schemes at `http://tauri.localhost` everywhere. — [Tauri v3 docs: Webview Runtime](https://v3.tauri.app/develop/webview-runtime/)
- Feature notes from the official docs:
  - Multiwebview is supported under the `unstable` feature.
  - CDP is exposed via `send_dev_tools_message`/`on_dev_tools_protocol`, with message IDs from `allocate_devtools_message_id()`.
  - Profile is stored at `{user cache}/{identifier}/cef`, and `persist_session_cookies` keeps session cookies across restarts.
  - Commands, events, windows, menus, tray and plugins "behave the same as on wry".
  - Alloy-style browsers (no Chrome UI).
  - Observer callbacks run on CEF's UI thread.
  - Only the `en-US` locale pack is bundled.
  - Eval-with-return-value, drag-drop and initialization scripts are **not documented**.

  — [Tauri v3 docs: CEF](https://v3.tauri.app/develop/cef/)
- Costs from the official docs:
  - Bundles are "hundreds of megabytes larger than with wry", with higher memory use.
  - The first build downloads "about 1 GB" of CEF binaries.
  - Windows/macOS need CMake + Ninja to compile CEF's C++ wrapper.
  - macOS keeps the sandbox, and signing/notarization "work as usual" with JIT entitlements. Five helper apps go in the bundle.
  - **Windows currently runs unsandboxed** (`SandboxPolicy::Required` fails to start).

  — [Tauri v3 docs: CEF](https://v3.tauri.app/develop/cef/)
- Third-party notes give the same picture: tauri 3.0.0-alpha.5 / runtime alpha.6 (2026-10-14) pinned to CEF 154.5. On Windows "renderers run unsandboxed (Tauri can't create Chromium's sandbox broker since M138)". The CEF 154 pin broke Linux packaging (missing libEGL/libGLESv2). — [kabegame tauri-runtime-cef gist](https://gist.github.com/MulverineX/4a26a5d6b20b91856c665655be7ce1eb) (third-party, unverified)
- Early adopters mostly use CEF selectively: one app ships macOS on CEF (alpha.7) while Windows/Linux stay on wry. — [hazel PR #612](https://github.com/MapleTechLabs/hazel/pull/612); [notefig PR #513](https://github.com/notefig/notefig/pull/513); [openclaw issue #21](https://github.com/arcforgelabs/openclaw/issues/21)
- CEF itself offers a clean R3 primitive: `CefDragHandler::OnDragEnter(browser, dragData, mask)`, "Called when a drag event enters the browser's web view. Drag events may originate outside the browser". "Return false for default drag handling behavior". "Only used with Alloy style." — [CEF cef_drag_handler.h](https://github.com/chromiumembedded/cef/blob/master/include/cef_drag_handler.h)

### Inferences
- Cleanest R3 in Tauri-CEF, *if* the runtime lets you install a CEF drag handler (via `WebviewCefExt`/raw CEF access, which isn't documented):
  1. Read file paths from `CefDragData` in `OnDragEnter`.
  2. Return `false` so Chromium delivers the real drop to NAVER WORKS.
  3. Confirm the drop actually happened with a page-side `drop` listener (init script) that signals over IPC.

  If no hook exists, the existing CDP `Input.dispatchDragEvent` replay could be ported through `send_dev_tools_message` and would work the same on Win and mac, since it's the same Chromium. It remains a hack, though.
- R5: child webviews in multiwebview are almost certainly separate native views, as with wry, so the same "HTML can't overlay a native child webview" problem likely remains. Stacking a transparent webview on top would need verification. Not documented.
- Migration cost: Tauri 2.9 → 3.0-alpha (breaking changes, winit instead of tao) plus a CEF build toolchain. Svelte UI and Rust FS code carry over.
- Security: loading an external third-party site in an **unsandboxed** Chromium renderer on Windows is a real downside versus Electron, which sandboxes by default.
- Status: realistically "experimental/alpha" in Nov 2026. Revisit once tauri-runtime-cef reaches beta/stable and the Windows sandbox is fixed.

### Gaps
- No official Tauri blog/release announcement for the CEF runtime was found. Status comes from v3 docs and crates.io.
- Not documented: eval with return value under CEF, initialization scripts, drag-drop events/paths, CEF drag-handler exposure, and overlay/z-order of child webviews.
- No concrete MB figures for Tauri-CEF installers. The docs only say "hundreds of megabytes larger".

## Electrobun with CEF: maturity in late 2026 and fit

### Takeaway
Electrobun reached v1.0 around Feb 2026 and **v2.0.7 stable on 2026-11-20**, with frequent betas. It can bundle CEF per platform (`bundleCEF: true`, `defaultRenderer: "cef"`). Its `<electrobun-webview>` element offers **mask selectors that punch holes in the native layer**, so host HTML modals can show above the embedded site (R5). This needs CEF on Windows; WebView2 ignores masks. R1/R2 work via `partition`, preload and `host-message`. R3 (dropped-folder paths) and eval-with-return-value are **not documented**. Official support is limited to macOS 14+ and **Windows 11+**, and a single maintainer states issues/PRs may not be reviewed, so project risk is high.

### Cited Findings
- **Releases:** v2.0.7 is the latest stable (20 Nov). v2.0.8-beta.0 → beta.11 shipped 21–29 Nov. v2.0.7 ships separate CEF tarballs for macOS/Windows/Linux (arm64, x64). — [Electrobun releases](https://github.com/blackboardsh/electrobun/releases). The Windows x64 CEF tarball is ~177 MB (2026-11-04 asset). — [same](https://github.com/blackboardsh/electrobun/releases) (via search snippet)
- **v1.0 history:** v1.0 release discussed Feb 2026, where CEF packaging is described as optional. — [GDevelop forum](https://forum.gdevelop.io/t/electrobun-has-just-been-released-are-you-guys-keeping-an-eye-on-this/74917)
- **Recent CEF fix:** v2.0.2 (2026-09-29) changelog includes a macOS CEF fix for occluded-window throttling. — [v2.0.2 changelog](https://docs.electrobun.dev/electrobun/guides/changelog/v2-0-2/)
- **README:**
  - Bun main process, with an optional Zig/Rust/Go/Odin main process.
  - System webview by default, with `bundleCEF` to pin Chromium.
  - Zstd self-extracting bundles, and a Zig BSDIFF updater with "kilobyte-scale updates".
  - Official platforms: **macOS 14+**, **Windows 11+ x64**. Windows ARM64 is beta.
  - 13.1k stars.
  - "there should be no expectation" that issues/PRs get reviewed or merged.
  - Lists dozens of apps built with it, without production-scale claims.

  — [Electrobun README](https://github.com/blackboardsh/electrobun)
- **CEF config:**
  - `bundleCEF: true` per `build.mac`/`build.win`/`build.linux`, plus `defaultRenderer: "cef"` and per-view `renderer: "cef" | "native"`.
  - Native and CEF views can coexist on macOS/Windows.
  - CEF "materially increases" size (no figures).
  - On Windows, CEF "is required for `<electrobun-webview>` masks and input passthrough".
  - Dev builds expose a CEF debugging port. Packaged builds disable it unless `remote-debugging-port` is set.

  — [Electrobun docs: Bundling CEF](https://docs.electrobun.dev/electrobun/apis/bundling-cef/)
- **CEF version:** The Electrobun release owns the CEF version, with no per-project override. CEF.md lists CEF 147.0.10 / Chromium 147.0.7727.118 as the default pair (the doc may lag the release). — [electrobun CEF.md](https://github.com/blackboardsh/electrobun/blob/main/CEF.md)
- **`<electrobun-webview>` tag (separate native BrowserView kept positioned over a host element):**
  - Attributes: `src`, `preload` ("evaluated before the embedded page's scripts"), `partition` ("Persistent session/storage partition name"), `renderer` (default `native`), `sandbox`, `passthrough`, `masks`.
  - "ordinary `z-index` cannot place host DOM over it". Masks cut **rectangular** holes, so rounded corners and partial alpha don't change the cutout.
  - On Windows "WebView2 does not honor these overlay operations" → use `bundleCEF` + CEF renderer.
  - `executeJavascript(code)` is documented only fire-and-forget.
  - Embedded page → host messaging via `window.__electrobunSendToHost(...)` in the preload, received as a `host-message` event. It works even in sandbox mode.
  - Navigation rules, plus download/new-window events.
  - **No drag-drop/file-path documentation.**

  — [Electrobun docs: webview tag](https://docs.electrobun.dev/electrobun/apis/browser/electrobun-webview-tag/)
- A third-party issue (2026-06-08) reports CEF gaps for CDP/WebDriver automation, including a `persist:default` profile gap on Windows CEF builds. — [electrobun-livewire #75](https://github.com/kiwi-init/electrobun-livewire/issues/75) (third-party)
- Benchmarks disagree on Electrobun's footprint: 418 MB / 208 MB idle with bundled Chromium in one test, versus ~14 MB / 15–30 MB (system webview) elsewhere. — [Better Stack comparison](https://betterstack.com/community/guides/scaling-nodejs/tauri-vs-electron-vs-deno-vs-electrobun/)

### Inferences
- **R5:** masks solve "modal above embedded site" without a second overlay webview. However, a dimmed backdrop *over* the embedded content can't be faked: a mask shows host DOM, not a tinted embedded view. Modal design would need, for example, an opaque backdrop or hiding the embedded view while the modal is open.
- **R2:** the preload + `__electrobunSendToHost` path (MutationObserver → push failed filenames) satisfies R2 without needing eval return values.
- **R3:** with no documented equivalent of `webUtils.getPathForFile` or a drag handler, you'd need to patch Electrobun's native (Zig/C++) layer, for example by adding CEF `OnDragEnter`. Alternatively you could use CDP via the debugging port, but that's disabled in packaged builds unless explicitly enabled. Either way it's hackier than Electron.
- **R4:** Bun's fs APIs cover FS work. The Svelte UI can be kept in the host webview.
- Windows 10 users are not officially supported, which could matter for corporate PCs. A single-maintainer project with a no-review policy is a long-term risk for a business app.

### Gaps
- Not documented: dropped-file/folder paths, `executeJavascript` return values, macOS notarization tooling details, and concrete CEF bundle sizes.
- Named production users at scale were not verified.

## Qt WebEngine (PySide6 / C++): brief fit check

### Takeaway
Qt WebEngine bundles Chromium on both OSes and can technically meet R1–R6:
- `QWebEngineProfile` persistent storage covers cookies (R1).
- `runJavaScript` with a callback returns values (R2).
- Drop events reach Qt before Chromium (R3).
- In Qt Quick, `WebEngineView` is a scene-graph item that QML can overlay (R5).

The cost is a **full UI rewrite** (Qt Widgets/QML instead of Svelte) and a heavy deployment (QtWebEngineProcess, .pak resources, ICU, macOS helper entitlements). Drag-drop quirks have also been reported. It's a poor trade for LostFinder.

### Cited Findings
- QWebEngineView is a normal widget that can be embedded in forms. — [QWebEngineView docs (Qt 6.9)](https://doc.qt.io/qt-6.9/qwebengineview.html)
- **Deployment payload:**
  - QtWebEngineCore (+Widgets/QML), plus the **QtWebEngineProcess** executable (one per view).
  - `qtwebengine_resources*.pak`, `qtwebengine_devtools_resources.pak`, `icudtl.dat`, `v8_context_snapshot.bin`, and `qtwebengine_locales`.
  - macOS: the process lives in `.app/Helpers/QtWebEngineProcess` and must be signed with the shipped `QtWebEngineProcess.entitlements`.
  - Windows needs the VC++ Redistributable ≥14.28, and `windeployqt` automates packaging.

  — [Qt WebEngine deploying (doc snapshot)](https://doc-snapshots.qt.io/qtwebengine/qtwebengine-deploying.html)
- **Drag-drop quirks:**
  - Qt 5.15.5 changed URL drops so WebEngine opens them itself in a new tab, and apps had to intercept drops to restore the old behaviour. — [KDE Konqueror MR 143](https://invent.kde.org/network/konqueror/-/merge_requests/143)
  - A DropArea over a WebEngineView misbehaves (onEntered fires on every move, Drop.target is null). — [QTBUG-120341](https://bugreports.qt.io/browse/QTBUG-120341)

### Inferences
- R3 in Qt: install an event filter on the view's focus proxy and read `QDropEvent::mimeData()->urls()` (local paths) without accepting the event, letting Chromium deliver the drop. This is the same "observe, don't consume" pattern as Electron's preload, but at the native layer. Behaviour is plausible but unverified.
- Size is likely in Electron's range or larger (Chromium + Qt libs). No figure was found.
- Keeping Svelte would mean running it in a second QWebEngineView. That's possible, but it then becomes "Electron built by hand" with Python/C++ glue.

### Gaps
- No 2025–2026 size/RAM figures for Qt WebEngine apps were found. The current Qt 6.x LTS version number isn't confirmed (the doc snapshot's version label looked garbled).
- `runJavaScript` and `QWebEngineProfile` behaviour were not re-fetched in this session.

## Overall: which bundled-Chromium option gives the most "identical on both OSes, least hacky" implementation?

### Takeaway
**Electron 45.x** is the clear pick for late 2026:
- It is stable and on a current Chromium (156).
- Same engine on Win/mac.
- R3 becomes a ~10-line sandboxed preload (`drop` listener + `webUtils.getPathForFile` + IPC) with no CDP replay. Verify directory paths in a spike.
- R2 can be event-driven from the same preload.
- R4 uses Node fs/shell.
- R5 is solvable via an overlay `WebContentsView` or the still-supported `<webview>` tag.
- Svelte 5 is kept.

Tauri's CEF runtime is the "keep Rust + Svelte" option, but it is a 3.0 alpha (alpha.7, 2026-11-06) with unsandboxed Windows renderers. Electrobun has the nicest R5 primitive (masks), but undocumented R3 and high project risk. Qt means a full rewrite.

### Cited Findings
- **Electron:** E45.5.0 stable 2026-11-25 with Chromium 156. — [Electron Releases](https://releases.electronjs.org/). `File.path` was removed in E32 and replaced by `webUtils.getPathForFile` (preload-callable). — [Breaking changes](https://www.electronjs.org/docs/latest/breaking-changes), [webUtils](https://www.electronjs.org/docs/latest/api/web-utils). CDP is available via `webContents.debugger`. — [Debugger](https://www.electronjs.org/docs/latest/api/debugger)
- **Tauri CEF:** alpha only, not in Tauri 2, Windows unsandboxed. — [Tauri v3 CEF docs](https://v3.tauri.app/develop/cef/), [crates.io](https://crates.io/api/v1/crates/tauri-runtime-cef)
- **Electrobun:** v2.0.7 stable 2026-11-20. Masks need CEF on Windows. Officially macOS 14+/Win 11+ only. — [Releases](https://github.com/blackboardsh/electrobun/releases), [webview tag docs](https://docs.electrobun.dev/electrobun/apis/browser/electrobun-webview-tag/), [README](https://github.com/blackboardsh/electrobun)

### Inferences
| | Electron 45 | Tauri 3 + CEF (alpha) | Electrobun 2 + CEF | Qt WebEngine |
|---|---|---|---|---|
| R1 persistent embed | ✅ `persist:` partition | ✅ CEF profile + `persist_session_cookies` | ✅ `partition` (one third-party report of a Windows-CEF profile gap) | ✅ |
| R2 eval/return | ✅ `executeJavaScript` Promise, or preload→IPC push | ⚠️ CDP `Runtime.evaluate` via devtools hooks; eval-return undocumented | ⚠️ preload→`host-message` push; eval return undocumented | ✅ `runJavaScript` callback |
| R3 folder path + native drop | ✅ preload `drop` listener + `getPathForFile` (verify for directories); CDP fallback | ⚠️ CEF `OnDragEnter` exists, but no documented Tauri hook; CDP replay portable | ❌/⚠️ undocumented; native patch needed | ⚠️ Qt drop-event filter (plausible) |
| R4 FS | ✅ Node fs/shell | ✅ existing Rust | ✅ Bun | ✅ |
| R5 modal over site | ⚠️ overlay view or `<webview>` (OOPIF, CSS-layered) | ⚠️ unknown (native child views) | ✅ masks (rectangular) | ✅ QML overlay |
| R6 identical Win/mac | ✅ | ✅ engine, ⚠️ sandbox differs (Win unsandboxed) | ✅ engine; Win 11+/mac 14+ only | ✅ |
| Maturity (Nov 2026) | Stable, huge ecosystem | Alpha | Young, single-maintainer | Stable, full rewrite |

- Recommended next step: a 1–2 day Electron spike on both OSes. Load NAVER WORKS in a `WebContentsView` with a sandboxed preload, then drop a folder from Explorer and from Finder. Confirm that `getPathForFile` returns the folder path and that NAVER WORKS' own folder upload still starts. Separately, prototype the modal-overlay approach (`<webview>` versus an overlay view).

### Gaps
- No head-to-head, same-app benchmark of Electron 45 vs Tauri-CEF vs Electrobun-CEF installer size and RAM exists. Expect all three to be in the ~100–200+ MB-per-platform range because each ships Chromium (inference).
- Whether NAVER WORKS Drive blocks or alters behaviour for Electron/CEF user agents or embedded contexts is untested.
