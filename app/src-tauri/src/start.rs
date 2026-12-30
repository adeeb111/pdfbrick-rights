//! "Start with this PC": the person's own Run key, no administrator rights. The uninstaller takes the entry away (it goes
//! by the app's name).

use std::path::Path;
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
use winreg::RegKey;

pub const HIDDEN: &str = "--hidden";
const NAME: &str = "PDFBrick Rights";
const RUN: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
/// Where Windows keeps that it was switched off in the Task Manager or in Settings.
const ALLOWED: &str = r"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";

fn value(exe: &Path) -> String { format!("\"{}\" {HIDDEN}", exe.display()) }
fn exe() -> Result<std::path::PathBuf, String> { std::env::current_exe().map(rights_core::node::plain).map_err(|e| e.to_string()) }

pub fn on() -> bool {
    let me = RegKey::predef(HKEY_CURRENT_USER);
    let is = me.open_subkey_with_flags(RUN, KEY_READ).and_then(|k| k.get_value::<String, _>(NAME)).ok();
    let off = me.open_subkey_with_flags(ALLOWED, KEY_READ).and_then(|k| k.get_raw_value(NAME)).is_ok_and(|v| v.bytes.first().is_some_and(|b| b & 1 == 1));
    !off && exe().is_ok_and(|e| is == Some(value(&e)))
}
pub fn set(on: bool) -> Result<(), String> {
    let me = RegKey::predef(HKEY_CURRENT_USER);
    let gone = |r: std::io::Result<()>| match r { Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()), _ => Ok(()) };
    let (run, _) = me.create_subkey(RUN).map_err(|e| e.to_string())?;
    if !on { return gone(run.delete_value(NAME)); }
    run.set_value(NAME, &value(&exe()?)).map_err(|e| e.to_string())?;
    match me.open_subkey_with_flags(ALLOWED, KEY_SET_VALUE) { Ok(k) => gone(k.delete_value(NAME)), Err(_) => Ok(()) }
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_path_with_spaces_stays_one_path() {
        assert_eq!(super::value(std::path::Path::new(r"C:\Rosa Lane\PDFBrick Rights.exe")), r#""C:\Rosa Lane\PDFBrick Rights.exe" --hidden"#);
    }
}
