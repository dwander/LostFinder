# NAVER WORKS official routes (Drive API 2.0, official desktop clients, web upload limits) as alternatives to web-UI scraping

Research date: 2026-11-30. All sources are official NAVER WORKS pages (developers.worksmobile.com, help.worksmobile.com) fetched on this date. None of the help/developer pages shows a "last updated" date. The only date hints are: the Windows Drive Explorer page has an image path dated 2025/03, and the macOS permission guide says it was written for macOS 15 (Sequoia). Treat version/OS numbers as current as of the fetch, but they may change.

## Q1. Drive API 2.0: what file operations exist, and how does upload work?

### Takeaway
NAVER WORKS API 2.0 has a full Drive API for My Drive (내 드라이브), shared drives (공용 드라이브), org/group folders, channel (message-room) folders, and folders shared with me. It covers list, create folder, upload, download, copy, move, rename, delete, lock, versions, trash and permissions. Upload has two steps: (1) POST metadata (fileName, fileSize, overwrite/suffixOnDuplicate/resume) to get an `uploadUrl`, then (2) POST the bytes as multipart/form-data to that URL. Interrupted uploads can be resumed with `resume: true`, which returns an `offset`, plus a `Content-Range` header. The schema caps `fileSize` at 10737418240 bytes (10 GiB), far above the 20–100 MB photo files in scope.

### Cited Findings
- **Operations (My Drive).** Root: `POST /users/{userId}/drive/files` (upload URL), `GET /users/{userId}/drive/files` (list), `POST /users/{userId}/drive/files/createfolder`. Sub-folders: `GET .../drive/files/{fileId}/children`, `GET`/`DELETE .../files/{fileId}`, `POST .../files/{fileId}/createfolder`, `/copy`, `/rename`, `/move`, `/protect`, `/lock`, `POST .../files/{fileId}` (upload URL into that folder) and `GET .../files/{fileId}/download`. Also search (`GET /users/{userId}/drive/search`), recent, favorites, revisions, links, trash. Root and sub-folder operations use different endpoints. — [Drive API overview (KR)](https://developers.worksmobile.com/kr/docs/drive)
- **Operations (shared drives, 공용 드라이브).** The same set exists under `/sharedrives/{sharedriveId}/files/...`, including `POST /sharedrives/{sharedriveId}/files/{fileId}` (upload URL), `.../createfolder` and `.../children`. There is also shared-drive management (`POST/GET /sharedrives`) and permission management. Org/group folders (`/groups/{groupId}/folder/...`) need the NAVER WORKS Collabo subscription. Channel folders (`/channel-folders/...`) cannot be created or deleted via the API. Folders shared with me live under `/users/{userId}/drive/sharedfolders/{sharedFolderId}/files/...`. — [Drive API overview (KR)](https://developers.worksmobile.com/kr/docs/drive)
- **The overview notes that "available APIs may vary by usage plan" (이용 플랜).** — [Drive API overview (KR)](https://developers.worksmobile.com/kr/docs/drive)
- **Upload step 1 (issue the upload URL).** `POST https://www.worksapis.com/v1.0/users/{userId}/drive/files/{fileId}` with JSON body:
  - `fileName`: required, 1–200 chars
  - `fileSize`: required, int64, schema `maximum: 10737418240`
  - `modifiedTime`: optional
  - `overwrite`: default false, "파일 덮어쓰기 여부"
  - `suffixOnDuplicate`: default false, auto-numbers the name if a file or folder with the same name exists
  - `resume`: default false, "이어올리기 여부"; re-send the same request with `true` to resume a failed upload

  The response is `uploadUrl` plus `offset` (0 if there is no partial upload). The scope is `file`, and `userId` may be `me`. — [Drive file upload-URL API (KR)](https://developers.worksmobile.com/kr/docs/drive-file-create)
- **Upload step 2 (send the bytes).** POST to `uploadUrl` with `Authorization: Bearer` and `multipart/form-data`. The file part is named `Filedata` in the examples, but the cURL example uses `FileData` (the doc is inconsistent). For a resumed upload, send `Content-Range` (example `100-999/1000`). Success is HTTP 201 with a File resource (`fileId`, `fileName`, `fileSize`, `parentFileId`, `statuses`, ...). The same two-step pattern is shared by bot attachments, profile photos, shared drives and channel folders. — [File upload/download guide (KR)](https://developers.worksmobile.com/kr/docs/file-upload)
- **Undocumented details.** The upload docs do not state the uploadUrl expiry, chunk size, error codes, or whether the upload POST itself counts against rate limits. — [Drive file upload-URL API (KR)](https://developers.worksmobile.com/kr/docs/drive-file-create); [File upload guide (KR)](https://developers.worksmobile.com/kr/docs/file-upload)
- **Rate limits (per API, per minute):**
  - NAVER WORKS Core Free plan: 60 req/min
  - NAVER WORKS Core and WORKS Drive, Lite / Standard / Standard Plus: 240 req/min
  - Concurrency is up to 5 simultaneous requests. Going over returns HTTP 429 "Concurrent access fail"; exceeding the rate returns HTTP 429 "API rate limit exceeded".
  - Response headers are `rateLimit-limit`, `rateLimit-remaining` and `rateLimit-reset`. The used-count header is spelled `rateLimit-ssed` in the source, apparently a typo.
  - The page does not say whether limits are per app, per user or per tenant.

  — [Rate limits (KR)](https://developers.worksmobile.com/kr/docs/rate-limits)
- **Official 429 guidance.** Reduce request volume, handle HTTP 429 and retry the failed request, and use caching. — [Rate limits (EN)](https://developers.worksmobile.com/en/docs/rate-limits)

### Inferences
- Each file needs at least one rate-limited call (issue URL), plus the upload POST. At 240/min, the upload-URL API alone allows at most about 240 files/min. For 1,000 photos of 20–100 MB, network bandwidth will be the bottleneck, not the rate limit. The 5-concurrent-request cap means a parallel uploader should use 5 or fewer workers and back off on 429.
- `resume` plus `offset` give a documented way to recover an interrupted large-file upload without starting over. `suffixOnDuplicate`/`overwrite` make re-upload behavior explicit, unlike the web UI's prompt. Together these are the building blocks for "automatic retry + failure report".
- Uploading a local folder tree requires the client to walk the tree, call `createfolder` for each sub-folder (keeping the returned fileIds), then upload files into those folder IDs. The API has no "upload folder" call.

### Gaps
- Upload URL lifetime, max multipart size per request, and whether chunking (multiple `Content-Range` segments) is supported beyond resume-after-failure. The docs show only one resume example.
- Whether the 10 GiB API cap or the plan-based web caps (10/50/200 GB, see Q5) is authoritative for API uploads. These conflict for Standard and Standard Plus, but this is irrelevant at 20–100 MB per file.
- No official error-code table for the upload POST was found.
- No Korean third-party blog or code sample showing a working Drive API upload was found in searches (results were dominated by Google Drive docs).

## Q2. Authentication, Developer Console, permissions and plan restrictions

### Takeaway
Drive APIs accept only user-account OAuth 2.0 tokens; Service Account (JWT) tokens are explicitly rejected. Scopes are `file` (read/write) or `file.read`. A client app (Client ID/Secret, Redirect URL) must first be created in the NAVER WORKS Developer Console. Official pages strongly suggest the Developer Console ("Developers" menu) is limited to administrators (Super/Sub Admin by default, or a custom admin role on paid plans). So an ordinary member probably cannot set this up alone: an admin creates the app once, then each member signs in via OAuth. Drive features themselves need a Standard / Standard Plus / WORKS Drive subscription.

### Cited Findings
- **Auth type and scopes.** Drive APIs require an Access Token from member (user) account authentication. Service account tokens cannot call them. `file` or `file.read` covers all Drive APIs; `group.folder` / `group.folder.read` covers only org/group folder APIs. — [Drive API overview (KR)](https://developers.worksmobile.com/kr/docs/drive)
- **Two auth methods.** User Account (OAuth 2.0 Authorization Code / OIDC, aimed at mobile and web integrations) and Service Account (JWT, aimed at bots and batch jobs). Apps are managed in the Developer Console, the app type cannot be changed after creation, there is one Service Account per client app, and members who can modify or delete the app can be designated. Token scope is limited by the issuing member's own permissions ("Access Token을 발급받은 구성원이 소유한 권한에 따라 권한 범위(scope)를 지정한다"). — [Auth overview (KR)](https://developers.worksmobile.com/kr/docs/auth)
- **OAuth endpoints and lifetimes.** Endpoints are `https://auth.worksmobile.com/oauth2/v2.0/authorize` and `/token`. Required parameters: `client_id`, `redirect_uri`, `scope`, `response_type`, `state`; the token request needs `client_secret`. `redirect_uri` must match the URL registered for the client app. Lifetimes:
  - Authorization Code: 10 min
  - Access Token: 1 hour or 24 hours, set in Developer Console "Token 설정"; the page also says 1 day elsewhere, which is an internal inconsistency
  - Refresh Token: 90 days

  The page does not say who may create apps or whether admin consent is required. — [OAuth (KR)](https://developers.worksmobile.com/kr/docs/auth-oauth)
- **Admin console access.** The administrator-authority table has a "Developers" menu row marked for two of the three default roles, apparently Super Admin and Sub Admin, not Operations Admin (column labels were not extractable, so this is inferred from layout). Custom admin authorities with chosen menus can be created, but "This feature is only available for the paid plan", and "You must be designated as an administrator to access Admin." — [Manage administrator authority (EN help)](https://help.worksmobile.com/en/admin-guides/security/administrator-authorities/manage-administrator-authorities)
- **App approval.** Admins add apps for members, and members can request apps that admins approve or reject (Admin > Apps > 앱 신청 내역). This concerns marketplace/added apps; it is not explicitly about Developer Console OAuth apps. — [App requests (KO admin guide)](https://help.worksmobile.com/ko/admin-guides/apps/app-requests/); [App requests (EN)](https://help.worksmobile.com/en/admin-guides/apps/app-requests/)
- **Plans.** Drive upload and Drive Explorer are "네이버웍스 코어 상품의 Standard, Standard Plus 플랜 또는 웍스 드라이브 상품 신청 후 사용 가능". The API rate limit is 60/min on the Core Free plan versus 240/min on Lite/Standard/Standard Plus. — [사진 및 파일 올리기](https://help.worksmobile.com/ko/use-guides/drive/upload-download/upload-photo-or-file/); [Rate limits (KR)](https://developers.worksmobile.com/kr/docs/rate-limits)

### Inferences
- For a desktop uploader: an admin creates one OAuth client app (scope `file`, a registered redirect URL) in the Developer Console, and ships or configures its Client ID/Secret. Each photographer then signs in once through the browser (Authorization Code flow) and the app keeps a 90-day refresh token. A desktop app would need a redirect URL it can catch: a loopback/localhost listener or a custom URI scheme. Whether NAVER WORKS accepts `http://localhost` redirect URLs is not documented (see Gaps).
- The Client Secret must be embedded in a distributed desktop binary because the token endpoint requires it. That is a security trade-off the admin should accept knowingly. No PKCE / public-client option was found in the docs.
- Because Service Accounts cannot use Drive APIs, "headless, admin-only" automation that uploads into users' drives is not possible. Every upload is done as a signed-in member.
- If the organization runs on the Free plan, Drive upload features may be unavailable (see plan note above), not just rate-limited. This needs confirmation from the tenant admin.

### Gaps
- No official developers.worksmobile.com page found that states in so many words who can open the Developer Console or create client apps. The admin-only conclusion rests on the "Developers" row in the admin-authority table and is not confirmed.
- Whether loopback (`http://127.0.0.1:port`) redirect URLs are allowed, and whether PKCE is supported, was not found.
- Whether the tenant admin must separately enable or approve a Developer Console OAuth app before members can consent (an admin-consent step) was not documented on the pages fetched.
- How Drive API availability differs exactly by plan ("may vary by usage plan") is not itemized.

## Q3. Can the API tell what already exists in a target folder (to compute "missing" files)?

### Takeaway
Yes. The children-list API returns, per item: `fileName`, `fileSize`, `filePath`, `fileType` (including FOLDER), timestamps, and `statuses` (LOCKED / MALWARE / PROTECTED / IN_PROGRESS). It pages with `count` (max 200) and `cursor`/`nextCursor`. A recursive walk of the target folder compared against the local tree by relative path plus byte size could replace scraping the "올리기 실패" dialog. Content hashes are not returned, so verification is limited to name, path, size and status.

### Cited Findings
- **Listing.** `GET https://www.worksapis.com/v1.0/users/{userId}/drive/files/{fileId}/children` (scopes `file` or `file.read`). Query parameters: `orderBy` (e.g. fileName, fileSize, filePath, modifiedTime asc/desc), `count` (default 20, min 1, max 200) and `cursor`. The response is `files[]` plus `responseMetaData.nextCursor`. — [Drive file list (KR)](https://developers.worksmobile.com/kr/docs/drive-file-list)
- **File fields.** `fileId`, `parentFileId`, `fileName`, `fileSize` (int64), `filePath`, `fileType` (AUDIO, DOC, ETC, EXE, FOLDER, IMAGE, VIDEO, ZIP), `createdTime`, `modifiedTime`, `accessedTime`, `statuses` (LOCKED, MALWARE, PROTECTED, IN_PROGRESS), `hasPermission`, `shared`. The page documents no hash, checksum or MIME field. — [Drive file list (KR)](https://developers.worksmobile.com/kr/docs/drive-file-list)
- **Shared drives.** An equivalent listing exists at `GET /sharedrives/{sharedriveId}/files/{fileId}/children` with scope `file`/`file.read`. — [Shared drive file list (KR)](https://developers.worksmobile.com/kr/docs/sharedrive-file-list)
- **Search.** A drive-wide search endpoint exists (`GET /users/{userId}/drive/search`), but its parameters were not examined. — [Drive API overview (KR)](https://developers.worksmobile.com/kr/docs/drive)
- **Upload return values.** The upload POST returns a File resource on success (HTTP 201), so a per-file success or failure record can be kept directly by the uploader. — [File upload guide (KR)](https://developers.worksmobile.com/kr/docs/file-upload)

### Inferences
- **Reconciliation design (API-based "LostFinder").** List the drive folder recursively (one call per 200 items per folder), then build `relativePath -> fileSize`. Report a local file as missing or failed if:
  - its path is absent,
  - its size differs, or
  - its status is `IN_PROGRESS` or `MALWARE`.

  Optionally re-upload with `overwrite: true` or `resume: true`. This works even for uploads done through the web UI, so the API could be used purely as a verifier: keep web drag & drop, drop the DOM scraping.
- Cost: about 1,000 files in about 20 sub-folders means about 25–40 list calls, well under 60–240/min.
- Name normalization matters when comparing. Korean names may differ in Unicode NFC/NFD between macOS and Windows, and the server may alter forbidden characters. This is unverified; test empirically.

### Gaps
- How the last page is signaled (`nextCursor` null vs empty) is not stated.
- Whether `fileSize` for an `IN_PROGRESS` or partially uploaded file reflects the declared size or the bytes received is not documented.
- Whether failed web uploads leave partial or placeholder entries visible to the API is unknown; this needs a live test.

## Q4. Official desktop clients (Windows / macOS) in 2026

### Takeaway
NAVER WORKS offers an official "드라이브 탐색기" (Drive Explorer) for Windows and macOS. On Windows it mounts a virtual drive (default `NAVER WORKS Drive (W:)`); on macOS it uses Apple's File Provider and appears in Finder. It also offers folder sync (up to 20 folders) with a "실패/충돌 항목" list that shows each failed item's name and cause. It requires the Standard / Standard Plus / WORKS Drive plan. No documented automatic per-item retry button exists. The fix is to correct the cause and upload again, or resume a paused sync.

### Cited Findings
- **Purpose and install.** "네이버웍스 드라이브를 내 PC의 폴더처럼 사용할 수 있는 드라이브 탐색기". Supported: Windows 10 22H2+ and Windows 11 22H2+, with latest updates only on 64-bit. Installing needs PC administrator rights. New versions provide a virtual drive with no separate sync setup. Two versions cannot be logged in simultaneously, security software may block the virtual drive, and some features are restricted in the public-sector edition. — [드라이브 탐색기 설치 (Windows)](https://help.worksmobile.com/ko/use-guides/drive/explorer/windows/install/)
- **Plan, virtual drive and PC limit.** Plan requirement: Standard/Standard Plus or WORKS Drive. After login the virtual drive `NAVER WORKS Drive (W:)` exposes 공용 드라이브, 내 드라이브 and 메시지방 폴더, and works only while online. Max 3 PCs per account. Proxy settings are per user. — [드라이브 탐색기 설치](https://help.worksmobile.com/ko/use-guides/drive/explorer/install/)
- **macOS.** Built on File Provider, so the File Provider permission must be allowed for Finder access. It cannot be installed before macOS 12.0, and the permission guide was written for macOS 15 (Sequoia). — [드라이브 탐색기 설치 및 시작 (macOS)](https://help.worksmobile.com/ko/use-guides/drive/explorer/macos/install/)
- **macOS tray window.** Shows "동기화 진행중" with a stop button, shows the failure count "괄호 안에 숫자로", and changes the menu-bar icon on failure or conflict. A network failure shows "네트워크 연결이 원활하지 않습니다…". There is pause (동기화 일시 정지) and resume (동기화 진행) but no per-item retry button. — [트레이 윈도우 (macOS)](https://help.worksmobile.com/ko/use-guides/drive/explorer/macos/tray-window/)
- **Folder sync (Windows).** One Drive folder is paired with one PC folder, including sub-folders, with changes reflected in real time. Max 20 folders in sync settings. The following cannot be selected for sync:
  - folders with special characters in their names
  - local folders
  - Drive top-level folders
  - sub-folders of an already-synced folder

  Failures are listed via "실패/충돌 항목" > "동기화 실패" tab with the item and reason. Conflicts produce `[Conflict_Local]` / `Conflict_Server` copies. — [폴더 동기화 설정 및 해제](https://help.worksmobile.com/ko/?p=383487)
- **Failure display (Windows).** The tray shows the failed count, and "동기화 실패" in the 동기화 실패/충돌 목록 popup lists the file or folder name and cause, sometimes with a "도움말 보기" link. — [동기화 실패 및 충돌](https://help.worksmobile.com/ko/use-guides/drive/explorer/windows/sync-fail-conflict/)
- **Mobile app.** A separate iOS app "네이버웍스 드라이브 (NAVER WORKS Drive)" exists on the Korean App Store; it is mobile, not desktop. — [App Store listing](https://apps.apple.com/kr/app/%EB%84%A4%EC%9D%B4%EB%B2%84%EC%9B%8D%EC%8A%A4-%EB%93%9C%EB%9D%BC%EC%9D%B4%EB%B8%8C-naver-works-drive/id6475955517)

### Inferences
- **Drive Explorer as a direct replacement.** Copying a photo folder into `W:\...` (Windows) or the Finder location (macOS) uploads through the official client, which keeps a per-item failure list with causes. That already does what LostFinder scrapes from the web dialog, with no custom code, on both Windows and macOS. Caveats: plan requirement, PC admin rights to install, the 3-PC limit, and no automatic retry.
- **Drive Explorer as a backend for LostFinder.** Since files appear in the OS file system, LostFinder could compare local source vs the mounted W: / Finder path using plain file-system calls, with no API keys. However, virtual-drive and online-only listings may lag or reflect pending uploads, so a size match does not prove a completed server upload. This is untested.
- Folder sync's 20-folder cap and the ban on syncing Drive top-level folders make it a poor fit for many ad-hoc event folders. The virtual drive (copy-in) mode is the more relevant feature.

### Gaps
- Whether copying into the virtual drive retries transient failures automatically, and how failures of virtual-drive copy-ins (as opposed to sync folders) are surfaced, is not explicitly documented.
- Max file size and throughput for Drive Explorer uploads were not stated on the pages fetched.
- Release notes or version history for Drive Explorer in 2025–2026 were not found.

## Q5. Web upload limits and known failure causes

### Takeaway
Official limits:
- **Size per file:** Korea Lite 10 GB, Standard 50 GB, Standard Plus 200 GB
- **Count:** no file-count limit, only storage capacity
- **Name length:** full path including name ≤ 400 chars per the upload page, while the sync-failure page and API say name ≤ 200 chars
- **Forbidden characters:** `< > : " / | ? *`
- **Name patterns that fail:** names starting with or containing `[.]`, a leading space in a file name, a trailing space in a folder name
- **Policy blocks:** admin-blocked extensions, malware
- **Capacity:** storage full (trash counts toward usage)
- **Browser:** for folder upload, only Chrome and Edge are official

No official numbers were found for web upload timeouts or concurrent-upload limits.

### Cited Findings
- **Upload page (사진 및 파일 올리기).**
  - Per-file max by plan (KR/EN content): "Lite 10GB, Standard 50GB, Standard Plus 200GB". JP/TW content differs: Advanced 10 GB, Drive option 10 GB, Drive Plus 50 GB.
  - "드라이브에는 사용 가능한 용량 내에서 개수 제한 없이 파일을 올릴 수 있습니다."
  - "파일의 이름은 전체 경로를 포함해 최대 400자까지 입력할 수 있습니다."
  - Folder upload is via "새로 만들기 > 폴더 올리기" or drag-drop on PC web.
  - Same-name uploads offer "덮어쓰기", with version history if enabled.
  - Uploads are blocked for external group folders where the admin restricted file transfer.
  - Plan: Standard / Standard Plus / WORKS Drive.

  — [사진 및 파일 올리기](https://help.worksmobile.com/ko/use-guides/drive/upload-download/upload-photo-or-file/)
- **Failure causes and guidance (sync/upload failure page):**
  - Unsupported browser: IE does not support folder upload, while "네이버웍스 공식 지원 브라우저인 Chrome / Edge 브라우저에서는 폴더 단위로도 업로드할 수 있습니다"
  - Name too long: "파일 또는 폴더명을 200자 이하로 조정해 주세요"
  - Per-upload size: "한 번에 업로드 가능한 용량은 플랜에 따라 최소 10G에서 최대 200GB입니다"
  - Storage: "휴지통의 용량도 사용 용량에 포함됩니다"
  - Forbidden characters `< > : " / | ? *`; names starting with or containing "[.]" may fail
  - Trailing space in a folder name is not recognized; a leading space in a file name causes failure
  - Admin-restricted extensions; malware or special-character folders are excluded by Drive policy
  - Folders inside third-party virtual drives are unsupported

  — [동기화 실패 및 충돌](https://help.worksmobile.com/ko/use-guides/drive/explorer/windows/sync-fail-conflict/)
- **Admin statistics.** Admins can view Drive upload/download statistics (files and volume) for the last year. — [Admin statistics: upload/download](https://help.worksmobile.com/ko/admin-guides/statistics/drive/upload-download/)
- **Message attachments.** The per-file max for files sent in messages is set by the admin. This applies to messages, not Drive, but it shows that admin policy can impose per-tenant limits. — via search snippet of [사진 및 파일 올리기 (p=108582)](https://help.worksmobile.com/ko/?p=108582)

### Inferences
- For 20–100 MB JPG/RAW photos, size limits are not the cause of "올리기 실패". Likelier causes:
  - transient network or browser problems during long multi-file sessions (not documented officially)
  - storage quota, including trash
  - admin-blocked extensions (some RAW extensions such as .CR3/.NEF/.ARW could be blocked by policy; check with the admin)
  - names with leading or trailing spaces, `[.]`, or forbidden characters
  - very deep paths approaching the 200/400-char limits
- An API uploader could pre-validate these documented rules locally (characters, spaces, length, extension blocklist from the admin) before uploading and report "will fail" items up front. That is something neither the web UI nor scraping does.

### Gaps
- No official web-UI numbers for per-session file count, concurrent upload threads, request timeouts, or automatic retry behavior in the browser uploader.
- No official description of the "올리기 실패" dialog or of its listed reasons was found.
- The 200-char (name) vs 400-char (full path) rules come from different pages and may be different limits (name vs path). Not reconciled.
- No official FAQ entry specifically titled "drive upload failure" was found; the FAQ index had none.

## Q6. Official browser extension or other relevant integrations

### Takeaway
No official NAVER WORKS browser extension for Drive upload was found. Other official routes are the Drive API (Q1–Q3), Drive Explorer (Q4), the mobile apps, and a per-folder email address that saves mail attachments into a Drive folder. The mail route is unsuitable for large photo batches.

### Cited Findings
- Each Drive folder has a unique email address, and attachments mailed to it are saved automatically (PC web). — [사진 및 파일 올리기](https://help.worksmobile.com/ko/use-guides/drive/upload-download/upload-photo-or-file/)
- The Drive API also exposes channel (message-room) folders and folders shared with me, so uploads into message-room folders are possible via API: `POST /channel-folders/{channelFolderId}/files` and the sharedfolders paths. — [Drive API overview (KR)](https://developers.worksmobile.com/kr/docs/drive); [File upload guide (KR)](https://developers.worksmobile.com/kr/docs/file-upload)
- The LINE WORKS (Japan) developer docs share the same domain and structure (developers.worksmobile.com/jp/...), e.g. group-folder-file-list, and the EN rate-limit page matches the KR one on 429 handling. — [Rate limits (EN)](https://developers.worksmobile.com/en/docs/rate-limits); [group folder file list (JP)](https://developers.worksmobile.com/jp/docs/group-folder-file-list)

### Inferences
- **Ranking for LostFinder's goals (cross-platform, less fragile):**
  1. **API verifier/uploader.** Needs admin-created OAuth app and a Standard+ plan. It is the most robust and fully cross-platform: only HTTP, no webview, no drag-drop integration.
  2. **Official Drive Explorer.** Zero code, Windows and macOS, built-in failure list. Needs a plan, PC admin rights to install, and has a 3-PC cap.
  3. **Current web scraping.** Fragile.

  A hybrid is also viable: keep the web or Drive Explorer upload, and use the API (`file.read` scope only) just to diff local vs remote and copy missing files to the backup folder.

### Gaps
- No search results showed an official Chrome/Edge extension for NAVER WORKS Drive. Absence is not proven, only not found.
- No community or third-party open-source NAVER WORKS Drive uploader was found to confirm real-world API behavior (field-name casing, resume reliability, redirect URI rules).
