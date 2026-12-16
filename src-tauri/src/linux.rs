//! Read Linux USB serial metadata without opening a tty or pulsing its control lines.
use serde_json::{json, Value};
use std::{fs, path::Path};

fn usb_tty(name: &str) -> bool {
    ["ttyUSB", "ttyACM"].iter().any(|prefix| {
        name.strip_prefix(prefix)
            .is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
    })
}

fn attribute(dir: &Path, key: &str) -> Option<String> {
    let text = fs::read_to_string(dir.join(key)).ok()?;
    let value = text.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

fn describe(path: &Path, parent: &Path, writable: bool) -> Value {
    // ACM and USB serial adapters have different interface nesting depths.
    let identity = parent.ancestors().find_map(|dir| {
        let vid = u16::from_str_radix(&attribute(dir, "idVendor")?, 16).ok()?;
        let pid = u16::from_str_radix(&attribute(dir, "idProduct")?, 16).ok()?;
        Some((dir, format!("{vid:04x}:{pid:04x}")))
    });
    let get = |key| identity.as_ref().and_then(|(dir, _)| attribute(dir, key));
    json!({
        "path": path,
        "product": get("product").or_else(|| get("manufacturer")),
        "serial": get("serial"),
        "address": get("devnum"),
        "vendor": identity.as_ref().map(|(_, id)| id),
        "access": writable,
        "source": if identity.is_some() {"sysfs"} else {"devfs"},
        "driver":parent.ancestors().find_map(|d|fs::read_link(d.join("driver")).ok()?.file_name()?.to_str().map(String::from)),
        "bus":get("busnum"),
    })
}

#[cfg(target_os = "linux")]
pub fn ports(warnings: &mut Vec<String>) -> Result<Vec<Value>, String> {
    use rustix::fs::{access, Access};
    use std::os::unix::fs::FileTypeExt;
    let mut rows = vec![];
    let terminals =
        fs::read_dir("/dev").map_err(|e| format!("Cannot list Linux serial devices • {e}"))?;
    for entry in terminals.flatten() {
        let name = entry.file_name();
        if !usb_tty(&name.to_string_lossy()) {
            continue;
        }
        let path = Path::new("/dev").join(&name);
        if !fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_char_device()) {
            continue;
        }
        let parent = Path::new("/sys/class/tty")
            .join(&name)
            .join("device")
            .canonicalize()
            .unwrap_or_else(|e| {
                warnings.push(format!("{} • missing sysfs metadata • {e}", path.display()));
                path.clone()
            });
        let writable = access(&path, Access::READ_OK | Access::WRITE_OK).is_ok();
        rows.push(describe(&path, &parent, writable));
    }
    rows.sort_by_key(|r| r["path"].to_string());
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_usb_serial_names() {
        for ok in ["ttyACM0", "ttyUSB12"] {
            assert!(usb_tty(ok));
        }
        for other in [
            "ttyUSB",
            "tty0",
            "ttyS0",
            "rfcomm1",
            "ttyACM1x",
            "ttyUSB0/../tty1",
        ] {
            assert!(!usb_tty(other));
        }
    }
    #[test]
    fn read_usb_ancestor_and_report_access() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path();
        let path = Path::new("/dev/ttyUSB2");
        let parent = dir.join("interface-1.0").join("ttyUSB2");
        fs::create_dir_all(&parent).unwrap();
        let partial = describe(path, &parent, false);
        assert!(partial["vendor"].is_null());
        assert_eq!(partial["access"], false);
        for (k, v) in [
            ("idVendor", "0403\n"),
            ("idProduct", "6001"),
            ("serial", "AB12\n"),
            ("product", "USB Serial"),
            ("devnum", "17"),
        ] {
            fs::write(dir.join(k), v).unwrap();
        }
        let full = describe(path, &parent, true);
        assert_eq!(full["vendor"], "0403:6001");
        assert_eq!(full["serial"], "AB12");
        assert_eq!(full["address"], "17");
        assert_eq!(full["access"], true);
    }
}
