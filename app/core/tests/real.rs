//! With the real server, run by the Node in PATH, in folders of its own and on ports of its own.

use rights_core::keeper::{health, Keeper, State};
use rights_core::{backups, putback, Home, Server};
use std::fs;
use std::net::TcpListener;
use std::path::PathBuf;
use std::time::{Duration, Instant};

const PASSWORD: &str = "test-only-password";
const PHRASE: &str = "a long test passphrase";
const SOON: Duration = Duration::from_secs(150);

struct Place { home: Home, server: Server, out: PathBuf }
impl Drop for Place { fn drop(&mut self) { let _ = fs::remove_dir_all(self.home.0.parent().unwrap()); } }

/// (with a space in every path, as "PDFBrick Rights Data" has one)
fn place(name: &str) -> Place {
    let top = std::env::temp_dir().join(format!("rights app {} {name}", std::process::id()));
    let _ = fs::remove_dir_all(&top);
    let (home, out) = (Home(top.join("its home")), top.join("the backups"));
    home.make().unwrap(); fs::create_dir_all(&out).unwrap();
    let node = std::env::split_paths(&std::env::var_os("PATH").unwrap()).map(|p| p.join("node.exe")).find(|p| p.is_file()).expect("these tests need Node in PATH");
    let port = TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap().port();
    Place { home, out, server: Server { node, main: PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../rights.mjs"), port } }
}
impl Place {
    fn admin(&self, name: &str, password: &str) -> Result<String, String> { self.server.run(&self.home, &self.home.data(), &["add-admin", name], &[], Some(password), SOON) }
    fn status(&self) -> serde_json::Value { serde_json::from_str(&self.server.run(&self.home, &self.home.data(), &["status"], &[], None, SOON).unwrap()).unwrap() }
    fn files(&self) -> Vec<PathBuf> { let mut f: Vec<_> = fs::read_dir(&self.out).unwrap().map(|e| e.unwrap().path()).collect(); f.sort(); f }
    fn notes(&self) -> usize { fs::read_dir(&self.home.0).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().starts_with("backup-passphrase")).count() }
}
fn until(k: &Keeper, what: impl Fn(&State) -> bool) -> State {
    let begun = Instant::now();
    loop { let s = k.state(); if what(&s) { return s; } assert!(begun.elapsed() < SOON, "still {s:?}"); std::thread::sleep(Duration::from_millis(50)); }
}

#[test]
fn an_account_is_made_with_any_name_and_no_shell_reads_it() {
    let p = place("account");
    assert!(p.admin("Rosa Lane", "short").unwrap_err().contains("10"));
    let odd = "Ann \"&calc.exe %PATH% ^| $(x)";
    p.admin(odd, PASSWORD).unwrap();
    p.admin("Rosa Lane", "pässwörd & \"more\" 日本").unwrap();
    assert_eq!(p.status()["admins"], 2);
    assert!(p.admin("Rosa Lane", PASSWORD).is_err(), "there is one already");
    assert!(p.admin("nul\0", PASSWORD).is_err());
    assert!(p.admin("Ben", "two lines\nin a password").is_err());
    assert_eq!(p.status()["accounts"], 2);
}

#[test]
fn backup_settings_are_kept_only_when_a_backup_with_them_works() {
    let p = place("settings");
    p.admin("Rosa Lane", PASSWORD).unwrap();
    assert!(backups::now(&p.home, &p.server).is_err());
    assert!(backups::set_up(&p.home, &p.server, p.out.clone(), None).is_err(), "no passphrase yet");
    assert!(backups::set_up(&p.home, &p.server, p.out.clone(), Some("short")).is_err());
    assert!(backups::set_up(&p.home, &p.server, p.out.join("not there"), Some(PHRASE)).is_err());
    for near in [p.home.0.clone(), p.home.data(), p.home.0.parent().unwrap().to_path_buf()] { assert!(backups::set_up(&p.home, &p.server, near, Some(PHRASE)).unwrap_err().contains("another folder")); }
    assert_eq!((p.home.settings().unwrap().backup, p.notes()), (None, 0));

    let first = backups::set_up(&p.home, &p.server, p.out.clone(), Some(PHRASE)).unwrap();
    assert_eq!((p.files().len(), backups::passphrase(&p.home).unwrap()), (1, PHRASE.to_string()));
    assert!(p.status()["lastBackup"].as_u64().unwrap() > 0);

    /* the server's own check fails: the settings from before stay, with their passphrase */
    let (keys, away) = (p.home.data().join("keys.json"), p.home.0.join("away")); fs::rename(&keys, &away).unwrap();
    let other = p.out.parent().unwrap().join("others"); fs::create_dir(&other).unwrap();
    assert!(backups::set_up(&p.home, &p.server, other.clone(), Some("another long passphrase")).unwrap_err().contains("keys.json"));
    fs::rename(&away, &keys).unwrap();
    assert_eq!((p.home.settings().unwrap().backup, p.notes()), (Some(first), 1));

    /* another folder, the same passphrase */
    backups::set_up(&p.home, &p.server, other.clone(), None).unwrap();
    assert_eq!((fs::read_dir(&other).unwrap().count(), backups::passphrase(&p.home).unwrap()), (1, PHRASE.to_string()));
}

#[test]
fn a_backup_is_put_back_and_what_was_there_is_kept() {
    let p = place("back");
    p.admin("Rosa Lane", PASSWORD).unwrap();
    backups::set_up(&p.home, &p.server, p.out.clone(), Some(PHRASE)).unwrap();
    p.admin("Ben", PASSWORD).unwrap();
    let file = p.files()[0].clone();
    let k = Keeper::new(p.home.clone(), p.server.clone());
    k.run(); until(&k, |s| *s == State::Running);

    /* what cannot be right changes nothing and does not even stop the server */
    let never = || -> Result<(), String> { panic!("the server was stopped") };
    assert!(putback::put_back(&p.home, &p.server, &file, "a wrong test passphrase", never).unwrap_err().contains("wrong"));
    let junk = p.out.join("junk.bak"); fs::write(&junk, "not a backup").unwrap();
    assert!(putback::put_back(&p.home, &p.server, &junk, PHRASE, never).unwrap_err().contains("not a PDFBrick Rights backup"));
    assert_eq!((k.state(), p.status()["accounts"].as_u64()), (State::Running, Some(2)));

    let old = putback::put_back(&p.home, &p.server, &file, PHRASE, || k.stop()).unwrap().unwrap();
    assert_eq!(k.state(), State::Stopped);
    assert_eq!(p.status()["accounts"], 1);
    assert!(old.join("rights.db").is_file() && old.join("keys.json").is_file());
    k.run(); until(&k, |s| *s == State::Running);
    k.stop().unwrap();

    /* on another PC, where there is nothing yet */
    let q = place("back elsewhere");
    assert_eq!(putback::put_back(&q.home, &q.server, &file, PHRASE, || Ok(())).unwrap(), None);
    assert_eq!(q.status()["admins"], 1);
}

#[test]
fn the_server_is_kept_running_and_stops_with_all_it_started() {
    let p = place("keeper");
    let k = Keeper::new(p.home.clone(), p.server.clone());
    /* nothing there: said, and never begun anew */
    k.run();
    assert!(matches!(until(&k, |s| matches!(s, State::Failed(_))), State::Failed(w) if w.contains("put a backup back")));
    assert!(!p.home.has_server());
    k.stop().unwrap();

    p.admin("Rosa Lane", PASSWORD).unwrap();
    /* the port is taken: said, and no other one is used */
    let other = TcpListener::bind(("127.0.0.1", p.server.port)).unwrap();
    k.run();
    assert!(matches!(until(&k, |s| matches!(s, State::Failed(_))), State::Failed(w) if w.contains(&p.server.port.to_string())));
    drop(other);
    k.run(); until(&k, |s| *s == State::Running);
    assert_eq!(health(p.server.port), Some(true));
    k.stop().unwrap();
    assert_eq!((health(p.server.port), k.state()), (None, State::Stopped));
    /* its files are free the moment stop comes back */
    fs::rename(p.home.data(), p.home.0.join("moved")).unwrap(); fs::rename(p.home.0.join("moved"), p.home.data()).unwrap();
    assert!(fs::read_to_string(p.home.log()).unwrap().contains(&format!("127.0.0.1:{}", p.server.port)));

    /* it cannot start: after several tries its own words are shown */
    fs::write(p.home.data().join("keys.json"), "damaged").unwrap();
    k.run();
    assert!(matches!(until(&k, |s| matches!(s, State::Failed(_))), State::Failed(w) if w.contains("keys.json")));
    k.stop().unwrap();
}
