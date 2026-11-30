use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{
    webview::WebviewBuilder, window::WindowBuilder, Emitter, LogicalPosition, LogicalSize,
    Manager, WebviewUrl,
};
use walkdir::WalkDir;

#[cfg(target_os = "windows")]
mod drop_target;

// 네이버 웍스 WebView 상태 관리
struct NaverWorksState {
    is_visible: bool,
    current_url: Option<String>,
}

impl Default for NaverWorksState {
    fn default() -> Self {
        Self {
            is_visible: false,
            current_url: None,
        }
    }
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FailedFile {
    pub name: String,
    pub found: bool,
    #[serde(rename = "sourcePath")]
    pub source_path: Option<String>,
    #[serde(rename = "relativePath")]
    pub relative_path: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct WebViewBounds {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Serialize)]
pub struct BackupResult {
    pub copied: usize,
    pub failed: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub source_path: String,
    #[serde(default)]
    pub backup_path: String,
    #[serde(default = "default_true")]
    pub auto_backup_path: bool,
    #[serde(default)]
    pub naver_drive_url: String,
    #[serde(default)]
    pub show_test_button: bool,
}

fn default_true() -> bool {
    true
}

/// 실행 파일 위치의 설정 파일 경로 반환
fn get_settings_path() -> std::path::PathBuf {
    let exe_path = std::env::current_exe().unwrap_or_default();
    let exe_dir = exe_path.parent().unwrap_or(Path::new("."));
    exe_dir.join("lostfinder.conf")
}

#[tauri::command]
fn load_settings() -> AppSettings {
    let settings_path = get_settings_path();
    if settings_path.exists() {
        match fs::read_to_string(&settings_path) {
            Ok(content) => serde_json::from_str(&content).unwrap_or_default(),
            Err(_) => AppSettings::default(),
        }
    } else {
        AppSettings::default()
    }
}

#[tauri::command]
fn save_settings(settings: AppSettings) -> Result<(), String> {
    let settings_path = get_settings_path();
    let json = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("설정 직렬화 실패: {}", e))?;
    fs::write(&settings_path, json)
        .map_err(|e| format!("설정 저장 실패: {}", e))?;
    Ok(())
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ExtractResult {
    pub files: Vec<String>,
    #[serde(rename = "folderName")]
    pub folder_name: Option<String>,
}

#[tauri::command]
async fn extract_failed_files(app: tauri::AppHandle) -> Result<ExtractResult, String> {
    // 네이버 웍스 웹뷰에서 실패 파일 목록 및 폴더명 추출
    let webview = app
        .get_webview("naver-works")
        .ok_or("네이버 웍스 웹뷰가 열려있지 않습니다. 먼저 네이버 웍스를 열어주세요.")?;

    // JavaScript로 실패 파일 목록과 폴더명 추출하고 window.__LOSTFINDER_RESULT__에 저장
    let extract_js = r#"
        (function() {
            const result = { files: [], folderName: null };

            // 파일 목록 추출
            const items = document.querySelectorAll('.ly_upload_fail .upload_list li .info_area .title');
            items.forEach(item => {
                const fileName = item.getAttribute('title') || item.textContent;
                if (fileName) {
                    result.files.push(fileName.trim());
                }
            });

            // 폴더명 추출 (.target_location .file_name)
            const folderEl = document.querySelector('.ly_upload_fail .target_location .file_name');
            if (folderEl) {
                result.folderName = folderEl.textContent.trim();
            }

            window.__LOSTFINDER_RESULT__ = JSON.stringify(result);
        })()
    "#;

    webview
        .eval(extract_js)
        .map_err(|e| format!("JavaScript 실행 실패: {}", e))?;

    // 짧은 대기 후 결과 가져오기
    tokio::time::sleep(tokio::time::Duration::from_millis(100)).await;

    let get_result_js = r#"window.__LOSTFINDER_RESULT__ || '[]'"#;

    // WebView2에서 ExecuteScript 사용하여 결과 가져오기
    #[cfg(target_os = "windows")]
    {
        use std::sync::{Arc, Mutex as StdMutex};
        use tokio::sync::oneshot;

        let (tx, rx) = oneshot::channel::<String>();
        let tx: Arc<StdMutex<Option<tokio::sync::oneshot::Sender<String>>>> =
            Arc::new(StdMutex::new(Some(tx)));

        webview
            .with_webview(move |webview| {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
                use webview2_com::ExecuteScriptCompletedHandler;
                use windows::core::HSTRING;

                let tx_clone = tx.clone();

                unsafe {
                    let core: ICoreWebView2 = webview.controller().CoreWebView2().unwrap();
                    let handler = ExecuteScriptCompletedHandler::create(Box::new(
                        move |_error, result| {
                            if let Some(tx) = tx_clone.lock().unwrap().take() {
                                let result_str = result.to_string();
                                // JSON 문자열에서 이스케이프된 따옴표 처리
                                let cleaned = result_str
                                    .trim_matches('"')
                                    .replace("\\\"", "\"")
                                    .replace("\\\\", "\\");
                                let _ = tx.send(cleaned);
                            }
                            Ok(())
                        },
                    ));

                    let script = HSTRING::from(get_result_js);
                    core.ExecuteScript(&script, &handler).ok();
                }
            })
            .map_err(|e| format!("WebView 접근 실패: {}", e))?;

        let result: String = rx.await.map_err(|_| "결과 수신 실패".to_string())?;

        let extract_result: ExtractResult =
            serde_json::from_str(&result).map_err(|e| format!("JSON 파싱 실패: {}", e))?;

        if extract_result.files.is_empty() {
            return Err(
                "실패한 파일을 찾을 수 없습니다. 업로드 실패 창이 열려있는지 확인해주세요."
                    .to_string(),
            );
        }

        Ok(extract_result)
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("이 기능은 현재 Windows에서만 지원됩니다.".to_string())
    }
}

/// 폴더명으로 상위 폴더에서 해당 폴더를 찾아 반환
#[tauri::command]
fn find_folder_by_name(base_path: String, folder_name: String) -> Option<String> {
    let base = Path::new(&base_path);

    // 현재 폴더의 이름과 일치하면 현재 폴더 반환
    if let Some(current_name) = base.file_name() {
        if current_name.to_string_lossy() == folder_name {
            return Some(base_path);
        }
    }

    // 부모 폴더로 올라가며 탐색
    let mut current = base.to_path_buf();
    while let Some(parent) = current.parent() {
        // 부모 폴더의 하위 폴더들을 검색
        if let Ok(entries) = fs::read_dir(parent) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    if let Some(name) = path.file_name() {
                        if name.to_string_lossy() == folder_name {
                            return Some(path.to_string_lossy().to_string());
                        }
                    }
                }
            }
        }
        current = parent.to_path_buf();
    }

    None
}

/// 개발용: 테스트 실패 목록 HTML 토글 (삽입/제거)
#[tauri::command]
async fn toggle_test_failure_html(app: tauri::AppHandle) -> Result<bool, String> {
    let webview = app
        .get_webview("naver-works")
        .ok_or("네이버 웍스 웹뷰가 열려있지 않습니다.")?;

    // 토글 로직: 있으면 제거, 없으면 생성
    let toggle_js = r#"
        (function() {
            const existing = document.querySelector('.ly_upload_fail');
            if (existing) {
                existing.remove();
                // 감지 상태 리셋 (다음에 레이어가 다시 나타나면 감지 가능하도록)
                window.__LOSTFINDER_PROCESSED__ = false;
                return 'removed';
            }

            // 테스트 실패 레이어 생성
            const div = document.createElement('div');
            div.className = 'wbds_layer_common ly_upload_fail';
            div.style.cssText = 'position:fixed;top:50px;left:50px;z-index:9999;background:white;border:1px solid #ccc;padding:10px;max-height:80vh;overflow:auto;';
            div.innerHTML = `
                <div class="layer_head"><strong class="title"><span>올리기 실패</span><em>36</em></strong></div>
                <div class="layer_body"><div class="layer_content">
                    <div class="target_location"><div class="wbds_box_cover">
                        <span class="wbds_folder"><i class="blind">드라이브</i></span>
                        <span class="file_name">2025.12.21 14시30분 센텀 더스카이(윤정우 김보미) - 안현우(4954) 부케샷X</span>
                    </div></div>
                    <ul class="upload_list">
                        <li><div class="info_area"><strong class="title" title="M4_00659.JPG">M4_00659.JPG</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="N4_00294.JPG">N4_00294.JPG</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="N4_00843.JPG">N4_00843.JPG</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="M4_00864.JPG">M4_00864.JPG</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="M4_00870.JPG">M4_00870.JPG</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="M4_00188.ARW">M4_00188.ARW</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="M4_00365.ARW">M4_00365.ARW</strong></div></li>
                        <li><div class="info_area"><strong class="title" title="M4_00405.ARW">M4_00405.ARW</strong></div></li>
                    </ul>
                </div></div>
            `;
            document.body.appendChild(div);
            // 감지 상태는 MutationObserver가 설정할 예정
            return 'added';
        })()
    "#;

    webview
        .eval(toggle_js)
        .map_err(|e| format!("테스트 HTML 토글 실패: {}", e))?;

    // 현재 상태 반환 (추가됨 = true, 제거됨 = false)
    Ok(true)
}

#[tauri::command]
fn find_files(source_path: String, file_names: Vec<String>) -> Vec<FailedFile> {
    let mut results: Vec<FailedFile> = file_names
        .iter()
        .map(|name| FailedFile {
            name: name.clone(),
            found: false,
            source_path: None,
            relative_path: None,
        })
        .collect();

    let source = Path::new(&source_path);

    for entry in WalkDir::new(&source_path)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_file() {
            if let Some(file_name) = entry.file_name().to_str() {
                for result in results.iter_mut() {
                    if result.name.eq_ignore_ascii_case(file_name) && !result.found {
                        result.found = true;
                        result.source_path = entry.path().to_str().map(|s| s.to_string());
                        result.relative_path = entry
                            .path()
                            .strip_prefix(source)
                            .ok()
                            .and_then(|p| p.to_str())
                            .map(|s| s.to_string());
                        break;
                    }
                }
            }
        }
    }
    results
}

#[derive(Debug, Serialize, Clone)]
struct BackupProgress {
    current: usize,
    total: usize,
    percent: f64,
    file_name: String,
}

#[tauri::command]
async fn backup_files(
    app: tauri::AppHandle,
    _source_path: String,
    backup_path: String,
    files: Vec<FailedFile>,
) -> Result<BackupResult, String> {
    let backup_dir = Path::new(&backup_path);
    if !backup_dir.exists() {
        fs::create_dir_all(backup_dir)
            .map_err(|e| format!("Backup folder creation failed: {}", e))?;
    }

    let mut copied = 0;
    let mut failed = 0;

    let files_to_backup: Vec<_> = files.iter().filter(|f| f.found).collect();
    let total = files_to_backup.len();

    for (index, file) in files_to_backup.iter().enumerate() {
        if let (Some(src), Some(rel)) = (&file.source_path, &file.relative_path) {
            let src_path = Path::new(src);
            let dest_path = backup_dir.join(rel);

            // 진행률 이벤트 전송
            let progress = BackupProgress {
                current: index + 1,
                total,
                percent: ((index + 1) as f64 / total as f64) * 100.0,
                file_name: file.name.clone(),
            };
            let _ = app.emit("backup-progress", progress);

            if let Some(parent) = dest_path.parent() {
                if !parent.exists() {
                    if let Err(_) = fs::create_dir_all(parent) {
                        failed += 1;
                        continue;
                    }
                }
            }

            match fs::copy(src_path, &dest_path) {
                Ok(_) => copied += 1,
                Err(_) => failed += 1,
            }
        }
    }
    Ok(BackupResult { copied, failed })
}

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    std::process::Command::new("explorer")
        .arg(&path)
        .spawn()
        .map_err(|e| format!("Failed to open folder: {}", e))?;
    Ok(())
}

#[tauri::command]
fn find_valid_parent_path(path: String) -> Option<String> {
    let mut current = Path::new(&path).to_path_buf();
    while !current.exists() {
        if let Some(parent) = current.parent() {
            current = parent.to_path_buf();
        } else {
            return None;
        }
    }
    current.to_str().map(|s| s.to_string())
}

#[tauri::command]
fn is_directory(path: String) -> bool {
    Path::new(&path).is_dir()
}

#[tauri::command]
async fn show_naver_works_webview(app: tauri::AppHandle, url: String) -> Result<(), String> {
    let state = app.state::<Mutex<NaverWorksState>>();
    let mut state_guard = state.lock().unwrap();

    let window = app
        .get_window("main")
        .ok_or("Main window not found")?;

    // 기존 웹뷰가 있으면 URL만 업데이트 (위치는 프론트엔드에서 update_naver_works_bounds로 조정)
    if let Some(webview) = app.get_webview("naver-works") {
        // URL이 변경되었으면 navigate
        if state_guard.current_url.as_deref() != Some(&url) {
            let parsed_url: url::Url = url.parse().map_err(|e: url::ParseError| e.to_string())?;
            webview.navigate(parsed_url).map_err(|e| e.to_string())?;
            state_guard.current_url = Some(url);
        }

        state_guard.is_visible = true;

        // 프론트엔드에 상태 전달 (프론트엔드가 좌표를 계산하여 update_naver_works_bounds 호출)
        app.emit("naver-works-visibility", true).map_err(|e| e.to_string())?;

        return Ok(());
    }

    // 새 웹뷰 생성 (초기 크기 0으로 생성, 프론트엔드에서 좌표 전달 시 크기 조정)
    let parsed_url: url::Url = url.parse().map_err(|e: url::ParseError| e.to_string())?;

    // Tauri가 드롭 이벤트를 캡처하여 경로를 알아낸 뒤 CDP로 WebView에 전달
    let webview_builder =
        WebviewBuilder::new("naver-works", WebviewUrl::External(parsed_url));

    let naver_webview = window
        .add_child(
            webview_builder,
            LogicalPosition::new(0, 0),
            LogicalSize::new(0u32, 0u32), // 초기에는 크기 0, 프론트엔드에서 좌표 전달 시 조정
        )
        .map_err(|e| e.to_string())?;

    // Windows에서 외부 드래그앤드롭 활성화
    #[cfg(target_os = "windows")]
    {
        use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Controller4;
        use windows::core::Interface;

        naver_webview
            .with_webview(|webview| {
                unsafe {
                    let controller: ICoreWebView2Controller4 = webview.controller().cast().unwrap();
                    controller
                        .SetAllowExternalDrop(true)
                        .expect("Failed to set allow external drop");
                }
            })
            .expect("Failed to configure webview drag drop");
    }

    state_guard.is_visible = true;
    state_guard.current_url = Some(url);

    // 프론트엔드에 상태 전달
    app.emit("naver-works-visibility", true).map_err(|e| e.to_string())?;

    Ok(())
}

/// 네이버 웍스 웹뷰에 실패 레이어 감지 MutationObserver 주입
#[tauri::command]
async fn setup_failure_detection(app: tauri::AppHandle) -> Result<(), String> {
    let webview = app
        .get_webview("naver-works")
        .ok_or("네이버 웍스 웹뷰가 열려있지 않습니다.")?;

    // MutationObserver로 실패 레이어 감지
    let observer_js = r#"
        (function() {
            if (window.__LOSTFINDER_OBSERVER__) return; // 이미 설정됨

            const checkFailureLayer = () => {
                const layer = document.querySelector('.ly_upload_fail .upload_list li');
                if (layer) {
                    window.__LOSTFINDER_FAILURE_DETECTED__ = true;
                    // 커스텀 이벤트 발생
                    window.dispatchEvent(new CustomEvent('lostfinder-failure-detected'));
                }
            };

            // 초기 체크
            checkFailureLayer();

            // DOM 변화 감지
            const observer = new MutationObserver((mutations) => {
                checkFailureLayer();
            });

            observer.observe(document.body, {
                childList: true,
                subtree: true
            });

            window.__LOSTFINDER_OBSERVER__ = observer;
        })()
    "#;

    webview
        .eval(observer_js)
        .map_err(|e| format!("Observer 주입 실패: {}", e))?;

    Ok(())
}

/// 실패 레이어가 감지되었는지 확인
#[tauri::command]
async fn check_failure_detected(app: tauri::AppHandle) -> Result<bool, String> {
    let webview = app
        .get_webview("naver-works")
        .ok_or("네이버 웍스 웹뷰가 열려있지 않습니다.")?;

    #[cfg(target_os = "windows")]
    {
        use std::sync::{Arc, Mutex as StdMutex};
        use tokio::sync::oneshot;

        let (tx, rx) = oneshot::channel::<String>();
        let tx: Arc<StdMutex<Option<tokio::sync::oneshot::Sender<String>>>> =
            Arc::new(StdMutex::new(Some(tx)));

        // 레이어가 존재하고 아직 처리되지 않은 경우에만 true 반환
        let check_js = r#"
            (function() {
                const layer = document.querySelector('.ly_upload_fail .upload_list li');
                if (layer && !window.__LOSTFINDER_PROCESSED__) {
                    window.__LOSTFINDER_PROCESSED__ = true;
                    return 'true';
                }
                // 레이어가 없으면 처리 상태 리셋
                if (!layer) {
                    window.__LOSTFINDER_PROCESSED__ = false;
                }
                return 'false';
            })()
        "#;

        webview
            .with_webview(move |webview| {
                use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
                use webview2_com::ExecuteScriptCompletedHandler;
                use windows::core::HSTRING;

                let tx_clone = tx.clone();

                unsafe {
                    let core: ICoreWebView2 = webview.controller().CoreWebView2().unwrap();
                    let handler = ExecuteScriptCompletedHandler::create(Box::new(
                        move |_error, result| {
                            if let Some(tx) = tx_clone.lock().unwrap().take() {
                                let _ = tx.send(result.to_string());
                            }
                            Ok(())
                        },
                    ));

                    let script = HSTRING::from(check_js);
                    core.ExecuteScript(&script, &handler).ok();
                }
            })
            .map_err(|e| format!("WebView 접근 실패: {}", e))?;

        let result: String = rx.await.map_err(|_| "결과 수신 실패".to_string())?;

        Ok(result.contains("true"))
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("이 기능은 현재 Windows에서만 지원됩니다.".to_string())
    }
}

#[tauri::command]
async fn hide_naver_works_webview(app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<Mutex<NaverWorksState>>();
    let mut state_guard = state.lock().unwrap();

    // 네이버 웍스 웹뷰 제거
    if let Some(webview) = app.get_webview("naver-works") {
        webview.close().map_err(|e| e.to_string())?;
    }

    state_guard.is_visible = false;

    // 프론트엔드에 상태 전달
    app.emit("naver-works-visibility", false).map_err(|e| e.to_string())?;

    Ok(())
}

/// 네이버 웍스 웹뷰를 닫지 않고 일시적으로 숨기거나 다시 표시
///
/// 자식 웹뷰는 별도의 네이티브 창으로 UI 웹뷰 위에 그려지기 때문에
/// HTML 모달은 CSS z-index와 관계없이 그 아래에 가려진다.
/// 모달이 떠 있는 동안 웹뷰를 숨겨 모달이 보이도록 한다. (페이지 상태는 유지)
#[tauri::command]
async fn set_naver_works_hidden(app: tauri::AppHandle, hidden: bool) -> Result<(), String> {
    if let Some(webview) = app.get_webview("naver-works") {
        if hidden {
            webview.hide().map_err(|e| e.to_string())?;
        } else {
            webview.show().map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
async fn get_naver_works_visibility(app: tauri::AppHandle) -> bool {
    let state = app.state::<Mutex<NaverWorksState>>();
    let state_guard = state.lock().unwrap();
    state_guard.is_visible
}

/// 네이버 웍스 WebView에 CDP로 드롭 이벤트를 시뮬레이션
#[tauri::command]
async fn simulate_webview_drop(
    app: tauri::AppHandle,
    paths: Vec<String>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let webview = app
            .get_webview("naver-works")
            .ok_or("네이버 웍스 웹뷰가 열려있지 않습니다.")?;
        drop_target::simulate_drop(&webview, paths, x, y).await
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (paths, x, y);
        Ok(())
    }
}

#[tauri::command]
async fn update_naver_works_bounds(app: tauri::AppHandle, bounds: WebViewBounds) -> Result<(), String> {
    if let Some(webview) = app.get_webview("naver-works") {
        webview
            .set_position(LogicalPosition::new(bounds.x, bounds.y))
            .map_err(|e| e.to_string())?;
        webview
            .set_size(LogicalSize::new(bounds.width, bounds.height))
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .manage(Mutex::new(NaverWorksState::default()))
        .setup(|app| {
            use tauri_plugin_window_state::{StateFlags, WindowExt};

            // 메인 윈도우 생성 (window-state 플러그인이 저장된 위치/크기 복원)
            let window = WindowBuilder::new(app, "main")
                .title("LostFinder")
                .inner_size(1200.0, 800.0)
                .min_inner_size(900.0, 600.0)
                .build()?;

            // 저장된 윈도우 상태 복원
            let _ = window.restore_state(StateFlags::all());

            // UI 웹뷰 생성 (처음에는 전체 크기)
            // inner_size()는 물리 픽셀이므로 그대로 PhysicalSize로 전달
            // (LogicalSize로 감싸면 배율 150%/200% 환경에서 웹뷰가 창보다 커짐)
            let window_size = window.inner_size()?;
            let ui_webview = WebviewBuilder::new("main", WebviewUrl::App("index.html".into()))
                .auto_resize();

            window.add_child(ui_webview, LogicalPosition::new(0, 0), window_size)?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            extract_failed_files,
            find_files,
            backup_files,
            open_folder,
            find_valid_parent_path,
            find_folder_by_name,
            is_directory,
            load_settings,
            save_settings,
            show_naver_works_webview,
            hide_naver_works_webview,
            set_naver_works_hidden,
            get_naver_works_visibility,
            update_naver_works_bounds,
            simulate_webview_drop,
            toggle_test_failure_html,
            setup_failure_detection,
            check_failure_detected
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
