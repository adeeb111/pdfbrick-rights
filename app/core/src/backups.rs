//! Backups are made and proved by the server's own `auto-backup`. Here is only which folder and which passphrase count.

use crate::home::{write_whole, Backup, Home};
use crate::node::{one_line, Server};
use crate::win;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::Duration;

const LONG: Duration = Duration::from_secs(30 * 60);

/// What the server is told about its backups.
pub fn env(home: &Home, b: &Backup) -> Vec<(&'static str, OsString)> {
    vec![("RIGHTS_BACKUP_DIR", b.dir.clone().into()), ("RIGHTS_BACKUP_PASSFILE", home.0.join(&b.pass).into())]
}

/// A folder that can hold them: one that would be lost or given away together with the keys cannot.
pub fn fits(home: &Home, dir: &Path) -> Result<(), String> {
    if !dir.is_absolute() || !dir.is_dir() { return Err("This folder is not there.".into()); }
    let (d, h) = (dir.canonicalize().map_err(|e| e.to_string())?, home.0.canonicalize().map_err(|e| e.to_string())?);
    if d.starts_with(&h) || h.starts_with(&d) { return Err("Choose another folder. This one holds the server's own data, and both would be lost together.".into()); }
    Ok(())
}

/// Makes a first backup into `dir` and keeps the new settings only if that one works. Without `pass` the passphrase
/// stays the same. Passphrases used before stay where they are: older backups open only with theirs.
pub fn set_up(home: &Home, server: &Server, dir: PathBuf, pass: Option<&str>) -> Result<Backup, String> {
    let mut settings = home.settings()?;
    fits(home, &dir)?;
    let name = match (pass, &settings.backup) {
        (None, Some(b)) => b.pass.clone(),
        (None, None) => return Err("A backup needs a passphrase.".into()),
        (Some(p), _) => {
            one_line(p)?;
            if p.chars().count() < 12 { return Err("The passphrase needs 12 letters or more.".into()); }
            let stamp = win::clock().replace([':', ' '], "-");
            let name = (0..).map(|n| if n == 0 { format!("backup-passphrase-{stamp}.txt") } else { format!("backup-passphrase-{stamp}-{n}.txt") }).find(|n| !home.0.join(n).exists()).unwrap_or_default();
            write_whole(&home.0.join(&name), p.as_bytes()).map_err(|e| format!("The passphrase cannot be kept: {e}"))?;
            name
        }
    };
    let new = Backup { dir, pass: name };
    let kept = make(home, server, &new).and_then(|_| { settings.backup = Some(new.clone()); home.keep(&settings) });
    if kept.is_err() && pass.is_some() { let _ = std::fs::remove_file(home.0.join(&new.pass)); }
    kept.map(|()| new)
}

fn make(home: &Home, server: &Server, b: &Backup) -> Result<(), String> {
    if !home.has_server() { return Err("The server's data is not there, so there is nothing to back up.".into()); }
    server.run(home, &home.data(), &["auto-backup"], &env(home, b), None, LONG).map(|_| ())
}
/// One now, with the settings that count.
pub fn now(home: &Home, server: &Server) -> Result<(), String> {
    make(home, server, &home.settings()?.backup.ok_or("Choose a folder for the backups first.")?)
}
/// The passphrase that counts now, to look at once more.
pub fn passphrase(home: &Home) -> Result<String, String> {
    let b = home.settings()?.backup.ok_or("There are no backups yet.")?;
    std::fs::read_to_string(home.0.join(&b.pass)).map(|s| s.trim_end_matches(['\r', '\n']).to_string()).map_err(|_| "The file with the passphrase is gone. Press Change and make a new one.".into())
}
