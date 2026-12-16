use super::*;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering::SeqCst};
use tauri::Emitter;
#[derive(Clone, Serialize, Deserialize, Default, PartialEq)]
pub struct Limits {
    pub edge: f64,
    pub radius: f64,
    pub speed: f64,
    pub power: f64,
    pub zones: Vec<[f64; 4]>,
    pub profile: String,
}
#[derive(Default)]
pub struct Safety {
    pub stopped: AtomicBool,
    pub epoch: AtomicU64,
    pub active: AtomicBool,
    pub monitoring: AtomicBool,
    pub paused: AtomicBool,
    pub heartbeat: Mutex<Option<Instant>>,
    pub last_frame: Mutex<Option<(Instant, String)>>,
    pub limits: Mutex<Limits>,
    pub reduced: Mutex<Option<(String, Instant)>>,
}
impl Limits {
    pub fn valid(&self) -> bool {
        (0.1..=500.).contains(&self.radius)
            && (0.1..=500.).contains(&self.edge)
            && (0.01..=1250.).contains(&self.speed)
            && (0.01..=100.).contains(&self.power)
            && self.zones.len() <= 64
            && self
                .zones
                .iter()
                .all(|z| z.iter().all(|n| n.is_finite() && *n >= 0.) && z[2] > 0. && z[3] > 0.)
            && !self.profile.is_empty()
    }
    pub fn check(&self, a: [f64; 2], b: [f64; 2], size: [f64; 2]) -> Result<()> {
        for k in 0..2 {
            if !size[k].is_finite()
                || ![a[k], b[k]]
                    .iter()
                    .all(|v| v.is_finite() && *v >= self.edge && *v <= size[k] - self.edge)
            {
                return Err("Head path violates the bed clearance".into());
            }
        }
        for z in &self.zones {
            let mut lo: f64 = 0.;
            let mut hi: f64 = 1.;
            for k in 0..2 {
                let start = z[k] - self.radius;
                let end = z[k] + z[k + 2] + self.radius;
                let delta = b[k] - a[k];
                if delta.abs() < 1e-10 {
                    if a[k] < start || a[k] > end {
                        lo = 2.;
                        break;
                    }
                } else {
                    let u = (start - a[k]) / delta;
                    let v = (end - a[k]) / delta;
                    lo = lo.max(u.min(v));
                    hi = hi.min(u.max(v))
                }
            }
            if lo <= hi {
                return Err("Head or travel path crosses a fixture exclusion zone".into());
            }
        }
        Ok(())
    }
}
#[tauri::command]
pub fn safety_state(guard: State<Safety>) -> Result<Value> {
    let limits = guard.limits.lock().map_err(err)?.clone();
    Ok(
        json!({"limits":limits,"stopped":guard.stopped.load(SeqCst),"epoch":guard.epoch.load(SeqCst)}),
    )
}
#[tauri::command]
pub fn set_safety(
    guard: State<Safety>,
    db: State<Db>,
    mode: String,
    password: String,
    limits: Limits,
) -> Result<()> {
    if guard.active.load(SeqCst) || guard.monitoring.load(SeqCst) {
        return Err("Stop motion before editing safeguards".into());
    }
    if !["All checks", "Review", "Custom"].contains(&mode.as_str()) {
        return Err("Unknown safety preset".into());
    }
    let mut current = guard.limits.lock().map_err(err)?;
    if mode != "All checks" || *current != limits {
        unlock(db.clone(), password, None)?;
        if *current != limits {
            if !limits.valid() {
                return Err("Complete the machine limits and fixture sizes".into());
            }
            write_db(
                &db,
                "_limits",
                &serde_json::to_string(&limits).map_err(err)?,
            )?;
            *current = limits;
        }
    }
    *guard.reduced.lock().map_err(err)? = if mode == "All checks" {
        None
    } else {
        Some((mode, Instant::now()))
    };
    Ok(())
}
pub fn interrupt(port: &mut dyn serialport::SerialPort) -> Result<()> {
    let _ = port.clear(serialport::ClearBuffer::Output);
    port.write_all(&[0xd8, 1].map(encode)).map_err(err)?;
    port.flush().map_err(err)
}
pub fn latch(app: &tauri::AppHandle, reason: &str) {
    let safety = app.state::<Safety>();
    safety.stopped.store(true, SeqCst);
    safety.monitoring.store(false, SeqCst);
    safety.paused.store(false, SeqCst);
    if let Ok(mut f) = safety.last_frame.lock() {
        *f = None
    }
    safety.epoch.fetch_add(1, SeqCst);
    if let Ok(mut m) = safety.reduced.lock() {
        *m = None
    }
    let _ = app.emit("safety-stop", reason);
    crate::activity::log(
        crate::activity::Level::Err,
        "Safety",
        reason,
        "Software stop latched",
    );
}
pub fn stop_now(app: &tauri::AppHandle, reason: &str) -> Result<()> {
    latch(app, reason);
    let link = app.state::<Link>();
    let mut port = link.0.lock().map_err(err)?;
    let result = if let Some(s) = port.as_mut() {
        interrupt(&mut *s.port)
    } else {
        Err("No USB connection. Physical stop required if moving.".into())
    };
    drop(port);
    match &result {
        Ok(()) => crate::activity::log(
            crate::activity::Level::Warn,
            "Safety",
            "Stop request written",
            "Physical motion unverified",
        ),
        Err(e) => crate::activity::log(
            crate::activity::Level::Err,
            "Safety",
            "Stop request failed",
            e,
        ),
    }
    let _ = write_db(&app.state::<Db>(), "_stopped", "1");
    result
}
#[tauri::command]
pub async fn emergency_stop(app: tauri::AppHandle) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || stop_now(&app, "Software stop requested"))
        .await
        .map_err(err)?
}
#[tauri::command]
pub fn reset_stop(
    guard: State<Safety>,
    link: State<Link>,
    db: State<Db>,
    confirm: String,
) -> Result<u64> {
    if confirm != "RESET" || guard.active.load(SeqCst) {
        return Err("Motion is not cleared".into());
    }
    let epoch = guard.epoch.load(SeqCst);
    if let Some(s) = link.0.lock().map_err(err)?.as_mut() {
        let mut raw = vec![];
        if query(&mut *s.port, 0x200, &mut raw)? & !2 != 0 {
            return Err("Controller is not confirmed idle".into());
        }
    }
    if guard.epoch.load(SeqCst) != epoch {
        return Err("Stop pending".into());
    }
    guard.stopped.store(false, SeqCst);
    write_db(&db, "_stopped", "0")?;
    if guard.epoch.load(SeqCst) != epoch {
        guard.stopped.store(true, SeqCst);
        write_db(&db, "_stopped", "1")?;
        return Err("Stop pending".into());
    }
    Ok(epoch)
}
pub fn ensure(g: &Safety, epoch: u64) -> Result<()> {
    if g.stopped.load(SeqCst) || g.epoch.load(SeqCst) != epoch {
        return Err("Stop latched or previous request expired".into());
    }
    Ok(())
}
#[derive(Deserialize)]
pub struct Verify {
    pub epoch: u64,
    pub profile: String,
    pub mode: String,
    pub checklist: bool,
    pub framed: bool,
}
pub fn verify(g: &Safety, v: &Verify, job: bool) -> Result<Limits> {
    ensure(g, v.epoch)?;
    let l = g.limits.lock().map_err(err)?.clone();
    if !l.valid() || l.profile != v.profile || !v.checklist {
        return Err("Confirm machine limits and physical checks".into());
    }
    if v.mode != "All checks"
        && !g
            .reduced
            .lock()
            .map_err(err)?
            .as_ref()
            .is_some_and(|(m, t)| m == &v.mode && t.elapsed() < Duration::from_secs(600))
    {
        return Err("Override expired. Recheck safety settings.".into());
    }
    if job && v.mode == "All checks" && !v.framed {
        return Err("Confirm physical framing first".into());
    }
    Ok(l)
}
pub fn watchdog(app: tauri::AppHandle, epoch: u64) {
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(200));
        let control = app.state::<Safety>();
        if !control.monitoring.load(SeqCst) || ensure(&control, epoch).is_err() {
            break;
        }
        let stale = control
            .heartbeat
            .lock()
            .map(|t| t.is_none_or(|v| v.elapsed() > Duration::from_secs(3)))
            .unwrap_or(true);
        if stale && control.monitoring.load(SeqCst) {
            let _ = stop_now(
                &app,
                "No fresh USB readings. Check the physical emergency stop.",
            );
            break;
        }
    });
}
pub fn read_head(s: &mut Session, size: [f64; 2], right: bool, bottom: bool) -> Result<[f64; 2]> {
    if !matches!(s.card, 0x65006500 | 0x65106510)
        || size != [s.width as f64 / 1000., s.height as f64 / 1000.]
    {
        return Err("Unverified controller or bed mismatch".into());
    }
    let mut raw = vec![];
    let mut read = |r| query(&mut *s.port, r, &mut raw);
    if read(0x2fe)? != s.card
        || read(0x26)? != s.width
        || read(0x36)? != s.height
        || read(0x200)? & !2 != 0
    {
        return Err("Machine busy, unfamiliar status or changed profile".into());
    }
    let x = read(0x221)? as f64 / 1000.;
    let y = read(0x231)? as f64 / 1000.;
    Ok([
        if right { size[0] - x } else { x },
        if bottom { size[1] - y } else { y },
    ])
}
pub fn rapid(x: f64, y: f64) -> [u8; 13] {
    let mut b = [0u8; 13];
    b[0] = 0xd9;
    b[1] = 0x10;
    for (k, n) in [x, y].iter().enumerate() {
        let v = (n * 1000.).round() as u64;
        for j in 0..5 {
            b[3 + k * 5 + j] = ((v >> (7 * (4 - j))) & 127) as u8
        }
    }
    b.map(encode)
}
#[derive(Deserialize)]
pub struct Frame {
    points: Vec<[f64; 2]>,
    size: [f64; 2],
    right: bool,
    bottom: bool,
}
#[tauri::command]
pub async fn frame(
    app: tauri::AppHandle,
    request: Frame,
    verify: Verify,
    confirm: String,
) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || {
        let g = app.state::<Safety>();
        let link = app.state::<Link>();
        if confirm != "FRAME"
            || !(4..=512).contains(&request.points.len())
            || request.points.first() != request.points.last()
        {
            return Err("Invalid frame".into());
        }
        let limits = self::verify(&g, &verify, false)?;
        if g.monitoring.load(SeqCst) || g.active.swap(true, SeqCst) {
            return Err("Motion already in progress".into());
        }
        let mut moved = false;
        *g.last_frame.lock().map_err(err)? = None;
        let result = (|| {
            let mut lock = link.0.lock().map_err(err)?;
            let s = lock.as_mut().ok_or("No controller")?;
            let size = request.size;
            let mut prev = read_head(s, size, request.right, request.bottom)?;
            for &target in &request.points {
                limits.check(prev, target, size)?;
                prev = target
            }
            for pt in &request.points {
                ensure(&g, verify.epoch)?;
                let x = if request.right {
                    size[0] - pt[0]
                } else {
                    pt[0]
                };
                let y = if request.bottom {
                    size[1] - pt[1]
                } else {
                    pt[1]
                };
                moved = true;
                s.port.write_all(&rapid(x, y)).map_err(err)?;
                s.port.flush().map_err(err)?;
                let t = Instant::now();
                loop {
                    std::thread::sleep(Duration::from_millis(60));
                    ensure(&g, verify.epoch)?;
                    let mut raw = vec![];
                    let mut read = |r| query(&mut *s.port, r, &mut raw);
                    let status = read(0x200)?;
                    if status & !0x01000002 != 0 {
                        return Err("Unexpected status during framing".into());
                    }
                    let xx = read(0x221)? as f64 / 1000.;
                    let yy = read(0x231)? as f64 / 1000.;
                    let now = [
                        if request.right { size[0] - xx } else { xx },
                        if request.bottom { size[1] - yy } else { yy },
                    ];
                    limits.check(now, now, size)?;
                    if (xx - x).abs() < 0.2 && (yy - y).abs() < 0.2 && status & 0x01000000 == 0 {
                        break;
                    }
                    if t.elapsed() > Duration::from_secs(20) {
                        return Err("Frame move timed out".into());
                    }
                }
            }
            Ok(())
        })();
        if result.is_ok() && !g.stopped.load(SeqCst) {
            *g.last_frame.lock().map_err(err)? = Some((Instant::now(), verify.profile));
        }
        if moved && result.is_err() {
            let _ = stop_now(&app, "Framing interrupted. Check the machine.");
        }
        g.active.store(false, SeqCst);
        result
    })
    .await
    .map_err(err)?
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixture_clearance() {
        let l = Limits {
            edge: 2.,
            radius: 5.,
            zones: vec![[30., 20., 10., 10.]],
            ..Default::default()
        };
        let size = [100., 100.];
        assert!(l.check([4., 5.], [50., 14.], size).is_ok());
        assert!(l.check([4., 15.], [60., 15.], size).is_err());
        assert!(l.check([5., 5.], [80., 80.], size).is_err());
        assert!(l.check([4., 5.], [1., 90.], size).is_err());
        assert!(l.check([4., f64::NAN], [40., 12.], size).is_err())
    }
    #[test]
    fn no_light() {
        let b = rapid(200., 50.).map(decode);
        assert_eq!(&b[..3], &[0xd9, 0x10, 0]);
        assert!(b[3..].iter().all(|n| *n < 128))
    }
    #[test]
    fn stale_requests() {
        let g = Safety::default();
        assert!(ensure(&g, 0).is_ok());
        g.stopped.store(true, SeqCst);
        assert!(ensure(&g, 0).is_err());
        g.epoch.store(1, SeqCst);
        g.stopped.store(false, SeqCst);
        assert!(ensure(&g, 0).is_err());
        assert!(ensure(&g, 1).is_ok())
    }
}
