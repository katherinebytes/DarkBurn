//! Passive OS enumeration. No endpoint opens, driver changes or control-line toggles.
use super::*;
use std::collections::VecDeque;
use std::sync::LazyLock;

#[derive(Default)]
struct History {
    events: VecDeque<Value>,
    readings: VecDeque<Value>,
    scan: Option<Value>,
    ok: u64,
    failed: u64,
    retries: u64,
}
static HISTORY: LazyLock<Mutex<History>> = LazyLock::new(Default::default);
fn stamp() -> u64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_millis() as u64
}
fn append(queue: &mut VecDeque<Value>, mut event: Value) {
    if queue.len() >= 256 {
        queue.pop_front();
    }
    event["ts"] = json!(stamp());
    queue.push_back(event);
}
pub fn log(stage: &str, level: &str, message: impl ToString, data: Value) {
    let message = message.to_string();
    // Packet-level successes stay in the short-lived technical trace.
    if stage != "Read" || level == "error" {
        let severity = match level {
            _ if data["fault"] == "Cancelled" => activity::Level::Info,
            _ if data["phase"] == "Snapshot" && data["fault"] == "Silent" => activity::Level::Warn,
            "error" => activity::Level::Err,
            "warning" | "retry" => activity::Level::Warn,
            _ => activity::Level::Info,
        };
        let detail = if stage == "Read" {
            format!(
                "Attempt {} · {} ms limit · {} µs elapsed · {} bytes received",
                data["attempt"],
                data["timeoutMs"],
                data["us"],
                data["rx"].as_array().map_or(0, Vec::len)
            )
        } else {
            String::new()
        };
        activity::log(
            severity,
            if matches!(stage, "Read" | "Identify") {
                "Ruida"
            } else {
                "USB"
            },
            &format!("{stage} · {message}"),
            &detail,
        );
    }
    let mut history = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
    if level == "retry" {
        history.retries += 1;
    }
    if stage == "Read" {
        if level == "error" {
            history.failed += 1;
        } else {
            history.ok += 1;
        }
    }
    let live = stage == "Read" && level == "ok" && data["phase"] == "Monitor";
    let queue = if live {
        &mut history.readings
    } else {
        &mut history.events
    };
    append(
        queue,
        json!({"stage":stage,"level":level,"message":message.to_string(),"data":data}),
    );
}

#[tauri::command]
pub fn usb_trace(clear: bool) -> Value {
    let mut h = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
    if clear {
        *h = History {
            scan: h.scan.take(),
            ..Default::default()
        };
    }
    json!({"platform":std::env::consts::OS,"arch":std::env::consts::ARCH,"version":env!("CARGO_PKG_VERSION"),
        "events":h.events,"monitor":h.readings,"ok":h.ok,"failed":h.failed,"retries":h.retries,"inventory":h.scan})
}

#[cfg(any(windows, test))]
fn registry_port(device: &str, port: &str) -> bool {
    let device = device.to_ascii_lowercase();
    [r"\device\usbser", r"\device\vcp"].iter().any(|prefix| {
        device
            .strip_prefix(prefix)
            .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
    }) && port.strip_prefix("COM").is_some_and(|n| {
        !n.starts_with('0') && n.parse::<u16>().is_ok() && n.bytes().all(|b| b.is_ascii_digit())
    })
}
#[cfg(windows)]
fn supplement(rows: &mut Vec<Value>) -> std::io::Result<()> {
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    let key = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"HARDWARE\DEVICEMAP\SERIALCOMM")?;
    for (dev, _) in key.enum_values().flatten() {
        let Ok(path) = key.get_value::<String, _>(&dev) else {
            continue;
        };
        if registry_port(&dev, &path) && !rows.iter().any(|row| row["path"] == path) {
            rows.push(json!({"path":path,"product":"USB serial · identity unavailable","driver":dev,"source":"SERIALCOMM"}));
        }
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn supplement(rows: &mut Vec<Value>) -> std::io::Result<()> {
    use std::os::unix::fs::FileTypeExt;
    let files = std::fs::read_dir("/dev")?
        .flatten()
        .filter(|f| f.file_type().is_ok_and(|t| t.is_char_device()))
        .map(|f| serialport::SerialPortInfo {
            port_name: f.path().display().to_string(),
            port_type: serialport::SerialPortType::Unknown,
        })
        .collect();
    for mut row in serial_candidates(files) {
        if !rows.iter().any(|r| r["path"] == row["path"]) {
            row["source"] = json!("devfs");
            rows.push(row);
        }
    }
    Ok(())
}

#[cfg(any(target_os = "macos", test))]
fn mac_stats(s: &str) -> Vec<Value> {
    let mut name = None;
    let mut rows = vec![];
    for line in s.lines() {
        if let Some((_, label)) = line.split_once("+-o ") {
            name = label.split_whitespace().next();
        }
        if !line.contains("\"port-statistics\" = ") {
            continue;
        }
        let count = |key: &str| {
            line.split_once(&format!("\"kPortStat{key}Count\"="))
                .and_then(|(_, v)| {
                    v.split(|c: char| !c.is_ascii_digit())
                        .next()?
                        .parse::<u64>()
                        .ok()
                })
        };
        if let (Some(port), Some(connects)) = (name, count("Connect")) {
            rows.push(json!({"port":port,"connects":connects,"addressFailures":count("AddressFailure"),
                "enumerationFailures":count("EnumerationFailure"),"overCurrent":count("OverCurrent")}));
        }
    }
    rows.sort_by_key(|r| r["port"].to_string());
    rows
}

fn enumerate(warnings: &mut Vec<String>) -> Vec<Value> {
    #[cfg(target_os = "linux")]
    let mut rows = linux::ports(warnings).unwrap_or_else(|e| {
        warnings.push(e);
        vec![]
    });
    #[cfg(not(target_os = "linux"))]
    let mut rows = {
        let mut rows = match serialport::available_ports() {
            Ok(list) => serial_candidates(list),
            Err(e) => {
                warnings.push(format!("Serial discovery failed • {e}"));
                vec![]
            }
        };
        for row in &mut rows {
            row["source"] = json!(if cfg!(windows) { "SetupAPI" } else { "IOKit" });
        }
        if let Err(e) = supplement(&mut rows) {
            if e.kind() != std::io::ErrorKind::NotFound {
                warnings.push(format!("Serial fallback unavailable • {e}"));
            }
        }
        rows
    };
    rows.sort_by_key(|p| p["path"].to_string());
    rows.dedup_by(|a, b| a["path"] == b["path"]);
    rows
}

pub fn inventory() -> Result<Value> {
    use nusb::MaybeFuture;
    let mut warnings = vec![];
    let mut devices = vec![];
    let mut hubs = 0;
    let mut error = None;
    match nusb::list_devices().wait() {
        Ok(list) => {
            for d in list {
                if d.class() == 9 {
                    hubs += 1;
                    continue;
                }
                let interfaces:Vec<_>=d.interfaces().map(|i|json!({"number":i.interface_number(),"class":i.class(),"subclass":i.subclass(),"protocol":i.protocol()})).collect();
                #[cfg(windows)]
                let driver = d.driver();
                #[cfg(not(windows))]
                let driver = None::<&str>;
                devices.push(json!({"id":format!("{:?}",d.id()),"name":d.product_string().unwrap_or("USB device"),
              "manufacturer":d.manufacturer_string(),"bus":d.bus_id(),"address":d.device_address(),"ports":d.port_chain(),
              "speed":d.speed().map(|s|format!("{s:?}")),"class":d.class(),"driver":driver,"interfaces":interfaces,
              "vendor":format!("{:04x}:{:04x}",d.vendor_id(),d.product_id())}));
            }
        }
        Err(e) => error = Some(e.to_string()),
    }
    devices.sort_by_key(|d| d["id"].to_string());
    let ports = enumerate(&mut warnings);
    #[cfg(target_os = "macos")]
    let counters = match std::process::Command::new("/usr/sbin/ioreg")
        .args(["-r", "-c", "AppleUSBHostPort", "-lw0"])
        .output()
    {
        Ok(out) if out.status.success() => mac_stats(&String::from_utf8_lossy(&out.stdout)),
        _ => {
            warnings.push("USB host counters unavailable".into());
            vec![]
        }
    };
    #[cfg(not(target_os = "macos"))]
    let counters = Vec::<Value>::new();
    let scan = json!({"devices":devices,"ports":ports,"hubs":hubs,"warnings":warnings,"error":error,"counters":counters,"platform":std::env::consts::OS});
    let mut h = HISTORY.lock().unwrap_or_else(|e| e.into_inner());
    if h.scan.as_ref() != Some(&scan) {
        let changes = diff(h.scan.as_ref(), &scan);
        let level = if error.is_some() || !warnings.is_empty() {
            "warning"
        } else {
            "info"
        };
        let mut details = warnings.clone();
        details.extend(error.iter().cloned());
        activity::log(
            if error.is_some() {
                activity::Level::Err
            } else if !warnings.is_empty() {
                activity::Level::Warn
            } else {
                activity::Level::Info
            },
            "USB",
            &format!(
                "Scan · {} devices · {} serial ports · {hubs} hubs",
                devices.len(),
                ports.len()
            ),
            &details.join(" · "),
        );
        append(
            &mut h.events,
            json!({"stage":"Scan","level":level,"message":format!("{} USB · {} serial · {hubs} hubs",devices.len(),ports.len()),"data":changes}),
        );
        h.scan = Some(scan.clone());
    }
    Ok(scan)
}

fn diff(previous: Option<&Value>, scan: &Value) -> Value {
    let mut data =
        json!({"error":scan["error"],"warnings":scan["warnings"],"initial":previous.is_none()});
    let old = previous.unwrap_or(&Value::Null);
    for key in ["ports", "devices", "counters"] {
        let items = |a: &Value, b: &Value| {
            a[key]
                .as_array()
                .into_iter()
                .flatten()
                .filter(|row| !b[key].as_array().is_some_and(|list| list.contains(row)))
                .cloned()
                .collect::<Vec<_>>()
        };
        data[key] = json!({"added":items(scan,old),"removed":items(old,scan)});
    }
    data
}

#[tauri::command]
pub fn ports() -> Vec<Value> {
    enumerate(&mut vec![])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn windows_usb_only() {
        assert!(registry_port(r"\Device\USBSER000", "COM11"));
        assert!(registry_port(r"\Device\VCP0", "COM3"));
        for d in [r"\Device\Serial0", r"\Device\BthModem0", r"\Device\VCPX"] {
            assert!(!registry_port(d, "COM3"));
        }
        for p in ["COM", "COM0", "LPT1", "COM1/.."] {
            assert!(!registry_port(r"\Device\VCP0", p));
        }
    }
    #[test]
    fn host_failures_without_serial() {
        let rows = mac_stats(
            r#"+-o port1@10  <class USB>
        "port-statistics" = {"kPortStatConnectCount"=3,"kPortStatAddressFailureCount"=2,"kPortStatEnumerationFailureCount"=1}
+-o port2@11  <class USB>
        "port-statistics" = {"kPortStatConnectCount"=0}"#,
        );
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["addressFailures"], 2);
        assert!(rows[1]["addressFailures"].is_null());
        assert_eq!(rows[0]["enumerationFailures"], 1);
    }
    #[test]
    fn replaces_same_name_and_caps_events() {
        let prior = json!({"ports":[{"path":"COM3","serial":"abc"}]});
        let now = json!({"ports":[{"path":"COM3","serial":"def"}]});
        let delta = diff(Some(&prior), &now);
        assert_eq!(delta["ports"]["removed"][0]["serial"], "abc");
        assert_eq!(delta["ports"]["added"][0]["serial"], "def");
        let mut q = VecDeque::new();
        for i in 0..300 {
            append(&mut q, json!({"n":i}));
        }
        assert_eq!(q.len(), 256);
        assert_eq!(q[0]["n"], 44);
    }
}
