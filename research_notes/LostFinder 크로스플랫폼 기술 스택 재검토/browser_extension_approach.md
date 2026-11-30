# Browser-extension (MV3 + File System Access API) approach for LostFinder — feasibility on Windows & macOS (as of 2026-11-30)

Scope: whether a Chromium MV3 extension (Chrome / Edge / NAVER Whale) can replace the Tauri desktop app for the workflow: capture the dropped source folder on the NAVER WORKS Drive page -> detect `.ly_upload_fail` dialog -> find failed files recursively (case-insensitive) -> copy into `<source>_backup` preserving relative paths -> open backup folder in Explorer/Finder.

Note on evidence quality: several key behaviours (content-script `getAsFileSystemHandle`, cross-origin handle transfer, Whale internals) have NO direct public source; they are derived from the WHATWG spec and Chromium source and are flagged as inferences that must be verified with a prototype.

---

## 1. Can a content script capture the dropped folder as a `FileSystemDirectoryHandle` without breaking the page's own upload?

### Takeaway
Probably yes for Chrome/Edge: a capture-phase `drop` listener that does NOT call `preventDefault()`/`stopPropagation()` and calls `item.getAsFileSystemHandle()` synchronously for every item should coexist with the page's own handler, and Chromium auto-grants *read* access to dropped items. But no source explicitly confirms the API works from an extension's isolated world, and the resulting handle belongs to the Drive page's origin, not the extension (see §2), which shapes the whole architecture.

### Cited Findings
- `DataTransferItem.getAsFileSystemHandle()` returns a Promise resolving to a `FileSystemFileHandle` or `FileSystemDirectoryHandle` for the dragged item; it is secure-context only and not Baseline (Chromium only) — [MDN getAsFileSystemHandle](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/getAsFileSystemHandle)
- Handles can only be obtained inside `drop`/`dragstart` handlers in the same tick; there must be no `await` before the call — the recommended pattern is to call it on every item synchronously, then `await Promise.all(...)`. Feature-detect with `'getAsFileSystemHandle' in DataTransferItem.prototype`, fall back to `webkitGetAsEntry()` — [web.dev: drag and drop directories](https://web.dev/articles/files/drag-and-drop-directories); [web.dev: drag and drop files](https://web.dev/articles/files/drag-and-drop-files)
- Real-world reports: after the first `await` inside a loop over items, the drop event's DataTransfer is no longer readable and later items return `null` (third-party issue; reporter did not fully reproduce) — summarized from search results around [Chromium issue 40811542](https://issues.chromium.org/issues/40811542) and related project issues (e.g. [soundboard #20](https://github.com/JeSuisUnCaillou/soundboard/issues/20))
- `webkitGetAsEntry()` returns `null` for script-constructed `DataTransfer` objects (only real OS drops work) — [Chromium issue 40811542](https://issues.chromium.org/issues/40811542)
- Chromium had a bug where `getAsFileSystemHandle` failed for Outlook attachments (non-file-system drag sources); marked Fixed — [Chromium issue 40250348](https://issues.chromium.org/issues/40250348)
- Chromium source: "Drag&drop grants read access for all handles." Write access for drag-and-drop is NOT auto-granted (the `kDragAndDrop` case in `GetWritePermissionGrant` falls through); write needs a prompt, an existing grant, or an ancestor grant — [chrome_file_system_access_permission_context.cc (main)](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)
- Content scripts can only interact with page content when host permission for the page's origin is granted (so the manifest needs a narrow host match for the Drive domain) — [MDN Content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts)
- I found no source (doc, SO answer, or bug) specifically about calling `getAsFileSystemHandle` from a Chrome extension content script — search returned only generic API docs ([web.dev](https://web.dev/articles/files/drag-and-drop-directories), [MDN](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/getAsFileSystemHandle)).

### Inferences
- Content scripts share the page's DOM and see the same `DragEvent`/`DataTransfer` object; a listener registered at `document_start` on `window` with `{capture: true}` runs before the page's target/bubble listeners. Because the DataTransfer stays in read-only "protected" mode for the whole synchronous dispatch, both the content script (`getAsFileSystemHandle`) and the page (`webkitGetAsEntry`/`files`) should be able to read items in the same event, as long as neither awaits first. Not calling `preventDefault()` leaves the page's upload untouched. This is reasoning from the drag-and-drop model, not a verified test.
- Isolated worlds in Chromium expose the same Web IDL interfaces as the main world, so `DataTransferItem.prototype.getAsFileSystemHandle` should exist in the content script; the permission/origin used is the frame's origin (the Drive site), because the execution context is the page's window. Must be verified.
- If the Drive drop zone lives inside an iframe, the content script needs `all_frames: true` (and the iframe's origin in host permissions).
- Fallback if the handle path fails: the content script can at least read the dropped folder's *name* via `webkitGetAsEntry().name` and the `File` objects via the entry API, which is enough to identify the folder and to read source files during the same page session.

### Gaps
- No public confirmation that `getAsFileSystemHandle()` works from an MV3 content script isolated world, nor any report on interference when page and content script both read the same items. Needs a 30-minute prototype on the actual Drive page.
- Unknown how the NAVER WORKS Drive page itself reads drops (webkitGetAsEntry vs files vs getAsFileSystemHandle); not researchable without inspecting the live site.

---

## 2. Can the dropped handle be transferred to an extension page / side panel / offscreen document?

### Takeaway
Very likely NO for the handle itself: the File System spec puts an origin stamp on serialized handles and throws `DataCloneError` when deserialized in a different origin, and a handle created in a content script carries the Drive page's origin, not `chrome-extension://<id>`. Plain data and (since Chrome 148, opt-in) `File`/`Blob` objects can be sent to extension contexts, so the practical pattern is "read in the content script, write in the extension".

### Cited Findings
- WHATWG File System spec: `FileSystemHandle` is `[Serializable]`. Serialization step 1: "Set serialized.[[Origin]] to value's relevant settings object's origin." Deserialization step 1: "If serialized.[[Origin]] is not same origin with value's relevant settings object's origin," throw a `DataCloneError` — [File System Standard](https://fs.spec.whatwg.org/)
- Handles are structured-cloneable and can be stored in IndexedDB; `chrome.storage` cannot hold them ("only holds JSON"). All extension pages share the `chrome-extension://<id>` origin, so a handle stored by one extension page (e.g. welcome page) is readable by another (e.g. offscreen document) — [dev.to: File System Access API in a Chrome extension: 8 things that broke](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m)
- Chrome 148 added opt-in structured-clone extension messaging via `"message_serialization": "structured_clone"` in manifest.json (blog dated 2026-04-22). It supports types "such as `File` and `Blob`"; transferables are copied, not transferred; SharedArrayBuffer fails; extensions with mismatched formats cannot talk over `runtime.sendMessage`/`connect`; below Chrome 148 the JSON format is used. The post does not mention `FileSystemHandle` — [Chrome blog: Unlock Structured Clone for Chrome Extension Messaging](https://developer.chrome.com/blog/structured-clone-messaging)
- The service worker cannot do the file work (no window → no picker; in the author's testing permission methods on stored handles weren't usable there); file I/O was moved into an offscreen document (reason `BLOBS`, since there is no file-system reason) — [dev.to 8 things](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m)
- Older SO answer: a popup's handle dies when the popup closes; workaround was passing the handle between same-origin extension pages (e.g. via legacy `chrome.extension.getViews`) — [Stack Overflow 70294433 (archived)](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/70294433/keeping-filesystemdirectoryhandle-object-in-chrome-extension) (old; legacy API)

### Inferences
- Content script → extension page/side panel/offscreen: handle transfer should fail with `DataCloneError` (spec origin check), even with Chrome 148 structured-clone messaging. Content script → `chrome-extension://` iframe via `postMessage` would hit the same origin check. Must be tested, but design should assume it fails.
- Storing the dropped handle in the content script's IndexedDB would put it in the **Drive site's** IndexedDB (content scripts use the page origin's storage), i.e. readable by NAVER WORKS's own page scripts, and its permission grant is also attached to the Drive origin. Prefer keeping the dropped handle in memory only for the current page session (drop → upload → failure dialog normally happen in one session).
- Viable split: content script (page origin, auto read grant from the drop) walks the dropped directory, resolves the failed filenames, calls `getFile()`, and sends the `File` objects plus their relative paths to the extension's side panel/offscreen document via structured-clone messaging (Chrome ≥148); the extension context holds a persistent readwrite handle on the backup location and writes. Whether `File` objects backed by disk files are passed by reference (cheap) or copied through IPC for 20–100 MB RAW files is unknown — test throughput.
- Alternative without messaging upgrades: do everything (search + copy) inside the content script, asking for the backup folder via `showDirectoryPicker()` from a button the content script injects into the Drive page. Downside: the permission prompt and the grant name the Drive site, not "LostFinder", and grants live on the Drive origin.

### Gaps
- No source tests `FileSystemHandle` over Chrome 148 structured-clone extension messaging or the cost of sending large disk-backed `File` objects.
- Whether Edge and Whale ship the Chrome 148 messaging opt-in (depends on their Chromium base) is unverified.

---

## 3. File System Access from extension contexts and the permission model (late 2026)

### Takeaway
`showDirectoryPicker()` works from extension pages that have a window (side panel, full extension tab, options page); popups are fragile because they close on focus loss. Handles persist in the extension's IndexedDB, and Chrome 122+ "Allow on every visit" persistent permissions also appear to apply to `chrome-extension://` pages, but `requestPermission()` still needs a user gesture after a restart unless the user chose "Allow on every visit". A read-only handle (e.g. from drop) can be upgraded to readwrite only via a prompt.

### Cited Findings
- Persistent permissions shipped in Chrome 122 (testable in Chrome 120 behind `file-system-access-persistent-permission` and `one-time-permission` flags). A three-way prompt ("Allow this time" / "Allow on every visit" / "Don't allow") appears when (a) handles stored in IndexedDB from a previous visit are re-requested via `requestPermission()`, or (b) access was auto-revoked after the tab was backgrounded. "Allow on every visit" gives "indefinite access unless access is revoked", and newly opened files/folders become persistent too. Installed (PWA) apps skip the prompt and get persistence by default. If the user dismisses/denies the prompt more than three times it stops appearing. Revocation: per-item in site settings, or "Remove access" in the address-bar icon. The post does not mention extensions — [Chrome blog: Persistent permissions for the File System Access API](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api); [fugu-dev: New in Chrome 122](https://groups.google.com/a/chromium.org/g/fugu-dev/c/vBcNxJScCVQ/m/j0LpkTqsAQAJ)
- Extension developer report: "For years, permission to a picked folder lasted only until the browser closed." With Chrome 122 persistent permissions, if the user picks "Allow this time", `queryPermission()` returns `'prompt'` after a restart; `requestPermission()` "needs a user gesture. A background sync at 3 a.m. can't ask", so the extension shows a badge and an "Allow access" button in popup/settings — [dev.to 8 things](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m) (post dated "Nov 17", year not shown)
- Chromium source: persistence gated by `features::kFileSystemAccessPersistentPermissions`; grants have states `kExtended`, `kShadow`, `kDormant`, `kLoaded`; dormant grants restored through a restore prompt ("allowed every time"/"allowed once"); one-time permissions tracked via `OneTimePermissionsTrackerFactory`; tab backgrounding revokes — [chrome_file_system_access_permission_context.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)
- Chromium source, extension-specific branch in `RequestPermission`: `bool is_extension = rfh->GetLastCommittedOrigin().scheme() == "chrome-extension";` with comment "Extension contexts (popup, side panel) may not have a permission request manager"; in that case the grant is auto-approved as `kUserGranted` (because the user already picked the item in a picker) — [same file](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc) (excerpt seen via fetch; the full surrounding logic was truncated)
- Drag & drop grants read only; write is auto-granted only for save dialogs ("Only automatically grant write access for save dialogs") — [same file](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)
- Popups: a popup that opens a picker and loses focus is destroyed, taking the handle with it; a Chromium-extensions thread reports popups closing when a file picker opens in fullscreen mode, with little action from Google — [chromium-extensions thread](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/l4YezRehC3M); [SO 70294433 archive](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/70294433/keeping-filesystemdirectoryhandle-object-in-chrome-extension)
- Side panel API: Chrome 114+, MV3 only, manifest key `side_panel`, permission `sidePanel` — [Extension.js side panel guide](https://extension.js.org/docs/implementation-guide/side-panel); [chrome.sidePanel reference](https://developer.chrome.com/docs/extensions/reference/sidePanel)
- Picker restrictions: Documents, Desktop and Downloads themselves can't be picked (only subfolders); cancel and refusal both surface as `AbortError` — [dev.to 8 things](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m). Chromium blocklist: home, Desktop, Documents, Downloads = `kDontBlockChildren` ("Don't allow users to share their entire home directory, entire desktop"); Windows: Program Files, Windows, Roaming/Local/Common AppData = `kBlockAllChildren`; macOS: `/System/Volumes`, `/Applications`, `~/Applications`, `~/Library` blocked (but `~/Library/CloudStorage`, `Containers`, `Mobile Documents` allowed); any path that is an *ancestor* of a blocked path is blocked (so `C:\` and the home folder cannot be picked) — [chrome_file_system_access_permission_context.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)
- Chrome rejects some names macOS/Windows accept (ZWJ emoji, `~`, split surrogates, Windows device names like `CON`, CJK names > 255 bytes) — [dev.to 8 things](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m)

### Inferences
- Recommended extension UX: side panel (not popup) hosts "Choose backup root" → `showDirectoryPicker({mode: 'readwrite'})`; handle saved in extension IndexedDB; on each browser restart the user may need one click ("Allow access") unless they chose "Allow on every visit".
- Readwrite upgrade of a drop handle: `handle.requestPermission({mode: 'readwrite'})` on a dropped directory will show a write prompt (no auto-grant for drag-and-drop) — and since that handle lives in the Drive origin, the prompt would attribute the request to the Drive site. Better to never write into the dropped tree and keep writes on an extension-owned handle.
- Users whose source folders are directly on Desktop/Documents/Downloads are fine for drop (subfolders), but the "backup root" cannot be Desktop/Documents/Downloads themselves or a drive root on the system drive; a subfolder must be chosen.

### Gaps
- No official Chrome doc states how the "Allow on every visit" three-way prompt behaves specifically for `chrome-extension://` origins (only a developer blog implies it works); the meaning of the `is_extension` auto-approve branch is unclear from the truncated source.
- macOS TCC prompts (Chrome asking OS permission for Desktop/Documents/removable volumes) are likely but not sourced; they would equally affect the Tauri app.

---

## 4. Hard limits: parent folder, sibling `<source>_backup`, open in Explorer/Finder, absolute paths

### Takeaway
Confirmed: the API has no parent navigation and never exposes absolute paths, so automatically creating `<source>_backup` next to the dropped folder is impossible unless the user has granted a handle on the parent (or an ancestor). There is no FSA API to reveal a folder in Explorer/Finder; the only browser-native "reveal" is `chrome.downloads.show()`, which works only for files saved through the downloads API into the Downloads directory.

### Cited Findings
- No `getParent` method exists; an entry's parent is internal only. `resolve(possibleDescendant)` returns the relative path array from an ancestor handle to a descendant, `« »` if same, or `null` if unrelated — [File System Standard](https://fs.spec.whatwg.org/)
- "The contents of a file system locator, including its path, are not expected to be shared in their entirety with the website process." "The actual physical location of the corresponding file system entry is implementation-defined." — [File System Standard](https://fs.spec.whatwg.org/)
- `chrome.downloads.show(id)`: "Show the downloaded file in its folder in a file manager." `showDefaultFolder()`: "Show the default Downloads folder in a file manager." `download({filename})` takes "A file path relative to the Downloads directory ... possibly containing subdirectories"; "Absolute paths, empty paths, and paths containing back-references '..' will cause an error." `conflictAction`: `uniquify`/`overwrite`/`prompt` — [chrome.downloads API reference](https://developer.chrome.com/docs/extensions/reference/api/downloads)

### Inferences
- Workarounds for the sibling-folder default:
  1. One-time "work root" grant: user picks a common parent (e.g. `D:\Photos\Jobs`) once, readwrite + "Allow on every visit". If the dropped/source handle and the root are in the same origin, `root.resolve(sourceHandle)` proves the source is inside the root and yields its relative path, so the extension can create `<source>_backup` at the right level. If they are in different origins (content script vs extension), fall back to matching the dropped folder name (e.g. create `<root>/<droppedName>_backup`).
  2. User picks the backup folder per job (one extra dialog per job).
  3. Use `chrome.downloads` to write into `Downloads/LostFinder/<source>_backup/<relative path>` and then `downloads.show()` to reveal it in Explorer/Finder — the only way to get "open the folder" without native code. Costs: location fixed under Downloads; each file goes through the download pipeline/Safe Browsing and appears in the download shelf/history; the user's "Ask where to save each file" setting may interfere; blob URLs must be minted in an offscreen document or extension page (no `URL.createObjectURL` in the service worker). Unverified for thousands of large files.
  4. Native messaging helper (tiny native host registered with the browser) for reveal-in-Explorer/Finder and absolute paths — but that reintroduces an installer per OS, which the extension approach was meant to avoid.
- Absolute paths will never be visible, so the UI can only show names / relative paths (e.g. "Photos_2026/Day1/IMG_0001.CR3"), not `D:\...`.

### Gaps
- No source checked for `chrome.downloads` performance or UX with thousands of 20–100 MB blob downloads.

---

## 5. Performance of copying many large files via `createWritable`/`pipeTo`

### Takeaway
Functionally fine, but Chromium writes every file into a `.crswap` temp file and runs a Safe Browsing/download-protection check at `close()` before the atomic rename; per-file overhead is tens of ms for unfamiliar extensions (RAW formats likely fall in this class) and can block files on DANGEROUS/UNCOMMON/TOO_LARGE verdicts. No authoritative throughput benchmark for 20–100 MB files exists.

### Cited Findings
- MDN: `createWritable()` can throw when implementation-defined malware scans and safe-browsing checks fail — [MDN createWritable](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)
- Chromium routes writes through `CheckFileSystemAccessWrite`; "Only allow downloads that are marked as SAFE or UNKNOWN by SafeBrowsing"; blocked verdicts include `DANGEROUS`, `UNCOMMON`, `BLOCKED_TOO_LARGE`, `BLOCKED_SCAN_FAILED`; if download protection is disabled the result is `UNKNOWN` (allowed) — [chrome_file_system_access_permission_context.cc](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)
- Chromium bug "The file system access API is slow writing lots of files": the API writes to a swap file (`.crswap`), then runs Safe Browsing checks before moving to the target (reporter's suspicion; DevTools/promise overhead also discussed) — [Chromium issue 40899722](https://issues.chromium.org/issues/40899722) (content seen only via search snippet; page requires sign-in)
- Measured (drawbar issue #228, opened 2026-10-06, Chrome 154, macOS 14): all time is in the writable's `close()`; unknown extension `.ne5p` ~45 ms/file, `.bin` ~75 ms, `.txt` ~1.6 ms; OPFS ~0.45 ms; Brave 1.96 median 0.1–0.15 s, p95 ~1.15 s for unknown extension. Cause inferred (not traced) as per-extension Safe Browsing checks — [drawbar #228](https://github.com/jmoo/drawbar/issues/228)
- Each writable session is implemented by copying the whole file to a `.crswap` and moving it back on `close()` (relevant when `keepExistingData: true`); advice: hold one writable per file rather than reopening — [slicc-kernel #136](https://github.com/ai-ecoverse/slicc-kernel/issues/136)
- Telegram-Export-Studio report (secondary): Safe Browsing blocks writes of some media files at close; verdict depends on the target extension — [Telegram-Export-Studio #7](https://github.com/Marcos-SA-git/Telegram-Export-Studio/issues/7)

### Inferences
- For new files (`createWritable()` without `keepExistingData`), the swap file starts empty and is renamed on the same volume, so the data is written once; throughput should be bounded mainly by disk + Mojo IPC chunking. Per-file fixed overhead (~45–75 ms) × e.g. 300 failed files ≈ 15–25 s — tolerable relative to copying several GB.
- Use `file.stream().pipeTo(writable)` (streams, no full-file buffering in JS memory); copy sequentially or with low concurrency (2–3) to avoid IPC contention.
- Risks specific to photographers: RAW extensions (`.CR3`, `.NEF`, `.ARW`, ...) are "unfamiliar" to Safe Browsing → per-file checks; an UNCOMMON/BLOCKED verdict or enterprise deep-scan policies (`BLOCKED_TOO_LARGE`) could block copies on managed machines. A browser crash mid-copy leaves `*.crswap` files in the backup folder.
- The desktop app's native `copy` (CopyFileEx / `clonefile` on APFS) will be faster and has no per-file scan overhead.

### Gaps
- No published MB/s benchmark for 20–100 MB files via `createWritable` + `pipeTo` in 2025–2026 Chrome; needs local measurement.
- Whether Chromium applies Mark-of-the-Web / `com.apple.quarantine` to files written via FSA was not confirmed.

---

## 6. Browser support (Chrome, Edge, Whale; Safari/Firefox)

### Takeaway
Chrome and Edge (Windows + macOS) fully support the API and MV3 side panels. Safari and Firefox do not support `showDirectoryPicker`/`getAsFileSystemHandle` through late 2026. Whale is Chromium-based and installs Chrome Web Store extensions, but I found no current source confirming its File System Access support, Chromium base version, or `chrome.sidePanel` support — it must be tested (Brave shows that a Chromium fork can ship with the API disabled).

### Cited Findings
- caniuse (data current to ~Nov 2026): File System Access supported in Chrome 105–161 (partial 86–104), Edge 105–158, Opera 91–140; **Safari 3.1–27.3 + TP: not supported; Firefox 2–164: not supported**; Samsung Internet and all mobile browsers not supported; Mozilla's standards position marks the API "harmful" — [caniuse: native-filesystem-api](https://caniuse.com/native-filesystem-api)
- `getAsFileSystemHandle` is not Baseline (Chromium-only) — [MDN](https://developer.mozilla.org/en-US/docs/Web/API/DataTransferItem/getAsFileSystemHandle)
- "Brave ships with the API turned off," so `showDirectoryPicker` is `undefined` there — [dev.to 8 things](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m)
- Edge: `sidePanel` is listed as a supported MV3 API on Windows, Linux and Mac; needs `sidePanel` permission and `side_panel.default_path`; `sidePanel.open()` requires a user gesture — [Microsoft Learn: Extensions in the Microsoft Edge sidebar](https://learn.microsoft.com/microsoft-edge/extensions/developer-guide/sidebar); [Edge API support](https://learn.microsoft.com/microsoft-edge/extensions/developer-guide/api-support)
- Whale: Chromium-based and can install Chrome Web Store extensions (menu → 확장앱 → 호환 스토어 → Chrome Web Store → "Chrome에 추가"), though some extensions may not install or work — [blog.iroot.kr](https://blog.iroot.kr/84); [youngtech.kr](https://youngtech.kr/%EC%9B%A8%EC%9D%BC-%EB%B8%8C%EB%9D%BC%EC%9A%B0%EC%A0%80-%ED%81%AC%EB%A1%AC-%ED%99%95%EC%9E%A5-%ED%94%84%EB%A1%9C%EA%B7%B8%EB%9E%A8-%EC%84%A4%EC%B9%98%ED%95%98%EA%B8%B0/) (personal blogs, possibly >1 year old)
- Whale sidebar extensions use a Whale-specific manifest key `sidebar_action` (`default_icon`, `default_page`, optional `default_title`, `use_navigation_bar`) and `whale.sidebarAction.setPage()`; without the navigation bar the sidebar page can be navigated away by drag events — [naver/whale-browser-developers wiki: whale.sidebarAction](https://github.com/naver/whale-browser-developers/wiki/whale.sidebarAction) (old wiki)
- A 2023 W3C WebExtensions issue notes Firefox, Opera and Naver Whale don't require extra permission for sidebar access, unlike Chrome's `sidePanel` — [w3c/webextensions #387](https://github.com/w3c/webextensions/issues/387)
- developers.whale.naver.com could not be fetched by my tools; no Whale MV3/Chromium-version info was found in search.

### Inferences
- Plan to support Chrome and Edge as first-class; treat Whale as "best effort": use a full extension tab or popup-launched tab as a fallback UI if `chrome.sidePanel` is missing, and optionally add a `sidebar_action` page for Whale.
- Firefox/Safari users are excluded entirely (no `getAsFileSystemHandle`, no directory picker), so the extension cannot replace the desktop app for Safari-centric macOS users.

### Gaps
- Whale's current Chromium base version, `chrome.sidePanel` support, FSA enablement, and Chrome 148 structured-clone messaging support are unverified (official docs unreachable; only old wiki/blogs).

---

## 7. Distribution options and review

### Takeaway
On Windows/macOS, consumer installs effectively require a store: Chrome Web Store (Private/Unlisted/Public), Edge Add-ons (Hidden/Public), and Whale can install from the Chrome Web Store (plus its own Whale Store). Off-store self-hosting only works via enterprise policy on managed machines. A single narrow host permission for the Drive domain is the low-friction case for review.

### Cited Findings
- CWS visibility: **Private** (trusted testers by email or Google Groups, per item), **Unlisted** (no listing; anyone with the URL can install), **Public**; beta builds can be published alongside and still go through review — [CWS: Prepare to publish: set up distribution](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)
- CWS review: reviews may take longer for extensions with broad host permissions or sensitive execution permissions; patterns like `*://*/*`, `https://*/*`, `<all_urls>` grant extensive access — [CWS review process](https://developer.chrome.com/docs/webstore/review-process)
- 2026 review climate: Chromium-extensions PSA (2026-04-23) about increased review times due to a submission surge — [PSA thread](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/VJ6DcpEn51Y); Chrome blog (2026-08-20) announces optimized reviews, pre-submission installation tests, and new per-publisher limits (default two extension slots, at least equal to already-published count; increases requestable) — [CWS updates 2026](https://developer.chrome.com/blog/cws-review-updates-2026)
- Linux is the only platform where Chrome users can install extensions hosted outside the CWS; on Windows/macOS force-install via policy (`ExtensionSettings`/`ExtensionInstallForcelist` with `update_url`) is the route, and forum reports say self-hosted force-installs work only on domain-joined/managed machines — [Self-host for Linux](https://developer.chrome.com/docs/extensions/how-to/distribute/host-on-linux); [Configure ExtensionSettings policy](https://support.google.com/chrome/a/answer/9867568); [chromium-extensions: external_update_url](https://groups.google.com/a/chromium.org/g/chromium-extensions/c/eB62-xZK6JA)
- Edge Partner Center accepts new MV3 submissions with visibility "Hidden" or "Public" — [Edge extensions released features](https://learn.microsoft.com/en-ie/microsoft-edge/extensions-chromium/whats-new/released-features)

### Inferences
- Simplest path for a small user base: one CWS **Unlisted** item (installable from Chrome, Edge with "allow extensions from other stores", and Whale's compatible-store flow) + optional Edge Add-ons Hidden listing. Host permission limited to the NAVER WORKS Drive domain(s); permissions roughly `sidePanel`, `storage`, `offscreen`, optionally `downloads`. Expect days (not hours) for first review; updates also reviewed — slower iteration than shipping a desktop build.
- Developer "loading unpacked" in Developer Mode is possible for a handful of users but shows warnings and does not auto-update (general Chrome behaviour; not sourced here).

### Gaps
- Whale Store submission/review policy and whether Whale users can install CWS **Unlisted** items via link not confirmed.
- No source on CWS review specifics for a single third-party-domain host permission (only general guidance that broad patterns slow review).

---

## 8. Overall pros/cons vs the Tauri desktop app

### Takeaway
An extension removes the webview/drop-hack problem and is naturally cross-platform for Chrome/Edge on Windows and macOS, and every core step (drop capture, dialog detection, recursive search, copy) is implementable. But it gives up three features of the current UX — automatic sibling `<source>_backup`, "open in Explorer/Finder", and absolute paths — and adds permission prompts, per-file Safe Browsing overhead, store review, and dependence on Chromium-only APIs. It is feasible if the product accepts a "pick a backup/work root once" model; it is not a drop-in replacement.

### Cited Findings
- Read access to dropped folders is auto-granted; write requires prompts/grants — [Chromium permission context](https://chromium.googlesource.com/chromium/src/+/refs/heads/main/chrome/browser/file_system_access/chrome_file_system_access_permission_context.cc)
- No parent access or absolute paths — [File System Standard](https://fs.spec.whatwg.org/)
- Only `chrome.downloads.show()` can reveal a folder, and only inside Downloads — [chrome.downloads](https://developer.chrome.com/docs/extensions/reference/api/downloads)
- Persistent permissions need user opt-in ("Allow on every visit"), otherwise re-prompt with a user gesture after restart — [Chrome blog](https://developer.chrome.com/blog/persistent-permissions-for-the-file-system-access-api); [dev.to 8 things](https://dev.to/ashimanski/file-system-access-api-in-a-chrome-extension-8-things-that-broke-326m)
- Per-file `close()` overhead tens of ms; Safe Browsing can block — [drawbar #228](https://github.com/jmoo/drawbar/issues/228); [MDN createWritable](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createWritable)
- Chromium-only API (no Safari/Firefox) — [caniuse](https://caniuse.com/native-filesystem-api)

### Inferences
Pros (extension):
- User stays in their normal browser with real login/session, no embedded webview, no Windows drop hack; same code on Windows and macOS for Chrome/Edge.
- Drop capture is a natural fit (content script sees the real DOM `drop` event); `.ly_upload_fail` detection is a simple MutationObserver in the content script.
- No code signing/notarization, no installer, auto-updates through stores; small footprint.
- Recursive, case-insensitive filename search is easy with `FileSystemDirectoryHandle.values()` (read access auto-granted for the dropped folder).

Cons (extension):
- Cannot create `<source>_backup` next to the source automatically; needs a user-picked backup/work root (one-time if "Allow on every visit" is chosen, otherwise a click per browser session).
- Cannot open the backup folder in Explorer/Finder (except the Downloads-only `downloads.show()` workaround or a native-messaging helper, which reintroduces installation).
- Cannot show or log absolute paths.
- Handle from the drop lives in the Drive site's origin → cannot be handed to the extension's side panel; architecture must either do I/O in the content script (prompts attributed to the Drive site) or ship `File` objects to the extension via Chrome ≥148 structured-clone messaging (untested for large files; Edge/Whale version-dependent).
- Slower copies with per-file Safe Browsing checks; possible blocks on managed/enterprise machines; `.crswap` leftovers on crash.
- Excludes Safari/Firefox; Whale support unverified; Brave-style forks may disable the API.
- Store review latency and policy risk; third-party DOM selectors (`.ly_upload_fail`) can break on Drive UI updates (same risk as the desktop app).

Suggested decision framing: prototype first (1) capture-phase `getAsFileSystemHandle` in a content script on the real Drive page, (2) sending disk-backed `File` objects to an offscreen document/side panel via structured-clone messaging and measuring MB/s for 50–100 MB RAW files, (3) Whale behaviour. If (1) or (2) fails, the extension can still work with an explicit "pick source folder" step in the side panel, which loses the auto-detect-from-drop benefit that motivated the switch.

### Gaps
- No real-world reference implementation of this exact pattern (content-script drop capture + extension-side writes) was found.
- No comparative benchmark between FSA-based copying and native copying for multi-GB photo sets.
