//! Putting a backup back. The backup is first restored, and proved, into a folder of its own beside the data
//! (`data-coming`), while the server goes on running: a wrong passphrase or a damaged file changes nothing. Then two
//! folders change their names. A note on the disk (`putting-back.json`) stands from before the first rename until after
//! the second, so wherever this is cut off, the next start finds the old data, the new data, or finishes the change.
//! The old data is never deleted.

use crate::home::{patiently, write_whole, Home};
use crate::node::Server;
use crate::win;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

const ASIDE: &str = "data-before-";

#[derive(Serialize, Deserialize)]
struct Note { aside: Option<String> }

#[derive(Debug, PartialEq)]
pub enum Found {
    /// Nothing was going on.
    Nothing,
    /// It was cut off before the old data was touched: that is what counts.
    Old,
    /// The backup is in place. Where the old data is, if there was any.
    New(Option<PathBuf>),
}

fn coming(home: &Home) -> PathBuf { home.0.join("data-coming") }
fn note(home: &Home) -> PathBuf { home.0.join("putting-back.json") }
fn remove(dir: &Path) -> std::io::Result<()> { if dir.exists() { patiently(|| fs::remove_dir_all(dir)) } else { Ok(()) } }
fn unnote(home: &Home) -> Result<(), String> { if note(home).exists() { patiently(|| fs::remove_file(note(home))).map_err(|e| e.to_string()) } else { Ok(()) } }

/// `stop` ends the server and comes back when its files are free. The caller starts it again, whatever comes out.
pub fn put_back(home: &Home, server: &Server, file: &Path, pass: &str, stop: impl FnOnce() -> Result<(), String>) -> Result<Option<PathBuf>, String> {
    if !file.is_file() { return Err("This file is not there.".into()); }
    let name = file.to_str().ok_or("This file's name cannot be used. Give it another one.")?;
    recover(home)?;
    if let Err(e) = server.run(home, &coming(home), &["restore", name], &[], Some(pass), Duration::from_secs(30 * 60)) {
        let _ = remove(&coming(home));
        return Err(e);
    }
    swap(home, stop, &|_| false)
}

/// `cut`: for the tests, whether all stops here as if the PC went off.
fn swap(home: &Home, stop: impl FnOnce() -> Result<(), String>, cut: &dyn Fn(u8) -> bool) -> Result<Option<PathBuf>, String> {
    let gone = || Err("cut".to_string());
    if cut(0) { return gone(); }
    let data = home.data();
    let stamp = win::clock().replace([':', ' '], "-");
    let aside = data.exists().then(|| (0..).map(|n| if n == 0 { format!("{ASIDE}{stamp}") } else { format!("{ASIDE}{stamp}-{n}") }).find(|n| !home.0.join(n).exists()).unwrap_or_default());
    write_whole(&note(home), &serde_json::to_vec(&Note { aside: aside.clone() }).map_err(|e| e.to_string())?).map_err(|e| format!("Nothing was changed: {e}"))?;
    if cut(1) { return gone(); }
    let undo = |why: String| -> Result<Option<PathBuf>, String> {
        /* (the note goes first: without it `data-coming` is only a leftover) */
        if data.exists() || aside.is_none() { unnote(home)?; let _ = remove(&coming(home)); }
        Err(why)
    };
    if let Err(e) = stop() { return undo(format!("Nothing was changed: {e}")); }
    if cut(2) { return gone(); }
    let aside_path = aside.as_ref().map(|a| home.0.join(a));
    if let Some(a) = &aside_path {
        if let Err(e) = patiently(|| fs::rename(&data, a)) { return undo(format!("Nothing was changed. Another program holds the data folder ({e}). Close it and try again.")); }
    }
    if cut(3) { return gone(); }
    if let Err(e) = patiently(|| fs::rename(coming(home), &data)) {
        if let Some(a) = &aside_path { let _ = patiently(|| fs::rename(a, &data)); }
        return undo(format!("The backup could not be put in place ({e}). The data from before is used again."));
    }
    if cut(4) { return gone(); }
    /* (it is in place: a note that cannot be taken away now is taken away at the next start) */
    let _ = unnote(home);
    Ok(aside_path)
}

/// At every start, before the server: finishes or takes back what was cut off.
pub fn recover(home: &Home) -> Result<Found, String> {
    let (data, coming) = (home.data(), coming(home));
    let said = match fs::read(note(home)) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            /* (only ever made here, from a backup file that is still there) */
            remove(&coming).map_err(|e| format!("The folder {} is left over and cannot be removed: {e}", coming.display()))?;
            return Ok(Found::Nothing);
        }
        Err(e) => return Err(format!("{} cannot be read: {e}", note(home).display())),
    };
    let lost = || format!("Putting a backup back did not finish, and it is not clear what is right. Nothing was changed. All of it is in {}.", home.0.display());
    let n: Note = serde_json::from_slice(&said).map_err(|_| lost())?;
    if n.aside.as_ref().is_some_and(|a| !a.starts_with(ASIDE) || a.contains(['/', '\\', ':'])) { return Err(lost()); }
    let aside = n.aside.map(|a| home.0.join(a));
    let there = aside.as_ref().is_some_and(|a| a.exists());
    let moved = |from: &Path| patiently(|| fs::rename(from, &data)).map_err(|e| format!("Putting a backup back did not finish: {e}. Start PDFBrick Rights again."));
    let found = match (data.exists(), coming.exists(), there) {
        /* before the first rename */
        (true, true, false) => { unnote(home)?; let _ = remove(&coming); return Ok(Found::Old); }
        /* between the two, or there was no data before: the backup was proved, so the change is finished */
        (false, true, _) if there || aside.is_none() => { moved(&coming)?; Found::New(aside) }
        /* after the second, or it was being taken back */
        (true, false, true) => Found::New(aside),
        (true, false, false) => if aside.is_none() { Found::New(None) } else { Found::Old },
        (false, false, true) => { moved(aside.as_deref().unwrap_or(&coming))?; Found::Old }
        _ => return Err(lost()),
    };
    unnote(home)?;
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::win::tests::folder;

    fn put(dir: &Path, what: &str) { fs::create_dir_all(dir).unwrap(); fs::write(dir.join("rights.db"), what).unwrap(); }
    fn has(dir: &Path) -> Option<String> { fs::read_to_string(dir.join("rights.db")).ok() }
    fn asides(h: &Home) -> Vec<PathBuf> { fs::read_dir(&h.0).unwrap().map(|e| e.unwrap().path()).filter(|p| p.file_name().unwrap().to_str().unwrap().starts_with(ASIDE)).collect() }

    #[test]
    fn cut_off_at_any_step_the_next_start_has_the_old_or_the_new_and_the_old_is_never_gone() {
        for before in [true, false] {
            for step in 0..=5u8 {
                let h = Home(folder("cut"));
                if before { put(&h.data(), "old"); }
                put(&coming(&h), "new");
                let r = swap(&h, || Ok(()), &|n| n == step);
                assert_eq!(r.is_ok(), step == 5);
                /* (and the recovery itself may be run any number of times) */
                let found = recover(&h).unwrap();
                assert_eq!(recover(&h).unwrap(), Found::Nothing);
                assert!(!note(&h).exists() && !coming(&h).exists());
                let now = has(&h.data());
                let new = if before { step >= 3 } else { step >= 1 };
                assert_eq!(now.as_deref(), if new { Some("new") } else if before { Some("old") } else { None }, "before {before}, step {step}");
                assert_eq!(matches!(found, Found::New(_)), new && step < 5, "before {before}, step {step}: {found:?}");
                if before { assert!(has(&h.data()).as_deref() == Some("old") || has(&asides(&h)[0]).as_deref() == Some("old")); }
                assert_eq!(asides(&h).len(), usize::from(before && new));
                fs::remove_dir_all(&h.0).unwrap();
            }
        }
    }
    #[test]
    fn a_restore_cut_off_before_it_was_proved_leaves_the_old() {
        let h = Home(folder("half"));
        put(&h.data(), "old"); put(&coming(&h), "half");
        assert_eq!(recover(&h).unwrap(), Found::Nothing);
        assert_eq!(has(&h.data()).unwrap(), "old"); assert!(!coming(&h).exists());
        fs::remove_dir_all(&h.0).unwrap();
    }
    #[test]
    fn a_server_that_does_not_stop_and_a_folder_that_is_held_leave_the_old() {
        let h = Home(folder("held"));
        put(&h.data(), "old"); put(&coming(&h), "new");
        assert!(swap(&h, || Err("It does not stop.".into()), &|_| false).unwrap_err().contains("Nothing was changed"));
        assert_eq!(has(&h.data()).unwrap(), "old"); assert!(!note(&h).exists() && !coming(&h).exists());
        put(&coming(&h), "new");
        let held = fs::File::open(h.data().join("rights.db")).unwrap();
        assert!(swap(&h, || Ok(()), &|_| false).unwrap_err().contains("Another program"));
        drop(held);
        assert_eq!(has(&h.data()).unwrap(), "old"); assert!(asides(&h).is_empty() && !note(&h).exists());
        assert_eq!(recover(&h).unwrap(), Found::Nothing);
        fs::remove_dir_all(&h.0).unwrap();
    }
    #[test]
    fn what_is_not_clear_is_left_alone() {
        for bad in ["", "{\"aside\":\"..\\\\..\\\\x\"}", "{\"aside\":\"elsewhere\"}"] {
            let h = Home(folder("unclear"));
            put(&coming(&h), "new"); fs::write(note(&h), bad).unwrap();
            assert!(recover(&h).is_err()); assert_eq!(has(&coming(&h)).unwrap(), "new"); assert!(note(&h).exists());
            fs::remove_dir_all(&h.0).unwrap();
        }
    }
}
