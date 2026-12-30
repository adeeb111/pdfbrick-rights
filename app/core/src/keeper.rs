//! Keeps the server running: starts it, asks it whether it is well, starts it again with growing pauses when it stops,
//! and says in plain words why it is not running.

use crate::home::Home;
use crate::node::{start, words, Server};
use crate::{backups, win};
use serde::Serialize;
use std::collections::VecDeque;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "lowercase", tag = "is", content = "why")]
pub enum State { Stopped, Starting, Running, /** it runs, but says itself that something is wrong */ Unwell(String), /** it stopped and is started again soon */ Again, /** and why */ Failed(String) }

struct Inner { want: bool, nudged: bool, busy: bool, state: State }
struct Shared { inner: Mutex<Inner>, turn: Condvar }
impl Shared {
    fn lock(&self) -> MutexGuard<'_, Inner> { self.inner.lock().unwrap_or_else(|e| e.into_inner()) }
    fn say(&self, s: State) { self.lock().state = s; }
    fn wanted(&self) -> bool { self.lock().want }
    /// Waits, but no longer than until someone presses Try again or wants it stopped.
    fn pause(&self, long: Duration) {
        let end = Instant::now() + long;
        let mut i = self.lock();
        while i.want && !i.nudged {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() { break; }
            i = self.turn.wait_timeout(i, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        i.nudged = false;
    }
}

#[derive(Clone)]
pub struct Keeper(Arc<Shared>);

/// Tries that end within this time count as failed.
const QUICK: Duration = Duration::from_secs(60);
fn pause_after(failures: u32) -> Duration { Duration::from_secs([1, 2, 5, 15, 30, 60][(failures as usize).min(5)]) }
/// After this many in a row a person has to know.
const SEVERAL: u32 = 3;

impl Keeper {
    pub fn new(home: Home, server: Server) -> Keeper {
        let k = Keeper(Arc::new(Shared { inner: Mutex::new(Inner { want: false, nudged: false, busy: false, state: State::Stopped }), turn: Condvar::new() }));
        let s = k.0.clone();
        std::thread::spawn(move || keep(&s, &home, &server));
        k
    }
    pub fn state(&self) -> State { self.0.lock().state.clone() }
    /// Starts it, or tries again at once when it is waiting.
    pub fn run(&self) { let mut i = self.0.lock(); i.want = true; i.nudged = true; self.0.turn.notify_all(); }
    /// Comes back when it is gone and its files are free.
    pub fn stop(&self) -> Result<(), String> {
        let mut i = self.0.lock();
        i.want = false;
        self.0.turn.notify_all();
        let end = Instant::now() + Duration::from_secs(40);
        while i.busy {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() { return Err("The server does not stop. Restart the PC and try again.".into()); }
            i = self.0.turn.wait_timeout(i, left).unwrap_or_else(|e| e.into_inner()).0;
        }
        Ok(())
    }
}

fn keep(s: &Shared, home: &Home, server: &Server) {
    let mut failures = 0;
    loop {
        {
            let mut i = s.lock();
            i.busy = false;
            if !i.want { i.state = State::Stopped; failures = 0; }
            s.turn.notify_all();
            while !i.want { i = s.turn.wait(i).unwrap_or_else(|e| e.into_inner()); }
            i.busy = true; i.nudged = false;
        }
        if let Err(why) = ready(home, server) { s.say(State::Failed(why)); s.pause(Duration::from_secs(10)); continue; }
        if failures < SEVERAL { s.say(State::Starting); }
        let begun = Instant::now();
        let end = once(s, home, server);
        if !s.wanted() { continue; }
        failures = if begun.elapsed() < QUICK { failures + 1 } else { 1 };
        let why = end.err().unwrap_or_else(|| "The server stopped and did not say why.".into());
        s.say(if failures >= SEVERAL { State::Failed(why) } else { State::Again });
        s.pause(pause_after(failures - 1));
    }
}

/// What would make it fail for sure, said better than the server can. A data folder that is gone must never be begun
/// anew: an empty server looks well, and opens nothing.
fn ready(home: &Home, server: &Server) -> Result<(), String> {
    if !home.has_server() { return Err(format!("The server's data is not in {}. Bring the folder back, or put a backup back.", home.data().display())); }
    let at = SocketAddr::from((Ipv4Addr::LOCALHOST, server.port));
    let taken = format!("Another program on this PC uses port {}, which the server needs. Close that program, or restart the PC.", server.port);
    if TcpStream::connect_timeout(&at, Duration::from_millis(250)).is_ok() { return Err(taken); }
    match TcpListener::bind(at) {
        Ok(_) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => Err(format!("Windows keeps port {}, which the server needs, for another program. Restart the PC.", server.port)),
        Err(_) => Err(taken),
    }
}

/// Runs it once, until it stops, hangs, or is no longer wanted. The error is why, in the server's own words.
fn once(s: &Shared, home: &Home, server: &Server) -> Result<(), String> {
    let settings = home.settings()?;
    let set = settings.backup.as_ref().map(|b| backups::env(home, b)).unwrap_or_default();
    let mut c = server.command(home, &home.data(), &[], &set);
    c.stdin(Stdio::null());
    let (mut child, job) = start(c)?;
    let log = Arc::new(Mutex::new(Log::open(home.log(), MOST_LOG)));
    write(&log, "--- started");
    let last = Arc::new(Mutex::new(VecDeque::new()));
    let readers = [child.stdout.take().map(|o| listen(o, log.clone(), None)), child.stderr.take().map(|o| listen(o, log.clone(), Some(last.clone())))];
    let (mut asked, mut well, mut missed) = (Instant::now(), false, 0);
    let mut hung = false;
    while s.wanted() {
        if child.try_wait().map_err(|e| e.to_string())?.is_some() { break; }
        if asked.elapsed() >= Duration::from_millis(if well { 15_000 } else { 400 }) {
            match health(server.port) {
                Some(true) => { missed = 0; well = true; s.say(State::Running); }
                Some(false) => { missed = 0; well = true; s.say(State::Unwell("The server cannot write its data. Is the disk full?".into())); }
                None if well => missed += 1,
                None => {}
            }
            /* (it answers nobody any more: a minute, so that a PC that just woke up is not misjudged) */
            if missed >= 4 { hung = true; break; }
            asked = Instant::now();
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    /* (also what it had started itself, such as a backup) */
    let gone = job.end();
    let _ = child.wait();
    if gone { for r in readers.into_iter().flatten() { let _ = r.join(); } }
    write(&log, "--- stopped");
    if hung { return Err("The server did not answer any more.".into()); }
    let last = last.lock().unwrap_or_else(|e| e.into_inner());
    match words(last.iter().map(String::as_str)) { Some(w) => Err(w), None => Ok(()) }
}

/// Asks the server itself: well, not well, or no answer.
pub fn health(port: u16) -> Option<bool> {
    let limit = Duration::from_secs(5);
    let mut c = TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, port)), limit).ok()?;
    c.set_read_timeout(Some(limit)).ok()?; c.set_write_timeout(Some(limit)).ok()?;
    c.write_all(format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n").as_bytes()).ok()?;
    let mut line = String::new();
    BufReader::new(c.take(1024)).read_line(&mut line).ok()?;
    match line.split(' ').nth(1)? { "200" => Some(true), "503" => Some(false), _ => None }
}

const MOST_LOG: u64 = 1024 * 1024;
/// server.log, and the one before it: together never more than twice the limit.
struct Log { path: PathBuf, file: Option<fs::File>, size: u64, most: u64 }
impl Log {
    fn open(path: PathBuf, most: u64) -> Log {
        let file = fs::OpenOptions::new().create(true).append(true).open(&path).ok();
        let size = file.as_ref().and_then(|f| f.metadata().ok()).map_or(0, |m| m.len());
        Log { path, file, size, most }
    }
    fn line(&mut self, l: &str) {
        let l = format!("{} {l}\n", win::clock());
        if self.size + l.len() as u64 > self.most {
            self.file = None;
            let _ = fs::rename(&self.path, self.path.with_extension("old.log"));
            /* (one that cannot be moved away, because it is being read, is begun anew) */
            self.file = fs::File::create(&self.path).ok(); self.size = 0;
        }
        if let Some(f) = &mut self.file { if f.write_all(l.as_bytes()).is_ok() { self.size += l.len() as u64; } }
    }
}
fn write(log: &Mutex<Log>, l: &str) { log.lock().unwrap_or_else(|e| e.into_inner()).line(l); }

fn listen(from: impl Read + Send + 'static, log: Arc<Mutex<Log>>, last: Option<Arc<Mutex<VecDeque<String>>>>) -> std::thread::JoinHandle<()> {
    std::thread::spawn(move || {
        let mut from = BufReader::new(from);
        let mut buf = Vec::new();
        /* (a line without an end is cut, so it cannot fill the memory) */
        while matches!({ buf.clear(); (&mut from).take(8192).read_until(b'\n', &mut buf) }, Ok(n) if n > 0) {
            let l = String::from_utf8_lossy(&buf).trim_end().to_string();
            write(&log, &l);
            if let Some(last) = &last { let mut k = last.lock().unwrap_or_else(|e| e.into_inner()); if k.len() == 20 { k.pop_front(); } k.push_back(l); }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn the_log_never_grows_past_its_limit() {
        let d = win::tests::folder("log");
        let mut l = Log::open(d.join("server.log"), 1000);
        for i in 0..200 { l.line(&format!("line {i}")); }
        let (new, old) = (fs::read_to_string(d.join("server.log")).unwrap(), fs::read_to_string(d.join("server.old.log")).unwrap());
        assert!(new.len() <= 1000 && old.len() <= 1000 && new.ends_with("line 199\n"));
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn the_pauses_grow_and_stop_growing() {
        let p: Vec<_> = (0..9).map(|n| pause_after(n).as_secs()).collect();
        assert!(p.windows(2).all(|w| w[0] <= w[1])); assert_eq!(p[8], 60);
    }
}
