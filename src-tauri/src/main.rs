#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod convert;
mod job;
#[cfg(any(target_os = "linux", test))]
mod linux;
mod safety;
mod updates;
use argon2::{password_hash::SaltString, Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use rand_core::OsRng;
use rusqlite::{Connection, OptionalExtension};
use serde_json::{json, Value};
use std::sync::atomic::Ordering::SeqCst;
use std::{
    io::Write,
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{Manager, State};
type Result<T> = std::result::Result<T, String>;
struct Db(Mutex<Connection>);
fn err(e: impl ToString) -> String {
    e.to_string()
}
fn read_db(db: &Db, k: &str) -> Result<Option<String>> {
    db.0.lock()
        .map_err(err)?
        .query_row("SELECT value FROM local WHERE key=?1", [k], |r| r.get(0))
        .optional()
        .map_err(err)
}
fn write_db(db: &Db, k: &str, v: &str) -> Result<()> {
    db.0.lock()
        .map_err(err)?
        .execute("INSERT OR REPLACE INTO local VALUES (?1,?2)", [k, v])
        .map_err(err)?;
    Ok(())
}
#[tauri::command]
fn load(db: State<Db>, key: String) -> Result<Option<String>> {
    if key.starts_with('_') {
        return Err("Private setting".into());
    }
    read_db(&db, &key)
}
#[tauri::command]
fn store(db: State<Db>, key: String, value: String) -> Result<()> {
    if key.starts_with('_') {
        return Err("Private setting".into());
    }
    write_db(&db, &key, &value)
}
fn hash(pass: &str) -> Result<String> {
    Argon2::default()
        .hash_password(pass.as_bytes(), &SaltString::generate(&mut OsRng))
        .map(|h| h.to_string())
        .map_err(err)
}
#[tauri::command]
fn unlock(db: State<Db>, password: String, new_password: Option<String>) -> Result<()> {
    let s = read_db(&db, "_password")?.ok_or("Password unavailable")?;
    Argon2::default()
        .verify_password(password.as_bytes(), &PasswordHash::new(&s).map_err(err)?)
        .map_err(|_| "Incorrect password")?;
    if let Some(p) = new_password {
        if p.len() < 4 {
            return Err("Use at least four characters".into());
        }
        write_db(&db, "_password", &hash(&p)?)?
    }
    Ok(())
}
struct Session {
    port: Box<dyn serialport::SerialPort>,
    card: u64,
    width: u64,
    height: u64,
}
#[derive(Default)]
struct Link(Mutex<Option<Session>>);
#[tauri::command]
fn ports() -> Result<Vec<Value>> {
    #[cfg(target_os = "linux")]
    {
        linux::ports()
    }
    #[cfg(not(target_os = "linux"))]
    {
        Ok(serial_candidates(
            serialport::available_ports().map_err(err)?,
        ))
    }
}
#[cfg(any(not(target_os = "linux"), test))]
fn serial_candidates(list: Vec<serialport::SerialPortInfo>) -> Vec<Value> {
    let mut rows = Vec::new();
    for p in list {
        // macOS presents both dial-in and callout devices for each interface.
        if p.port_name.starts_with("/dev/tty.") {
            continue;
        }
        match p.port_type{
            serialport::SerialPortType::UsbPort(u)=>rows.push(json!({"path":p.port_name,"vendor":format!("{:04x}:{:04x}",u.vid,u.pid),"serial":u.serial_number,"product":u.product})),
            _ if ["/dev/cu.usbserial","/dev/cu.usbmodem","/dev/cu.wchusbserial"].iter().any(|prefix|p.port_name.starts_with(prefix))=>rows.push(json!({"path":p.port_name,"product":"USB serial • identity unavailable","vendor":null,"serial":null})),
            _=>{}
        }
    }
    rows.sort_by_key(|r| r["path"].to_string());
    rows
}
fn inventory() -> Result<Value> {
    use nusb::MaybeFuture;
    // Only inspect descriptors already supplied by the OS. Never open an endpoint.
    let mut devices = vec![];
    let mut hubs = 0;
    let mut error = None;
    match nusb::list_devices().wait() {
        Ok(list) => {
            for dev in list {
                if dev.class() == 9 {
                    hubs += 1;
                    continue;
                }
                devices.push(json!({"name":dev.product_string().unwrap_or("USB device"),"vendor":format!("{:04x}:{:04x}",dev.vendor_id(),dev.product_id()),"id":format!("{:?}",dev.id())}));
            }
        }
        Err(e) => error = Some(e.to_string()),
    }
    devices.sort_by_key(|d| d["id"].to_string());
    Ok(json!({"ports":ports()?,"devices":devices,"hubs":hubs,"error":error}))
}
#[tauri::command]
async fn usb_inventory() -> Result<Value> {
    tauri::async_runtime::spawn_blocking(inventory)
        .await
        .map_err(err)?
}
// Ruida USB serial uses a bit permutation with a model-specific mask. No UDP checksum.
fn flip(x: u8) -> u8 {
    (x & 126) | ((x & 1) << 7) | (x >> 7)
}
fn encode(x: u8) -> u8 {
    (flip(x) ^ 0x88).wrapping_add(1)
}
fn decode(x: u8) -> u8 {
    flip(x.wrapping_sub(1) ^ 0x88)
}
fn parse(b: [u8; 9], reg: u16) -> Result<u64> {
    let v = b.map(decode);
    if v[..4] != [0xda, 1, (reg >> 7) as u8, (reg & 127) as u8] || v[4..].iter().any(|n| *n > 127) {
        return Err(format!("Unrecognised Ruida response at {reg:04X}"));
    }
    Ok(v[4..].iter().fold(0, |a, n| (a << 7) | *n as u64))
}
fn query(port: &mut dyn serialport::SerialPort, reg: u16, raw: &mut Vec<Value>) -> Result<u64> {
    let tx = [0xda, 0, (reg >> 7) as u8, (reg & 127) as u8].map(encode);
    let mut rx = [0u8; 9];
    let t = Instant::now();
    port.write_all(&tx).map_err(err)?;
    port.flush().map_err(err)?;
    port.read_exact(&mut rx)
        .map_err(|e| format!("USB read {reg:04X} failed • {e}"))?;
    let value = parse(rx, reg)?;
    raw.push(json!({"register":format!("{reg:04X}"),"tx":tx,"rx":rx,"decoded":rx.map(decode),"us":t.elapsed().as_micros(),"value":value}));
    Ok(value)
}
#[tauri::command]
fn disconnect(link: State<Link>, safety: State<safety::Safety>) -> Result<()> {
    if safety.active.load(SeqCst) || safety.monitoring.load(SeqCst) {
        return Err("Stop motion first".into());
    }
    link.0.lock().map_err(err)?.take();
    *safety.last_frame.lock().map_err(err)? = None;
    *safety.reduced.lock().map_err(err)? = None;
    Ok(())
}
const LIVE: &[(u16, &str)] = &[
    (0x200, "Status bits"),
    (0x221, "X position · µm"),
    (0x231, "Y position · µm"),
];
const EXTRA: &[(u16, &str)] = &[
    (0x201, "Powered · s"),
    (0x202, "Processing · s"),
    (0x203, "Jobs"),
    (0x205, "Documents"),
    (0x206, "Flash size · raw"),
    (0x207, "Flash free · raw"),
    (0x208, "Previous job · raw"),
    (0x211, "Laser on · raw"),
    (0x223, "X travel · m"),
    (0x233, "Y travel · m"),
    (0x241, "Z position · µm"),
    (0x251, "U position · µm"),
    (2, "Laser flags"),
    (3, "Machine definition"),
    (4, "I/O enable mask"),
    (5, "Travel speed · µm/s"),
    (0x0c, "Home speed · µm/s"),
    (0x11, "Laser frequency · raw"),
    (0x12, "Laser minimum · raw"),
    (0x13, "Laser maximum · raw"),
    (0x20, "X control flags"),
    (0x21, "X precision · raw"),
    (0x23, "X speed limit · raw"),
    (0x25, "X acceleration · raw"),
    (0x2b, "X backlash · raw"),
    (0x30, "Y control flags"),
    (0x31, "Y precision · raw"),
    (0x33, "Y speed limit · raw"),
    (0x35, "Y acceleration · raw"),
    (0x3b, "Y backlash · raw"),
];
#[tauri::command]
async fn sample(app: tauri::AppHandle, path: Option<String>, extended: bool) -> Result<Value> {
    tauri::async_runtime::spawn_blocking(move || {
 let control=app.state::<safety::Safety>();
 if control.active.load(SeqCst){return Err("Motion in progress".into())}
 let link=app.state::<Link>();let mut guard=link.0.lock().map_err(err)?;
 let start=Instant::now();let mut raw=vec![];
 if let Some(name)=path{
 if app.state::<updates::Installing>().0.load(SeqCst){return Err("An update is in progress".into())}
 if control.monitoring.load(SeqCst){return Err("A job is active".into())}
 *control.last_frame.lock().map_err(err)?=None;
 guard.take();
 let port_info=ports()?.into_iter().find(|p|p["path"]==name).ok_or("Select an attached USB port")?;
 if port_info["access"] == false { return Err(format!("Your account needs read and write access to {name}.")); }
 let mut port=serialport::new(name,115200).timeout(Duration::from_millis(500)).open().map_err(err)?;
 port.clear(serialport::ClearBuffer::Input).map_err(err)?;
 let card=query(&mut *port,0x2fe,&mut raw)?;
 let width=query(&mut *port,0x26,&mut raw)?;let height=query(&mut *port,0x36,&mut raw)?;
 if card==0||!(10_000..=4_000_000).contains(&width)||!(10_000..=4_000_000).contains(&height){return Err("Invalid controller identity or range".into())}
 *guard=Some(Session{port,card,width,height});
 }
 let s=guard.as_mut().ok_or("USB disconnected")?;
 let mut fields=json!({"Card ID":format!("{:08X}",s.card),"X range · mm":s.width as f64/1000.0,"Y range · mm":s.height as f64/1000.0});
 for &(addr,label) in LIVE.iter().chain(if extended{EXTRA}else{&[]}){
 if extended&&control.stopped.load(SeqCst){return Err("Stop latched".into())}
 match query(&mut *s.port,addr,&mut raw){Ok(n)=>fields[label]=json!(n),Err(e)=>{safety::latch(&app,"USB monitoring failed. Check the physical machine.");let _=safety::interrupt(&mut *s.port);guard.take();let _=write_db(&app.state::<Db>(),"_stopped","1");return Err(e)}}}
 if control.monitoring.load(SeqCst){
 *control.heartbeat.lock().map_err(err)?=Some(Instant::now());
 if fields["Status bits"]==2{control.monitoring.store(false,SeqCst);control.paused.store(false,SeqCst)}
 }
 Ok(json!({"fields":fields,"raw":raw,"ms":start.elapsed().as_secs_f64()*1000.}))
 }).await.map_err(err)?
}
#[tauri::command]
async fn panel(
    link: State<'_, Link>,
    guard: State<'_, safety::Safety>,
    command: String,
    confirm: String,
    verify: Option<safety::Verify>,
) -> Result<()> {
    if guard.active.load(SeqCst) {
        return Err("Use STOP to interrupt a transfer or frame".into());
    }
    if !guard.monitoring.load(SeqCst) {
        return Err("Only a running DarkBurn job may be paused or resumed".into());
    }
    if command == "Resume" {
        if !guard.paused.load(SeqCst) {
            return Err("No paused job".into());
        }
        safety::verify(&guard, verify.as_ref().ok_or("Review checks first")?, false)?;
    }
    let mut g = link.0.lock().map_err(err)?;
    let s = g.as_mut().ok_or("Disconnected")?;
    let code = match command.as_str() {
        "Pause" => 2,
        "Resume" if confirm == "RESUME" => 3,

        _ => return Err("Confirm the selected panel job".into()),
    };
    if code != 1 && s.card != 0x65106510 && s.card != 0x65006500 {
        return Err("Unverified Ruida card. Use the machine panel.".into());
    }
    if code == 3 {
        safety::ensure(&guard, verify.ok_or("Missing safety review")?.epoch)?;
    }
    s.port.write_all(&[0xd8, code].map(encode)).map_err(err)?;
    s.port.flush().map_err(err)?;
    guard.paused.store(code == 2, SeqCst);
    Ok(())
}
fn main() {
    tauri::Builder::default().manage(updates::Installing::default()).plugin(tauri_plugin_updater::Builder::new().build()).plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_fs::init()).manage(Link::default())
 .setup(|app| {
 let dir=app.path().app_data_dir()?;std::fs::create_dir_all(&dir)?;
 let conn=Connection::open(dir.join("studio.sqlite"))?;
 conn.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS local(key TEXT PRIMARY KEY,value TEXT NOT NULL);")?;
 let db=Db(Mutex::new(conn));if read_db(&db,"_password")?.is_none(){write_db(&db,"_password",&hash("4321")?)?}let safety=safety::Safety::default();
 safety.stopped.store(read_db(&db,"_stopped")?.as_deref()==Some("1"),SeqCst);
 if let Some(l)=read_db(&db,"_limits")?{*safety.limits.lock().unwrap()=serde_json::from_str(&l)?}
 app.manage(safety);app.manage(db);
 let menu=tauri::menu::Menu::default(app.handle())?;
 let laser=tauri::menu::Submenu::new(app,"Laser",true)?;
 laser.append(&tauri::menu::MenuItem::with_id(app,"emergency","STOP via USB",true,Some("F12"))?)?;
 menu.append(&laser)?;app.set_menu(menu)?;
 app.on_menu_event(|a,event|if event.id().as_ref()=="emergency"{let h=a.clone();std::thread::spawn(move||{let _=safety::stop_now(&h,"F12 software stop");});});
 Ok(())
 }).on_window_event(|w,ev|{
    if let tauri::WindowEvent::CloseRequested{api,..}=ev {
        if w.state::<updates::Installing>().0.load(SeqCst) {api.prevent_close();return;}
        let safety=w.state::<safety::Safety>();
        if safety.active.load(SeqCst)||safety.monitoring.load(SeqCst){
            api.prevent_close();let h=w.app_handle().clone();
            std::thread::spawn(move||{let _=safety::stop_now(&h,"Window close requested during motion");});
        }
    }
 }).invoke_handler(tauri::generate_handler![updates::check_release,updates::install_release,usb_inventory,convert::convert_design,safety::frame,safety::emergency_stop,safety::reset_stop,safety::set_safety,safety::safety_state,job::rd_file,job::run_job,load,store,unlock,ports,sample,disconnect,panel])
 .run(tauri::generate_context!()).expect("DarkBurn failed to launch");
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn passive_inventory() {
        let info = inventory().unwrap();
        println!("USB diagnostic • {}", info);
        assert!(info["ports"].is_array());
        assert!(info["devices"].is_array());
    }
    #[test]
    fn callout_fallback() {
        let list = [
            "/dev/cu.Bluetooth-Incoming-Port",
            "/dev/cu.debug-console",
            "/dev/cu.usbserial-FT1",
            "/dev/tty.usbserial-FT1",
            "/dev/cu.wchusbserial123",
        ]
        .into_iter()
        .map(|p| serialport::SerialPortInfo {
            port_name: p.into(),
            port_type: serialport::SerialPortType::Unknown,
        })
        .collect();
        let rows = serial_candidates(list);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0]["path"], "/dev/cu.usbserial-FT1")
    }
    #[test]
    fn codec() {
        for n in 0..=255 {
            assert_eq!(decode(encode(n)), n)
        }
        assert_eq!(encode(0), 0x89)
    }
    #[test]
    fn address() {
        let msg = [0xda, 1, 4, 0x21, 0, 0, 0, 1, 1].map(encode);
        assert_eq!(parse(msg, 0x221).unwrap(), 129);
        assert!(parse(msg, 0x231).is_err());
        assert!(parse([0; 9], 0x221).is_err())
    }
    #[test]
    fn storage() {
        let db = Db(Mutex::new(Connection::open_in_memory().unwrap()));
        db.0.lock()
            .unwrap()
            .execute_batch("CREATE TABLE local(key TEXT PRIMARY KEY,value TEXT)")
            .unwrap();
        write_db(&db, "x", "1").unwrap();
        write_db(&db, "x", "2").unwrap();
        assert_eq!(read_db(&db, "x").unwrap().unwrap(), "2")
    }
}
