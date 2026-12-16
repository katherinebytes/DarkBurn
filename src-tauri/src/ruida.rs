//! Only the read-only identification path may repeat a request. In particular,
//! a missing reply during monitoring must never start a new connection.
use super::*;
use std::io::{self, Read};
use std::sync::atomic::AtomicU64;
use usb::log;

#[derive(serde::Deserialize)]
pub struct Probe {
    id: u64,
    port: Value,
    policy: Policy,
}
#[derive(Clone, Copy, serde::Deserialize)]
enum Policy {
    Once,
    Balanced,
    Patient,
}
impl Policy {
    fn windows(self) -> &'static [u64] {
        match self {
            Self::Once => &[500],
            Self::Balanced => &[500, 900, 1500],
            Self::Patient => &[1000, 1800, 2500],
        }
    }
}
static CANCELLED: AtomicU64 = AtomicU64::new(0);
#[tauri::command]
pub fn cancel_identify(id: u64) {
    CANCELLED.store(id, SeqCst);
}

#[derive(Debug, PartialEq)]
enum Fault {
    Cancelled,
    Silent,
    Short,
    Late,
    AckOnly,
    WrongRegister,
    Corrupt,
    Lost(String),
    Write(String),
}
impl Fault {
    fn description(&self) -> String {
        match self {
            Self::Cancelled => "Identification cancelled".into(),
            Self::Silent => "No reply. Check the selected PC port and controller type.".into(),
            Self::Late => "Reply arrived after the deadline. Try Patient timing.".into(),
            Self::Short => "Incomplete Ruida frame. Inspect RX and try Patient timing.".into(),
            Self::AckOnly => "Acknowledgement without register data.".into(),
            Self::WrongRegister => {
                "Reply belongs to a different register. Recheck the connection.".into()
            }
            Self::Corrupt => {
                "Invalid Ruida reply. Verify the selected device and serial protocol.".into()
            }
            Self::Lost(e) => format!("Serial read failed • {e}. Rescan USB."),
            Self::Write(e) => format!("Serial write failed • {e}. Check the port and rescan."),
        }
    }
}
type Reply = std::result::Result<u64, Fault>;
fn receive<P: Read + ?Sized>(
    port: &mut P,
    reg: u16,
    rx: &mut Vec<u8>,
    budget: Duration,
    slice: bool,
    cancelled: &dyn Fn() -> bool,
) -> Reply {
    let start = Instant::now();
    let mut ack = false;
    let mut buf = [0; 9];
    loop {
        if cancelled() {
            return Err(Fault::Cancelled);
        }
        let frame = &rx[usize::from(ack)..];
        if frame.len() == 9 {
            let b: [u8; 9] = frame.try_into().unwrap();
            let d = b.map(decode);
            if d[0..2] == [0xda, 1] && d[2..4] != [(reg >> 7) as u8, (reg & 127) as u8] {
                return Err(Fault::WrongRegister);
            }
            return parse(b, reg).map_err(|_| Fault::Corrupt);
        }
        let timeout = || {
            if rx.is_empty() {
                Fault::Silent
            } else if frame.is_empty() {
                Fault::AckOnly
            } else {
                Fault::Short
            }
        };
        if start.elapsed() >= budget {
            return Err(timeout());
        }
        match port.read(&mut buf[..9 - frame.len()]) {
            Ok(0) => return Err(Fault::Lost("end of stream".into())),
            Ok(n) => {
                rx.extend_from_slice(&buf[..n]);
                // One encoded ACK can precede a full DA 01 frame. Never scan
                // past arbitrary bytes looking for a valid-looking suffix.
                ack = rx[0] == encode(0xcc);
                if let Some(first) = rx.get(usize::from(ack)) {
                    if *first != encode(0xda) {
                        return Err(Fault::Corrupt);
                    }
                }
                if start.elapsed() > budget {
                    return Err(Fault::Late);
                }
            }
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
                ) =>
            {
                if !slice || start.elapsed() >= budget {
                    return Err(timeout());
                }
            }
            Err(e) => return Err(Fault::Lost(e.to_string())),
        }
    }
}
struct ReadContext<'a> {
    phase: &'static str,
    path: &'a str,
    cancelled: &'a dyn Fn() -> bool,
}
impl ReadContext<'_> {
    fn transaction<P: Read + Write + ?Sized>(
        &self,
        port: &mut P,
        reg: u16,
        raw: &mut Vec<Value>,
        attempt: usize,
        ms: u64,
    ) -> Reply {
        if (self.cancelled)() {
            return Err(Fault::Cancelled);
        }
        let start = Instant::now();
        let tx = [0xda, 0, (reg >> 7) as u8, (reg & 127) as u8].map(encode);
        let mut rx = Vec::with_capacity(10);
        // SerialPort writes directly to the OS. A drain/flush on some USB
        // drivers blocks indefinitely on unplug and adds no framing.
        let result = port
            .write_all(&tx)
            .map_err(|e| Fault::Write(e.to_string()))
            .and_then(|_| {
                receive(
                    port,
                    reg,
                    &mut rx,
                    Duration::from_millis(ms),
                    self.phase == "Identify",
                    self.cancelled,
                )
            });
        let decoded: Vec<_> = rx.iter().copied().map(decode).collect();
        let mut data = json!({"phase":self.phase,"port":self.path,"register":format!("{reg:04X}"),"attempt":attempt,
            "timeoutMs":ms,"tx":tx,"rx":rx,"decoded":decoded,"us":start.elapsed().as_micros()});
        let label = format!("{} · {reg:04X}", self.phase);
        match &result {
            Ok(n) => {
                data["value"] = json!(n);
                raw.push(data.clone());
                log("Read", "ok", format!("{label} · {n}"), data);
            }
            Err(f) => {
                data["fault"] = json!(format!("{f:?}"));
                log(
                    "Read",
                    "error",
                    format!("{label} · {}", f.description()),
                    data,
                );
            }
        }
        result
    }

    fn identify<P: Read + Write + ?Sized>(
        &self,
        port: &mut P,
        reg: u16,
        raw: &mut Vec<Value>,
        policy: Policy,
        mut prepare: impl FnMut(&mut P, usize) -> Result<()>,
    ) -> Result<u64> {
        let windows = policy.windows();
        for (i, &ms) in windows.iter().enumerate() {
            if i > 0 {
                log(
                    "Identify",
                    "retry",
                    format!("Retry {reg:04X} · attempt {} of {}", i + 1, windows.len()),
                    json!({"port":self.path,"timeoutMs":ms}),
                );
                prepare(port, i)?;
            }
            match self.transaction(port, reg, raw, i + 1, ms) {
                Ok(n) => return Ok(n),
                Err(Fault::Silent)
                    if matches!(reg, 0x2fe | 0x26 | 0x36) && i + 1 < windows.len() =>
                {
                    continue
                }
                Err(e) => return Err(format!("{reg:04X} · {}", e.description())),
            }
        }
        unreachable!()
    }
}

pub fn query(port: &mut dyn serialport::SerialPort, reg: u16, raw: &mut Vec<Value>) -> Result<u64> {
    ReadContext {
        phase: "Safety",
        path: &port.name().unwrap_or_default(),
        cancelled: &|| false,
    }
    .transaction(port, reg, raw, 1, 500)
    .map_err(|e| format!("{reg:04X} · {}", e.description()))
}
fn validate_port(name: &str, confirmed: &Value, ports: &[Value]) -> Result<()> {
    let current = ports
        .iter()
        .find(|p| p["path"] == name)
        .ok_or("Port disappeared. Rescan and confirm the ZING port.")?;
    if confirmed != current {
        return Err("USB identity changed. Select and confirm the port again.".into());
    }
    if current["access"] == false {
        return Err(format!("Read and write access required for {name}."));
    }
    Ok(())
}
fn backoff(attempt: usize, cancelled: &dyn Fn() -> bool) -> Result<()> {
    for _ in 0..attempt * 6 {
        if cancelled() {
            return Err("Identification cancelled".into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    Ok(())
}
fn transient(kind: serialport::ErrorKind) -> bool {
    // serialport maps Unix EBUSY and Windows sharing/permission
    // failures to NoDevice. Always re-enumerate before another open.
    use io::ErrorKind::*;
    matches!(
        kind,
        serialport::ErrorKind::NoDevice
            | serialport::ErrorKind::Io(Interrupted | WouldBlock | TimedOut | ResourceBusy)
    )
}
fn open(
    name: &str,
    probe: &Probe,
    cancelled: &dyn Fn() -> bool,
) -> Result<Box<dyn serialport::SerialPort>> {
    let attempts = if probe.port["serial"]
        .as_str()
        .is_some_and(|s| !s.trim().is_empty())
    {
        probe.policy.windows().len()
    } else {
        // With no unique identifier, require confirmation for each new handle.
        1
    };
    for i in 0..attempts {
        if i > 0 {
            backoff(i, cancelled)?;
        }
        validate_port(name, &probe.port, &usb::ports())?;
        if cancelled() {
            return Err("Identification cancelled".into());
        }
        let data = json!({"port":name,"attempt":i+1,"baud":115200,"format":"8N1","flow":"None"});
        log(
            "Open",
            "info",
            format!("Opening {name} · attempt {} of {attempts}", i + 1),
            data.clone(),
        );
        match serialport::new(name, 115200)
            .timeout(Duration::from_millis(100))
            .open()
        {
            Ok(port) => {
                validate_port(name, &probe.port, &usb::ports())?;
                let queued = port.bytes_to_read().ok();
                port.clear(serialport::ClearBuffer::Input)
                    .map_err(|e| format!("Could not clear serial input • {e}"))?;
                log(
                    "Open",
                    "ok",
                    "Serial port open · 115200 8N1",
                    json!({"port":name,"discarded":queued}),
                );
                return Ok(port);
            }
            Err(e) => {
                let msg = format!(
                    "{name} • {e} ({:?}). Close other serial apps and check port permissions.",
                    e.kind()
                );
                if i + 1 == attempts || !transient(e.kind()) {
                    return Err(msg);
                }
                log("Open", "retry", msg, data);
            }
        }
    }
    unreachable!()
}
fn probe_session(
    name: &str,
    probe: &Probe,
    raw: &mut Vec<Value>,
    cancelled: &dyn Fn() -> bool,
) -> Result<(Session, Value)> {
    let mut port = open(name, probe, cancelled)?;
    let read = ReadContext {
        phase: "Identify",
        path: name,
        cancelled,
    };
    let mut fetch = |reg| {
        read.identify(&mut *port, reg, raw, probe.policy, |p, i| {
            backoff(i, cancelled)?;
            validate_port(name, &probe.port, &usb::ports())?;
            let waiting = p.bytes_to_read().map_err(err)?;
            if waiting > 0 {
                return Err(format!(
                    "Late reply ({waiting} bytes). Re-identify to avoid stale data."
                ));
            }
            Ok(())
        })
    };
    let card = fetch(0x2fe)?;
    if card == 0 {
        return Err("Invalid controller ID".into());
    }
    let width = fetch(0x26)?;
    let height = fetch(0x36)?;
    if !(10_000..=4_000_000).contains(&width) || !(10_000..=4_000_000).contains(&height) {
        return Err("Invalid controller range".into());
    }
    let mut fields = json!({});
    for &(reg, label) in LIVE {
        fields[label] = json!(fetch(reg)?);
    }
    port.set_timeout(Duration::from_millis(500)).map_err(err)?;
    validate_port(name, &probe.port, &usb::ports())?;
    if cancelled() {
        return Err("Identification cancelled".into());
    }
    Ok((
        Session {
            port,
            card,
            width,
            height,
        },
        fields,
    ))
}

pub fn sample(
    app: &tauri::AppHandle,
    path: Option<String>,
    extended: bool,
    probe: Option<Probe>,
) -> Result<Value> {
    let control = app.state::<safety::Safety>();
    let epoch = control.epoch.load(SeqCst);
    let link = app.state::<Link>();
    let mut guard = link.0.lock().map_err(err)?;
    if control.active.load(SeqCst) {
        return Err("Motion in progress".into());
    }
    let start = Instant::now();
    let mut raw = vec![];
    let mut fields = json!({});
    let mut warning = None;
    if let Some(name) = path {
        if app.state::<updates::Installing>().0.load(SeqCst) {
            return Err("An update is in progress".into());
        }
        if guard.is_some() || control.monitoring.load(SeqCst) {
            return Err("Disconnect first".into());
        }
        let mut probe = probe.ok_or("Confirm the USB port first")?;
        if control.stopped.load(SeqCst) {
            probe.policy = Policy::Once;
        }
        *control.last_frame.lock().map_err(err)? = None;
        let cancelled = || {
            probe.id == 0
                || CANCELLED.load(SeqCst) == probe.id
                || control.epoch.load(SeqCst) != epoch
                || control.active.load(SeqCst)
                || control.monitoring.load(SeqCst)
                || app.state::<updates::Installing>().0.load(SeqCst)
        };
        let result = probe_session(&name, &probe, &mut raw, &cancelled);
        match result {
            Ok((session, values)) => {
                fields = values;
                log(
                    "Identify",
                    "ok",
                    format!("Connected · {name}"),
                    json!({"card":session.card,"width":session.width,"height":session.height,"ms":start.elapsed().as_millis()}),
                );
                *guard = Some(session);
            }
            Err(e) => {
                log(
                    "Identify",
                    if cancelled() { "info" } else { "error" },
                    &e,
                    json!({"port":name,"ms":start.elapsed().as_millis()}),
                );
                return Err(e);
            }
        }
    } else {
        let s = guard.as_mut().ok_or("USB disconnected")?;
        let name = s.port.name().unwrap_or_default();
        let read = ReadContext {
            phase: if extended { "Snapshot" } else { "Monitor" },
            path: &name,
            cancelled: &|| false,
        };
        for &(addr, label) in LIVE.iter().chain(if extended { EXTRA } else { &[] }) {
            let optional = EXTRA.iter().any(|&(r, _)| r == addr);
            if optional
                && (!matches!(fields["Status bits"].as_u64(), Some(0 | 2))
                    || control.stopped.load(SeqCst)
                    || control.active.load(SeqCst)
                    || control.monitoring.load(SeqCst)
                    || control.epoch.load(SeqCst) != epoch)
            {
                warning = Some(
                    "Extra registers skipped while machine controls are busy or stopped."
                        .to_string(),
                );
                break;
            }
            match read.transaction(&mut *s.port, addr, &mut raw, 1, 500) {
                Ok(n) => fields[label] = json!(n),
                Err(Fault::Silent)
                    if optional
                        && !control.monitoring.load(SeqCst)
                        && !control.active.load(SeqCst) =>
                {
                    warning=Some(format!("Partial snapshot · no reply at {addr:04X} ({label}). Remaining optional registers skipped."));
                    break;
                }
                Err(e) => {
                    safety::latch(app, "USB monitoring failed. Check the physical machine.");
                    let stop = safety::interrupt(&mut *s.port);
                    log(
                        "Disconnect",
                        "error",
                        "Lost monitoring · software stop requested",
                        json!({"port":name,"stopWriteError":stop.err()}),
                    );
                    guard.take();
                    let _ = write_db(&app.state::<Db>(), "_stopped", "1");
                    return Err(format!("{addr:04X} · {}", e.description()));
                }
            }
        }
        if control.monitoring.load(SeqCst) {
            *control.heartbeat.lock().map_err(err)? = Some(Instant::now());
            if fields["Status bits"] == 2 {
                control.monitoring.store(false, SeqCst);
                control.paused.store(false, SeqCst)
            }
        }
    }
    let s = guard.as_ref().ok_or("USB disconnected")?;
    fields["Card ID"] = json!(format!("{:08X}", s.card));
    fields["X range · mm"] = json!(s.width as f64 / 1000.);
    fields["Y range · mm"] = json!(s.height as f64 / 1000.);
    Ok(
        json!({"fields":fields,"raw":raw,"warning":warning,"ms":start.elapsed().as_secs_f64()*1000.}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::VecDeque;
    #[derive(Default)]
    struct Fake {
        input: VecDeque<u8>,
        sent: Vec<u8>,
        chunk: usize,
        disconnected: bool,
        delayed: bool,
    }
    impl Write for Fake {
        fn write(&mut self, b: &[u8]) -> io::Result<usize> {
            if self.disconnected {
                return Err(io::ErrorKind::BrokenPipe.into());
            }
            self.sent.extend_from_slice(b);
            Ok(b.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }
    impl Read for Fake {
        fn read(&mut self, b: &mut [u8]) -> io::Result<usize> {
            if self.delayed {
                self.delayed = false;
                return Err(io::ErrorKind::TimedOut.into());
            }
            let n = b.len().min(self.input.len()).min(self.chunk.max(1));
            if n == 0 {
                return Err(io::ErrorKind::TimedOut.into());
            }
            for item in &mut b[..n] {
                *item = self.input.pop_front().unwrap();
            }
            Ok(n)
        }
    }
    fn frame() -> VecDeque<u8> {
        [0xda, 1, 5, 126, 0, 0, 0, 1, 1].map(encode).into()
    }
    fn read() -> ReadContext<'static> {
        ReadContext {
            phase: "Test",
            path: "TEST",
            cancelled: &|| false,
        }
    }
    #[test]
    fn fragmented_frame_with_and_without_ack() {
        for size in 1..=10 {
            for ack in [true, false] {
                let mut port = Fake {
                    input: frame(),
                    chunk: size,
                    delayed: true,
                    ..Default::default()
                };
                if ack {
                    port.input.push_front(encode(0xcc));
                }
                let mut raw = vec![];
                let probe = ReadContext {
                    phase: "Identify",
                    ..read()
                };
                assert_eq!(
                    probe.transaction(&mut port, 0x2fe, &mut raw, 1, 500),
                    Ok(129)
                );
                assert_eq!(port.sent, [0xda, 0, 5, 126].map(encode));
                assert_eq!(raw[0]["rx"].as_array().unwrap().len(), 9 + usize::from(ack));
            }
        }
    }
    #[test]
    fn silent_retry_can_recover() {
        let mut port = Fake::default();
        let mut raw = vec![];
        let n = read()
            .identify(&mut port, 0x2fe, &mut raw, Policy::Balanced, |p, i| {
                assert_eq!(i, 1);
                p.input = frame();
                Ok(())
            })
            .unwrap();
        assert_eq!(n, 129);
        assert_eq!(raw[0]["attempt"], 2);
        assert_eq!(port.sent, [0xda, 0, 5, 126].map(encode).repeat(2));
    }
    #[test]
    fn retry_limits_and_no_live_replay() {
        for (reg, policy, count) in [
            (0x2fe, Policy::Once, 1),
            (0x26, Policy::Balanced, 3),
            (0x36, Policy::Patient, 3),
            (0x200, Policy::Patient, 1),
            (0x221, Policy::Balanced, 1),
        ] {
            let mut port = Fake::default();
            assert!(read()
                .identify(&mut port, reg, &mut vec![], policy, |_, _| Ok(()))
                .is_err());
            assert_eq!(port.sent.len(), 4 * count);
        }
        for phase in ["Monitor", "Snapshot", "Safety"] {
            let mut port = Fake::default();
            assert_eq!(
                ReadContext { phase, ..read() }.transaction(&mut port, 0x200, &mut vec![], 1, 500),
                Err(Fault::Silent)
            );
            assert_eq!(port.sent.len(), 4);
        }
    }
    #[test]
    fn reject_short_ack_noise_and_stale() {
        let mut wrong = frame();
        wrong[3] = encode(1);
        let mut damaged = frame();
        damaged[6] = encode(128);
        let mut garbage = frame();
        garbage.push_front(0);
        let mut short = frame();
        short.truncate(7);
        for (input, expected) in [
            (short, Fault::Short),
            ([encode(0xcc)].into(), Fault::AckOnly),
            (damaged, Fault::Corrupt),
            (garbage, Fault::Corrupt),
            (wrong, Fault::WrongRegister),
        ] {
            let mut port = Fake {
                input,
                ..Default::default()
            };
            let mut raw = vec![];
            let e = read()
                .identify(&mut port, 0x2fe, &mut raw, Policy::Patient, |_, _| {
                    panic!("must not retry")
                })
                .unwrap_err();
            assert!(e.contains(&expected.description()));
            assert!(raw.is_empty());
            assert_eq!(port.sent.len(), 4);
        }
    }
    #[test]
    fn cancellation_and_port_loss() {
        let mut port = Fake::default();
        let cancel = ReadContext {
            cancelled: &|| true,
            ..read()
        };
        assert_eq!(
            cancel.transaction(&mut port, 0x2fe, &mut vec![], 1, 500),
            Err(Fault::Cancelled)
        );
        assert!(port.sent.is_empty());
        assert!(read()
            .identify(&mut port, 0x2fe, &mut vec![], Policy::Balanced, |_, _| Err(
                "Unplugged".into()
            ))
            .is_err());
        assert_eq!(port.sent.len(), 4);
        port.disconnected = true;
        assert!(matches!(
            read().transaction(&mut port, 0x2fe, &mut vec![], 1, 500),
            Err(Fault::Write(_))
        ));
        assert_eq!(
            receive(
                &mut io::empty(),
                0x2fe,
                &mut vec![],
                Duration::from_millis(25),
                false,
                &|| false
            ),
            Err(Fault::Lost("end of stream".into()))
        );
    }
    #[test]
    fn never_follow_path_reuse_or_permissions_change() {
        let row = json!({"path":"COM3","vendor":"0403:6001","serial":"A"});
        assert!(validate_port("COM3", &row, std::slice::from_ref(&row)).is_ok());
        assert!(validate_port("COM3", &row, &[]).is_err());
        let mut changed = row.clone();
        changed["serial"] = json!("B");
        assert!(validate_port("COM3", &row, &[changed]).is_err());
        let blocked = json!({"path":"/dev/ttyUSB0","access":false});
        assert!(validate_port("/dev/ttyUSB0", &blocked, std::slice::from_ref(&blocked)).is_err());
        assert!(!transient(serialport::ErrorKind::Io(
            io::ErrorKind::PermissionDenied
        )));
        assert!(transient(serialport::ErrorKind::Io(
            io::ErrorKind::ResourceBusy
        )));
    }
    #[cfg(unix)]
    #[test]
    fn virtual_serial_pair() {
        let (mut host, mut device) = serialport::TTYPort::pair().unwrap();
        use serialport::SerialPort;
        host.set_timeout(Duration::from_millis(500)).unwrap();
        device.set_timeout(Duration::from_millis(500)).unwrap();
        let controller = std::thread::spawn(move || {
            let mut request = [0; 4];
            device.read_exact(&mut request).unwrap();
            assert_eq!(request, [0xda, 0, 5, 126].map(encode));
            for piece in Vec::from(frame()).chunks(3) {
                device.write_all(piece).unwrap();
                std::thread::sleep(Duration::from_millis(5));
            }
            device
        });
        let result = query(&mut host, 0x2fe, &mut vec![]);
        controller.join().unwrap();
        assert_eq!(result, Ok(129));
    }
}
