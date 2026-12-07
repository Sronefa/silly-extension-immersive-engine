//! The app's native side. It stays small on purpose: the game runs in the web view, and this side only does
//! what a web page cannot do safely: keep API keys out of reach of page code and talk to AI providers without
//! CORS limits (local servers included).
mod secrets;

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;

use futures_util::future::{AbortHandle, Abortable};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

/// One HTTP call to an AI provider. The key is added here, from the secret store, so it never reaches the page.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ProviderRequest {
    /// Caller's id for this request, so that `provider_abort` can stop it.
    id: Option<String>,
    url: String,
    #[serde(default)]
    method: Option<String>,
    #[serde(default)]
    headers: HashMap<String, String>,
    #[serde(default)]
    body: Option<String>,
    /// Which stored key to send, if any.
    #[serde(default)]
    secret_id: Option<String>,
    /// How the key is sent: "bearer" (Authorization), "x-api-key", "x-goog-api-key" or "none".
    #[serde(default)]
    auth: Option<String>,
    #[serde(default)]
    timeout_secs: Option<u64>,
    /// Give the body back as base64 (images).
    #[serde(default)]
    binary: bool,
}

#[derive(Serialize)]
struct ProviderResponse {
    status: u16,
    body: String,
}

#[derive(Default)]
struct Inflight(Mutex<HashMap<String, AbortHandle>>);

fn client(timeout: Option<u64>) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(timeout.unwrap_or(600)))
        .user_agent(concat!("ImmersiveEngine/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|e| e.to_string())
}

fn build(app: &AppHandle, req: &ProviderRequest) -> Result<reqwest::RequestBuilder, String> {
    let url = reqwest::Url::parse(&req.url).map_err(|e| format!("bad URL: {e}"))?;
    if url.scheme() != "https" && url.scheme() != "http" {
        return Err("only http and https URLs".into());
    }
    let method = reqwest::Method::from_bytes(req.method.as_deref().unwrap_or("POST").as_bytes()).map_err(|e| e.to_string())?;
    let mut rb = client(req.timeout_secs)?.request(method, url);
    for (k, v) in &req.headers {
        // The page may not set auth headers itself; keys come only from the store.
        let lower = k.to_ascii_lowercase();
        if lower == "authorization" || lower == "x-api-key" || lower == "x-goog-api-key" {
            continue;
        }
        rb = rb.header(k, v);
    }
    if let Some(id) = &req.secret_id {
        let key = secrets::get(app, id)?.ok_or_else(|| format!("no key saved for {id}"))?;
        rb = match req.auth.as_deref().unwrap_or("bearer") {
            "bearer" => rb.bearer_auth(key),
            "x-api-key" => rb.header("x-api-key", key),
            "x-goog-api-key" => rb.header("x-goog-api-key", key),
            _ => rb,
        };
    }
    if let Some(body) = &req.body {
        rb = rb.body(body.clone());
    }
    Ok(rb)
}

async fn run_abortable<T>(state: &State<'_, Inflight>, id: Option<String>, fut: impl std::future::Future<Output = Result<T, String>>) -> Result<T, String> {
    let (handle, reg) = AbortHandle::new_pair();
    if let Some(id) = &id {
        state.0.lock().map_err(|e| e.to_string())?.insert(id.clone(), handle);
    }
    let out = Abortable::new(fut, reg).await;
    if let Some(id) = &id {
        if let Ok(mut map) = state.0.lock() {
            map.remove(id);
        }
    }
    out.unwrap_or_else(|_| Err("aborted".into()))
}

/// A whole request; resolves with the status and the body text.
#[tauri::command]
async fn provider_request(app: AppHandle, state: State<'_, Inflight>, request: ProviderRequest) -> Result<ProviderResponse, String> {
    let rb = build(&app, &request)?;
    let binary = request.binary;
    run_abortable(&state, request.id.clone(), async move {
        let res = rb.send().await.map_err(|e| e.to_string())?;
        let status = res.status().as_u16();
        let body = if binary {
            use base64::Engine as _;
            base64::engine::general_purpose::STANDARD.encode(res.bytes().await.map_err(|e| e.to_string())?)
        } else {
            res.text().await.map_err(|e| e.to_string())?
        };
        Ok(ProviderResponse { status, body })
    })
    .await
}

/// A streamed request: body chunks go to `on_chunk` as they arrive (the page parses SSE); resolves with the status.
#[tauri::command]
async fn provider_stream(app: AppHandle, state: State<'_, Inflight>, request: ProviderRequest, on_chunk: Channel<String>) -> Result<u16, String> {
    let rb = build(&app, &request)?;
    run_abortable(&state, request.id.clone(), async move {
        let res = rb.send().await.map_err(|e| e.to_string())?;
        let status = res.status().as_u16();
        let mut stream = res.bytes_stream();
        let mut pending: Vec<u8> = Vec::new();
        while let Some(chunk) = stream.next().await {
            pending.extend_from_slice(&chunk.map_err(|e| e.to_string())?);
            // Only send whole UTF-8 characters.
            let cut = match std::str::from_utf8(&pending) {
                Ok(_) => pending.len(),
                Err(e) => e.valid_up_to(),
            };
            if cut > 0 {
                let text = String::from_utf8_lossy(&pending[..cut]).into_owned();
                pending.drain(..cut);
                on_chunk.send(text).map_err(|e| e.to_string())?;
            }
        }
        if !pending.is_empty() {
            on_chunk.send(String::from_utf8_lossy(&pending).into_owned()).map_err(|e| e.to_string())?;
        }
        Ok(status)
    })
    .await
}

#[tauri::command]
fn provider_abort(state: State<'_, Inflight>, id: String) {
    if let Ok(mut map) = state.0.lock() {
        if let Some(h) = map.remove(&id) {
            h.abort();
        }
    }
}

#[tauri::command]
fn secret_set(app: AppHandle, id: String, value: String) -> Result<&'static str, String> {
    secrets::set(&app, &id, &value)
}

#[tauri::command]
fn secret_has(app: AppHandle, id: String) -> Result<bool, String> {
    Ok(secrets::get(&app, &id)?.is_some_and(|v| !v.is_empty()))
}

#[tauri::command]
fn secret_delete(app: AppHandle, id: String) -> Result<(), String> {
    secrets::delete(&app, &id)
}

#[tauri::command]
fn app_info() -> serde_json::Value {
    serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "os": std::env::consts::OS,
        "arch": std::env::consts::ARCH,
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            // Self-update from GitHub Releases (desktop; the Android app checks the release itself and opens the APK).
            #[cfg(desktop)]
            app.handle().plugin(tauri_plugin_updater::Builder::new().build())?;
            let _ = app;
            Ok(())
        })
        .manage(Inflight::default())
        .invoke_handler(tauri::generate_handler![provider_request, provider_stream, provider_abort, secret_set, secret_has, secret_delete, app_info])
        .run(tauri::generate_context!())
        .expect("error while running the Immersive Engine app");
}
