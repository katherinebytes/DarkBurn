use super::{err, safety, Link, Result};
use std::{
    sync::atomic::{AtomicBool, Ordering::SeqCst},
    time::Duration,
};
use tauri::{AppHandle, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES: &str = "https://github.com/katherinebytes/DarkBurn/releases/download/";

#[derive(Default)]
pub struct Installing(pub AtomicBool);
struct Busy<'a>(&'a AtomicBool);
impl Drop for Busy<'_> {
    fn drop(&mut self) {
        self.0.store(false, SeqCst);
    }
}

fn offline(app: &AppHandle) -> Result<()> {
    let s = app.state::<safety::Safety>();
    if s.active.load(SeqCst)
        || s.monitoring.load(SeqCst)
        || s.stopped.load(SeqCst)
        || app
            .state::<Link>()
            .0
            .try_lock()
            .map_err(|_| "Machine session is busy")?
            .is_some()
    {
        return Err("Disconnect the machine and resolve any stop before updating.".into());
    }
    Ok(())
}

fn package() -> (&'static str, &'static str) {
    #[cfg(target_os = "linux")]
    if std::env::current_exe().is_ok_and(|p| p == std::path::Path::new("/usr/bin/darkburn")) {
        return ("linux-x86_64-deb", "DarkBurn-Mint-amd64.deb");
    }
    #[cfg(target_os = "linux")]
    return ("linux-x86_64", "DarkBurn-Linux-x64");
    #[cfg(target_os = "macos")]
    return ("darwin-universal", "DarkBurn.app.tar.gz");
    #[cfg(target_os = "windows")]
    return ("windows-x86_64", "darkburn.exe");
}

fn asset_matches(url: &str, version: &str, file: &str) -> bool {
    url == format!("{RELEASES}v{version}/{file}")
}

async fn available(app: &AppHandle) -> Result<Option<Update>> {
    offline(app)?;
    let (target, file) = package();
    let updater = app
        .updater_builder()
        .target(target)
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(err)?;
    let update = updater.check().await.map_err(err)?;
    if let Some(u) = &update {
        if !asset_matches(u.download_url.as_str(), &u.version, file) {
            return Err("Unexpected release location. Update cancelled.".into());
        }
    }
    Ok(update)
}

#[tauri::command]
pub async fn check_release(app: AppHandle) -> Result<Option<String>> {
    Ok(available(&app).await?.map(|u| u.version))
}

#[tauri::command]
pub async fn install_release(app: AppHandle, version: String) -> Result<()> {
    let flag = app.state::<Installing>();
    if flag.0.swap(true, SeqCst) {
        return Err("An update is already in progress.".into());
    }
    let _busy = Busy(&flag.0);
    let mut update = available(&app)
        .await?
        .filter(|u| u.version == version)
        .ok_or("Release changed. Check for updates again.")?;
    update.timeout = Some(Duration::from_secs(180));
    // download verifies the payload and the signed version against our bundled public key.
    let bytes = update.download(|_, _| {}, || {}).await.map_err(err)?;
    offline(&app)?;
    tauri::async_runtime::spawn_blocking(move || install(update, bytes))
        .await
        .map_err(err)??;
    crate::activity::log(
        crate::activity::Level::Info,
        "Updates",
        "Update installed",
        &version,
    );
    crate::activity::flush();
    app.restart()
}

#[cfg(target_os = "macos")]
fn install(update: Update, bytes: Vec<u8>) -> Result<()> {
    update.install(bytes).map_err(err)
}

#[cfg(not(target_os = "macos"))]
fn install(update: Update, bytes: Vec<u8>) -> Result<()> {
    update.verify(&bytes).map_err(err)?;
    let dir = tempfile::tempdir().map_err(err)?;
    let (target, file) = package();
    let path = dir.path().join(file);
    std::fs::write(&path, &bytes).map_err(err)?;
    #[cfg(target_os = "linux")]
    if target == "linux-x86_64-deb" {
        if !bytes.starts_with(b"!<arch>\n") {
            return Err("Expected a Debian package".into());
        }
        let status = std::process::Command::new("/usr/bin/pkexec")
            .args(["/usr/bin/dpkg", "-i"])
            .arg(&path)
            .status()
            .map_err(err)?;
        return status.success().then_some(()).ok_or_else(|| {
            "Mint installation cancelled or failed. Check Package Installer.".into()
        });
    }
    if !valid_binary(target, &bytes) {
        return Err("Wrong update format".into());
    }
    self_replace::self_replace(path).map_err(err)
}

#[cfg(any(not(target_os = "macos"), test))]
fn valid_binary(target: &str, bytes: &[u8]) -> bool {
    match target {
        "linux-x86_64" => {
            bytes.starts_with(b"\x7fELF\x02\x01") && bytes.get(18..20) == Some(&[62, 0])
        }
        "windows-x86_64" => bytes.starts_with(b"MZ"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scoped_release_urls() {
        let url = format!("{RELEASES}v0.3.0/darkburn.exe");
        assert!(asset_matches(&url, "0.3.0", "darkburn.exe"));
        assert!(!asset_matches(&url, "0.2.0", "darkburn.exe"));
        assert!(!asset_matches(&url, "0.3.0", "DarkBurn-Linux-x64"));
        assert!(!asset_matches(
            &url.replace("github.com", "example.org"),
            "0.3.0",
            "darkburn.exe"
        ));
        assert!(!valid_binary("linux-x86_64", b"MZ"));
        assert!(!valid_binary("windows-x86_64", b"!<arch>\n"));
    }
}
