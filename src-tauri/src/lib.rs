use serde::{Deserialize, Serialize};
use std::fs;
use std::path::Path;
use walkdir::WalkDir;

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct FailedFile {
    pub name: String,
    pub found: bool,
    #[serde(rename = "sourcePath")]
    pub source_path: Option<String>,
    #[serde(rename = "relativePath")]
    pub relative_path: Option<String>,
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

    for entry in WalkDir::new(&source_path).into_iter().filter_map(|e| e.ok()) {
        if entry.file_type().is_file() {
            if let Some(file_name) = entry.file_name().to_str() {
                for result in results.iter_mut() {
                    if result.name.eq_ignore_ascii_case(file_name) && !result.found {
                        result.found = true;
                        result.source_path = entry.path().to_str().map(|s| s.to_string());
                        result.relative_path = entry.path().strip_prefix(source).ok().and_then(|p| p.to_str()).map(|s| s.to_string());
                        break;
                    }
                }
            }
        }
    }
    results
}

#[tauri::command]
fn backup_files(source_path: String, backup_path: String, files: Vec<FailedFile>) -> Result<BackupResult, String> {
    let backup_dir = Path::new(&backup_path);
    if !backup_dir.exists() {
        fs::create_dir_all(backup_dir).map_err(|e| format!("Backup folder creation failed: {}", e))?;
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
    std::process::Command::new("explorer").arg(&path).spawn().map_err(|e| format!("Failed to open folder: {}", e))?;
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![extract_failed_files, find_files, backup_files, open_folder, find_valid_parent_path])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
