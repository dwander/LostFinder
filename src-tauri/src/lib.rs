use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use std::sync::Mutex;
use tauri::{
    webview::WebviewBuilder, window::WindowBuilder, Emitter, LogicalPosition, LogicalSize,
    Manager, WebviewUrl,
};
use walkdir::WalkDir;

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

#[tauri::command]
fn extract_failed_files() -> Vec<String> {
    vec![
        "M4_00659.JPG".to_string(),
        "N4_00294.JPG".to_string(),
        "M4_00843.JPG".to_string(),
        "M4_00864.JPG".to_string(),
    ]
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

#[tauri::command]
fn backup_files(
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

    for file in files.iter().filter(|f| f.found) {
        if let (Some(src), Some(rel)) = (&file.source_path, &file.relative_path) {
            let src_path = Path::new(src);
            let dest_path = backup_dir.join(rel);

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

    // Tauri의 기본 드래그앤드롭 핸들러를 비활성화하여 웹페이지의 자체 드롭존이 작동하도록 함
    let webview_builder =
        WebviewBuilder::new("naver-works", WebviewUrl::External(parsed_url))
            .disable_drag_drop_handler();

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

#[tauri::command]
async fn get_naver_works_visibility(app: tauri::AppHandle) -> bool {
    let state = app.state::<Mutex<NaverWorksState>>();
    let state_guard = state.lock().unwrap();
    state_guard.is_visible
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
            let window_size = window.inner_size()?;
            let ui_webview = WebviewBuilder::new("main", WebviewUrl::App("index.html".into()))
                .auto_resize();

            window.add_child(
                ui_webview,
                LogicalPosition::new(0, 0),
                LogicalSize::new(window_size.width, window_size.height),
            )?;

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            extract_failed_files,
            find_files,
            backup_files,
            open_folder,
            find_valid_parent_path,
            show_naver_works_webview,
            hide_naver_works_webview,
            get_naver_works_visibility,
            update_naver_works_bounds
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
