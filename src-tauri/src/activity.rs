//! Local application events. Only the writer thread touches the log table.
//! Serial I/O never waits for a database write or a webview callback.
use super::*;
use serde::{Deserialize, Serialize};
use std::{
    collections::VecDeque,
    path::PathBuf,
    sync::{
        atomic::AtomicU64,
        mpsc::{self, SyncSender},
        OnceLock,
    },
};

const LIMIT: usize = 2000;
#[derive(Serialize, Deserialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "UPPERCASE")]
pub enum Level {
    Err,
    Warn,
    Info,
}
use Level::Info;

#[derive(Serialize, Deserialize, Clone, Debug)]
struct Entry {
    id: u64,
    ts: u64,
    session: u64,
    level: Level,
    source: String,
    message: String,
    detail: String,
}
struct Journal {
    rows: VecDeque<Entry>,
    session: u64,
    next: u64,
    cleared: u64,
    problem: Option<String>,
}
enum WriteOp {
    Add(Entry),
    Clear(u64, SyncSender<Result<()>>),
    Flush(SyncSender<()>),
}
struct Activity {
    journal: Mutex<Journal>,
    writer: SyncSender<WriteOp>,
    dropped: AtomicU64,
}
static LOG: OnceLock<Activity> = OnceLock::new();
fn now() -> u64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_millis() as u64
}

// Never persist arbitrary IPC arguments, serial payloads or credentials.
fn clean(text: &str, limit: usize) -> String {
    let mut s: String = text
        .chars()
        .take(limit)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let lower = s.to_ascii_lowercase();
    if [
        "password ",
        "passphrase",
        "api_key",
        "access_token",
        "password=",
        "password:",
        "\"password\"",
        "newpassword",
        "bearer ",
        "authorization:",
        "token=",
        "secret=",
        "data:image/",
        "-----begin ",
    ]
    .iter()
    .any(|v| lower.contains(v))
    {
        return "[sensitive details omitted]".into();
    }
    if let Some(home) = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }) {
        let h = home.to_string_lossy();
        if h.len() > 1 {
            s = s.replace(h.as_ref(), "~");
        }
    }
    s
}
fn prepare(db: &mut Connection) -> Result<VecDeque<Entry>> {
    let tx = db.transaction().map_err(err)?;
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS event_log(id INTEGER PRIMARY KEY, entry TEXT NOT NULL)",
    )
    .map_err(err)?;
    let old: Option<String> = tx
        .query_row("SELECT value FROM local WHERE key='logs'", [], |row| {
            row.get(0)
        })
        .optional()
        .map_err(err)?;
    if let Some(text) = old {
        if let Ok(legacy) = serde_json::from_str::<Vec<String>>(&text) {
            for (i, line) in legacy.iter().take(500).rev().enumerate() {
                // Keep the original locale-formatted timestamp in the message.
                let entry = Entry {
                    id: 1 + i as u64,
                    ts: 0,
                    session: 0,
                    level: Info,
                    source: "Legacy".into(),
                    message: clean(line, 768),
                    detail: String::new(),
                };
                tx.execute(
                    "INSERT OR IGNORE INTO event_log VALUES (?1,?2)",
                    (entry.id, serde_json::to_string(&entry).map_err(err)?),
                )
                .map_err(err)?;
            }
            tx.execute("DELETE FROM local WHERE key='logs'", [])
                .map_err(err)?;
        }
    }
    tx.commit().map_err(err)?;
    let mut stmt = db
        .prepare("SELECT entry FROM event_log ORDER BY id DESC LIMIT ?1")
        .map_err(err)?;
    let rows = stmt
        .query_map([LIMIT], |r| r.get::<_, String>(0))
        .map_err(err)?;
    rows.map(|s| serde_json::from_str(&s.map_err(err)?).map_err(err))
        .collect()
}
fn persist(db: &mut Connection, op: WriteOp) -> Result<()> {
    match op {
        WriteOp::Add(row) => {
            let tx = db.transaction().map_err(err)?;
            tx.execute(
                "INSERT INTO event_log VALUES (?1,?2)",
                (row.id, serde_json::to_string(&row).map_err(err)?),
            )
            .map_err(err)?;
            tx.execute(
                "DELETE FROM event_log WHERE id<=?1",
                [row.id.saturating_sub(LIMIT as u64)],
            )
            .map_err(err)?;
            tx.commit().map_err(err)?;
        }
        WriteOp::Clear(id, done) => {
            let result = db
                .execute("DELETE FROM event_log WHERE id<=?1", [id])
                .map(|_| ())
                .map_err(err);
            let _ = done.send(result.clone());
            result?;
        }
        WriteOp::Flush(done) => {
            let _ = done.send(());
        }
    }
    Ok(())
}
impl Journal {
    fn new(rows: VecDeque<Entry>, problem: Option<String>) -> Self {
        let next = rows.front().map_or(1, |row| row.id + 1);
        Self {
            rows,
            session: now(),
            next,
            cleared: 0,
            problem,
        }
    }
    fn append(&mut self, level: Level, source: &str, message: &str, detail: &str) -> Entry {
        let row = Entry {
            id: self.next,
            ts: now(),
            session: self.session,
            level,
            source: clean(source, 40),
            message: clean(message, 768),
            detail: clean(detail, 1536),
        };
        self.next += 1;
        self.rows.push_front(row.clone());
        self.rows.truncate(LIMIT);
        row
    }
}
pub fn init(path: PathBuf) {
    let mut db = Connection::open(path).map_err(err);
    let (rows, problem) = match db.as_mut().map_err(|e| e.clone()).and_then(prepare) {
        Ok(rows) => (rows, None),
        Err(e) => {
            db = Err(e.clone());
            (VecDeque::new(), Some(e))
        }
    };
    let (writer, rx) = mpsc::sync_channel(512);
    if LOG
        .set(Activity {
            journal: Mutex::new(Journal::new(rows, problem)),
            writer,
            dropped: AtomicU64::new(0),
        })
        .is_err()
    {
        return;
    }
    if let Ok(mut db) = db {
        std::thread::spawn(move || {
            for op in rx {
                if let Err(e) = persist(&mut db, op) {
                    if let Some(log) = LOG.get() {
                        log.journal
                            .lock()
                            .unwrap_or_else(|e| e.into_inner())
                            .problem = Some(e);
                    }
                }
            }
        });
    }
    log(
        Info,
        "App",
        "DarkBurn started",
        &format!(
            "{} · {} · {}",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH
        ),
    );
}
pub fn log(level: Level, source: &str, message: &str, detail: &str) {
    let Some(log) = LOG.get() else { return };
    let mut journal = log.journal.lock().unwrap_or_else(|e| e.into_inner());
    let row = journal.append(level, source, message, detail);
    if log.writer.try_send(WriteOp::Add(row)).is_err() {
        log.dropped.fetch_add(1, SeqCst);
    }
}
pub fn flush() {
    if let Some(log) = LOG.get() {
        let (tx, rx) = mpsc::sync_channel(1);
        if log.writer.try_send(WriteOp::Flush(tx)).is_ok() {
            let _ = rx.recv_timeout(Duration::from_millis(750));
        }
    }
}

#[tauri::command]
pub fn record_log(level: Level, source: String, message: String, detail: String) {
    log(level, &source, &message, &detail);
}
#[tauri::command]
pub fn read_logs(after: u64) -> Result<Value> {
    let log = LOG.get().ok_or("Log unavailable")?;
    let (events, session, cleared, problem) = {
        let j = log.journal.lock().map_err(err)?;
        let events = j
            .rows
            .iter()
            .take_while(|r| r.id > after)
            .cloned()
            .collect::<Vec<_>>();
        (events, j.session, j.cleared, j.problem.clone())
    };
    Ok(
        json!({"events":events,"session":session,"cleared":cleared,"problem":problem,"unsaved":log.dropped.load(SeqCst),"limit":LIMIT}),
    )
}
#[tauri::command]
pub async fn clear_logs(through: u64) -> Result<()> {
    tauri::async_runtime::spawn_blocking(move || clear(through))
        .await
        .map_err(err)?
}
fn clear(through: u64) -> Result<()> {
    let log = LOG.get().ok_or("Log unavailable")?;
    let id = through.min(log.journal.lock().map_err(err)?.next - 1);
    let (tx, rx) = mpsc::sync_channel(1);
    log.writer
        .try_send(WriteOp::Clear(id, tx))
        .map_err(|_| "Log storage unavailable. Try again.")?;
    rx.recv().map_err(err)??;
    let mut j = log.journal.lock().map_err(err)?;
    j.cleared = j.cleared.max(id);
    j.rows.retain(|r| r.id > id);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use Level::Warn;
    fn setup() -> Connection {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch("CREATE TABLE local(key TEXT PRIMARY KEY,value TEXT)")
            .unwrap();
        db
    }
    #[test]
    fn old_logs_migrate_once() {
        let mut db = setup();
        db.execute(
            "INSERT INTO local VALUES ('logs',?1)",
            [r#"["newest","oldest"]"#],
        )
        .unwrap();
        let rows = prepare(&mut db).unwrap();
        assert_eq!(rows[0].message, "newest");
        assert_eq!(rows[1].session, 0);
        assert_eq!(prepare(&mut db).unwrap().len(), 2);
    }
    #[test]
    fn bounded_and_clear_does_not_remove_new_arrivals() {
        let mut db = setup();
        let mut j = Journal::new(prepare(&mut db).unwrap(), None);
        for _ in 0..LIMIT + 2 {
            let row = j.append(Warn, "USB", "retry", "attempt 2");
            persist(&mut db, WriteOp::Add(row)).unwrap();
        }
        assert_eq!(j.rows.len(), LIMIT);
        assert_eq!(prepare(&mut db).unwrap().len(), LIMIT);
        let (tx, rx) = mpsc::sync_channel(1);
        persist(&mut db, WriteOp::Clear(LIMIT as u64, tx)).unwrap();
        assert_eq!(rx.recv().unwrap(), Ok(()));
        let reopened = prepare(&mut db).unwrap();
        assert_eq!(reopened.len(), 2);
        assert_eq!(reopened[0].level, Warn);
        assert_eq!(reopened[0].id, LIMIT as u64 + 2);
    }
    #[test]
    fn failed_clear_is_reported() {
        let mut db = setup();
        let (tx, rx) = mpsc::sync_channel(1);
        assert!(persist(&mut db, WriteOp::Clear(17, tx)).is_err());
        assert!(rx.recv().unwrap().is_err());
    }
    #[test]
    fn levels_and_sanitising() {
        for (level, label) in [(Info, "INFO"), (Warn, "WARN"), (Level::Err, "ERR")] {
            assert_eq!(json!(level), label);
        }
        assert!(!clean("Authorization: Bearer secret", 256).contains("secret"));
        assert_eq!(clean("one\ntwo", 30), "one two");
        assert_eq!(clean("é🔥abc", 2), "é🔥");
    }
}
