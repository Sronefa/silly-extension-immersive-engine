//! API keys. They are written here and read only by the network commands in lib.rs: the web view can store,
//! check and delete a key, never read it back.
//!
//! Desktop: the OS keychain (Windows Credential Manager, macOS Keychain, Linux Secret Service / keyutils), with
//! a file in the app's private data folder when no keychain answers (a bare Linux session).
//! Android: the app's private data folder, which no other app can read. (Android Keystore encryption is a
//! planned step on top of it.)
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

use tauri::{AppHandle, Manager, Runtime};

const SERVICE: &str = "app.immersiveengine.game";

static FILE_LOCK: Mutex<()> = Mutex::new(());

fn file_path<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join("secrets.json"))
}

fn read_file<R: Runtime>(app: &AppHandle<R>) -> Result<BTreeMap<String, String>, String> {
    let path = file_path(app)?;
    match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(BTreeMap::new()),
        Err(e) => Err(e.to_string()),
    }
}

fn write_file<R: Runtime>(app: &AppHandle<R>, map: &BTreeMap<String, String>) -> Result<(), String> {
    let path = file_path(app)?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, serde_json::to_string(map).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, &path).map_err(|e| e.to_string())
}

fn file_set<R: Runtime>(app: &AppHandle<R>, id: &str, value: Option<&str>) -> Result<(), String> {
    let _guard = FILE_LOCK.lock().map_err(|e| e.to_string())?;
    let mut map = read_file(app)?;
    match value {
        Some(v) => {
            map.insert(id.to_string(), v.to_string());
        }
        None => {
            map.remove(id);
        }
    }
    write_file(app, &map)
}

fn file_get<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<Option<String>, String> {
    let _guard = FILE_LOCK.lock().map_err(|e| e.to_string())?;
    Ok(read_file(app)?.get(id).cloned())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod keychain {
    use super::SERVICE;

    pub fn set(id: &str, value: &str) -> Result<(), String> {
        let entry = keyring::Entry::new(SERVICE, id).map_err(|e| e.to_string())?;
        entry.set_password(value).map_err(|e| e.to_string())?;
        // Some stores accept a write they cannot give back (no unlocked collection): check it round-trips.
        match entry.get_password() {
            Ok(v) if v == value => Ok(()),
            Ok(_) => Err("the keychain gave back a different value".into()),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn get(id: &str) -> Result<Option<String>, String> {
        let entry = keyring::Entry::new(SERVICE, id).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn delete(id: &str) {
        if let Ok(entry) = keyring::Entry::new(SERVICE, id) {
            let _ = entry.delete_credential();
        }
    }
}

/// Store a key; returns where it went ("keychain" or "app-data").
pub fn set<R: Runtime>(app: &AppHandle<R>, id: &str, value: &str) -> Result<&'static str, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if keychain::set(id, value).is_ok() {
            // A key that moved into the keychain must not linger in the file.
            let _ = file_set(app, id, None);
            return Ok("keychain");
        }
    }
    file_set(app, id, Some(value))?;
    Ok("app-data")
}

pub fn get<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<Option<String>, String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if let Ok(Some(v)) = keychain::get(id) {
            return Ok(Some(v));
        }
    }
    file_get(app, id)
}

pub fn delete<R: Runtime>(app: &AppHandle<R>, id: &str) -> Result<(), String> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    keychain::delete(id);
    file_set(app, id, None)
}
