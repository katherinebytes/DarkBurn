use super::{err, Result};
use std::{
    fs,
    path::PathBuf,
    process::{Command, Stdio},
    time::{Duration, Instant},
};
fn executable(dwg: bool) -> Option<PathBuf> {
    #[cfg(target_os = "macos")]
    let paths = if dwg {
        vec![
            PathBuf::from("/Applications/ODAFileConverter.app/Contents/MacOS/ODAFileConverter"),
            PathBuf::from("/Applications/ODA/ODAFileConverter.app/Contents/MacOS/ODAFileConverter"),
        ]
    } else {
        vec![PathBuf::from(
            "/Applications/Inkscape.app/Contents/MacOS/inkscape",
        )]
    };
    #[cfg(target_os = "windows")]
    let paths = if dwg {
        let mut paths: Vec<_> = fs::read_dir(r"C:\Program Files\ODA")
            .ok()?
            .flatten()
            .map(|d| d.path().join("ODAFileConverter.exe"))
            .collect();
        paths.sort();
        paths.reverse();
        paths
    } else {
        vec![PathBuf::from(r"C:\Program Files\Inkscape\bin\inkscape.exe")]
    };
    #[cfg(target_os = "linux")]
    let paths = {
        use std::os::unix::fs::PermissionsExt;
        let program = if dwg { "ODAFileConverter" } else { "inkscape" };
        let mut paths: Vec<_> = ["/usr/local/bin", "/usr/bin", "/snap/bin"]
            .into_iter()
            .map(|root| PathBuf::from(root).join(program))
            .collect();
        if dwg {
            let mut versions: Vec<_> = fs::read_dir("/opt")
                .into_iter()
                .flatten()
                .flatten()
                .filter(|entry| {
                    entry
                        .file_name()
                        .to_string_lossy()
                        .starts_with("ODAFileConverter")
                })
                .map(|entry| entry.path().join(program))
                .collect();
            versions.sort();
            paths.extend(versions.into_iter().rev());
        }
        paths.retain(|p| {
            p.metadata()
                .is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
        });
        paths
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos", target_os = "linux")))]
    let paths: Vec<PathBuf> = vec![];
    paths.into_iter().find(|p| p.is_file())
}
#[tauri::command]
pub async fn convert_design(extension: String, bytes: Vec<u8>) -> Result<tauri::ipc::Response> {
    tauri::async_runtime::spawn_blocking(move || {
        if bytes.len() > 32_000_000
            || !matches!(
                extension.as_str(),
                "dwg" | "cdr" | "eps" | "ps" | "wmf" | "emf"
            )
        {
            return Err("Unsupported conversion".into());
        }
        let dwg = extension == "dwg";
        let exe = executable(dwg).ok_or(if dwg {
            "Install ODA File Converter locally or supply a DXF."
        } else {
            "Install Inkscape locally with the required import filters or supply SVG or PDF."
        })?;
        let dir = tempfile::tempdir().map_err(err)?;
        let input = dir.path().join("input");
        let output = dir.path().join("output");
        fs::create_dir(&input).map_err(err)?;
        fs::create_dir(&output).map_err(err)?;
        let file = input.join(format!("art.{extension}"));
        fs::write(&file, bytes).map_err(err)?;
        let result = output.join(if dwg { "art.dxf" } else { "art.svg" });
        let mut cmd = Command::new(exe);
        if dwg {
            cmd.arg(&input)
                .arg(&output)
                .args(["ACAD2013", "DXF", "0", "1", "*.dwg"]);
        } else {
            cmd.arg(&file)
                .arg("--export-plain-svg")
                .arg("--export-text-to-path")
                .arg(format!("--export-filename={}", result.display()));
        }
        let mut child = cmd
            .current_dir(dir.path())
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(err)?;
        let start = Instant::now();
        loop {
            if let Some(exit) = child.try_wait().map_err(err)? {
                if !exit.success() {
                    return Err(
                        "The local converter rejected this file. Export to SVG or DXF.".into(),
                    );
                }
                break;
            }
            if start.elapsed() > Duration::from_secs(60) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("Local conversion timed out".into());
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        let meta = result
            .symlink_metadata()
            .map_err(|_| "No compatible output. Check installed filters or export manually.")?;
        if !meta.is_file() || meta.len() > 100_000_000 {
            return Err("Invalid or oversized conversion".into());
        }
        Ok(tauri::ipc::Response::new(fs::read(result).map_err(err)?))
    })
    .await
    .map_err(err)?
}
