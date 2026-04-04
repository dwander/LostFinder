//! WebView2에 드래그앤드롭 이벤트를 CDP로 재현
//!
//! Tauri가 캡처한 드롭 이벤트를 CDP Input.dispatchDragEvent로
//! WebView2에 전달하여 네이버 웍스가 파일 업로드를 처리하도록 함

use std::sync::{Arc, Mutex};

use tokio::sync::oneshot;
use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;

/// CDP Input.dispatchDragEvent로 드롭 이벤트를 WebView2에 시뮬레이션
pub async fn simulate_drop(
    naver_webview: &tauri::Webview,
    paths: Vec<String>,
    x: f64,
    y: f64,
) -> Result<(), String> {
    // CDP에 전달할 파일 경로 JSON 배열
    let files_json: Vec<String> = paths.iter().map(|p| format!("\"{}\"", p.replace('\\', "\\\\"))).collect();
    let files_str = files_json.join(",");

    // dragEnter → dragOver → drop 시퀀스 실행
    let drag_enter = format!(
        r#"{{"type":"dragEnter","x":{x},"y":{y},"data":{{"items":[],"files":[{files}],"dragOperationsMask":1}}}}"#,
        x = x as i32,
        y = y as i32,
        files = files_str,
    );
    let drag_over = format!(
        r#"{{"type":"dragOver","x":{x},"y":{y},"data":{{"items":[],"files":[{files}],"dragOperationsMask":1}}}}"#,
        x = x as i32,
        y = y as i32,
        files = files_str,
    );
    let drop = format!(
        r#"{{"type":"drop","x":{x},"y":{y},"data":{{"items":[],"files":[{files}],"dragOperationsMask":1}}}}"#,
        x = x as i32,
        y = y as i32,
        files = files_str,
    );

    // 각 이벤트를 순차 실행
    for (name, params) in [("dragEnter", drag_enter), ("dragOver", drag_over), ("drop", drop)] {
        eprintln!("[drop_target] CDP Input.dispatchDragEvent({}) 호출...", name);
        call_cdp(naver_webview, "Input.dispatchDragEvent", &params).await?;
        // 이벤트 간 짧은 대기
        tokio::time::sleep(tokio::time::Duration::from_millis(50)).await;
    }

    eprintln!("[drop_target] CDP 드롭 시뮬레이션 완료");
    Ok(())
}

/// WebView2의 CallDevToolsProtocolMethod를 호출하는 헬퍼
async fn call_cdp(
    webview: &tauri::Webview,
    method: &str,
    params: &str,
) -> Result<String, String> {
    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));

    let method = method.to_string();
    let params = params.to_string();

    webview
        .with_webview(move |wv| {
            use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
            use windows::core::HSTRING;

            let tx_clone = tx.clone();

            unsafe {
                let core: ICoreWebView2 = wv.controller().CoreWebView2().unwrap();
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                    move |hresult, result| {
                        if let Some(tx) = tx_clone.lock().unwrap().take() {
                            if hresult.is_ok() {
                                let _ = tx.send(Ok(result.to_string()));
                            } else {
                                let _ = tx.send(Err(format!("CDP 오류: {:?}", hresult)));
                            }
                        }
                        Ok(())
                    },
                ));

                let method_str = HSTRING::from(&method);
                let params_str = HSTRING::from(&params);
                core.CallDevToolsProtocolMethod(&method_str, &params_str, &handler)
                    .ok();
            }
        })
        .map_err(|e| format!("WebView 접근 실패: {}", e))?;

    rx.await.map_err(|_| "CDP 결과 수신 실패".to_string())?
}
