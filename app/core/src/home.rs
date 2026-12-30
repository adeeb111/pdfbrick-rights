//! Where everything is kept, and the app's own few settings.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Moves everything elsewhere, for tests.
pub const MOVED: &str = "PDFBRICK_RIGHTS_HOME";

/// Outside the program's folder and outside the folders Tauri's uninstaller offers to delete (they are named after the
/// app's identifier): taking the program off never takes the keys with it.
#[derive(Clone, Debug)]
pub struct Home(pub PathBuf);

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    /// The first setup was finished.
    pub done: bool,
    pub backup: Option<Backup>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Backup {
    pub dir: PathBuf,
    /// The name of the file with the passphrase, in the home folder. It is named here, so that writing the settings is
    /// the one moment at which a new folder and a new passphrase begin to count, both together.
    pub pass: String,
}

impl Home {
    pub fn find() -> Result<Home, String> {
        if let Some(p) = std::env::var_os(MOVED).filter(|p| !p.is_empty()) {
            let p = PathBuf::from(p);
            return if p.is_absolute() { Ok(Home(p)) } else { Err(format!("{MOVED} must be a full path.")) };
        }
        let local = std::env::var_os("LOCALAPPDATA").map(PathBuf::from).filter(|p| p.is_absolute()).ok_or("Windows does not say where this account keeps its data.")?;
        Ok(Home(local.join("PDFBrick Rights Data")))
    }
    pub fn make(&self) -> Result<(), String> { fs::create_dir_all(&self.0).map_err(|e| format!("The folder {} cannot be made: {e}", self.0.display())) }
    pub fn data(&self) -> PathBuf { self.0.join("data") }
    pub fn log(&self) -> PathBuf { self.0.join("server.log") }
    pub fn has_server(&self) -> bool { self.data().join("rights.db").is_file() }
    fn file(&self) -> PathBuf { self.0.join("settings.json") }

    /// Settings that cannot be read are an error and never "none": the backups would stop without a word.
    pub fn settings(&self) -> Result<Settings, String> {
        match fs::read(self.file()) {
            Ok(b) => serde_json::from_slice(&b).map_err(|_| format!("{} is damaged.", self.file().display())),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Settings::default()),
            Err(e) => Err(format!("{} cannot be read: {e}", self.file().display())),
        }
    }
    pub fn keep(&self, s: &Settings) -> Result<(), String> {
        write_whole(&self.file(), &serde_json::to_vec_pretty(s).map_err(|e| e.to_string())?).map_err(|e| format!("The settings cannot be written: {e}"))
    }
}

/// Written beside, flushed, then put in place in one step: the file is always the old one or the new one.
pub fn write_whole(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut part = path.as_os_str().to_owned();
    part.push(".part");
    let part = PathBuf::from(part);
    let mut f = fs::File::create(&part)?;
    f.write_all(bytes)?;
    f.sync_all()?;
    drop(f);
    patiently(|| fs::rename(&part, path))
}

/// Something on the disk that another program (a virus scanner, a search index) may hold for a moment.
pub fn patiently<T>(mut work: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    let mut left = 40;
    loop {
        match work() {
            Err(e) if left > 0 && e.kind() != io::ErrorKind::NotFound => { left -= 1; std::thread::sleep(std::time::Duration::from_millis(250)); }
            r => return r,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn settings_come_back_as_written_and_damage_is_never_taken_for_none() {
        let h = Home(crate::win::tests::folder("settings"));
        assert_eq!(h.settings().unwrap(), Settings::default());
        let s = Settings { done: true, backup: Some(Backup { dir: r"D:\Rosa's backups".into(), pass: "a.txt".into() }) };
        h.keep(&s).unwrap();
        assert_eq!(h.settings().unwrap(), s);
        fs::write(h.0.join("settings.json"), "{\"done\":tr").unwrap();
        assert!(h.settings().unwrap_err().contains("damaged"));
        /* one from a newer version, with more in it */
        fs::write(h.0.join("settings.json"), "{\"done\":true,\"later\":1}").unwrap();
        assert!(h.settings().unwrap().done);
        fs::remove_dir_all(&h.0).unwrap();
    }
}
