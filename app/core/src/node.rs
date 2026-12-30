//! Runs the server's own program: always hidden, in a job of its own, with a clean environment, and with its arguments
//! handed over one by one (no shell ever sees them). Passwords go in over its input, never as an argument.

use crate::win::Job;
use crate::Home;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};

const NO_WINDOW: u32 = 0x0800_0000;
/// All of this PC's settings the server needs. Everything else stays outside: NODE_OPTIONS can load any program into it,
/// and a RIGHTS_ setting left on this PC would move its data or open it to the network.
const LET_IN: [&str; 9] = ["SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "TEMP", "TMP", "USERPROFILE", "LOCALAPPDATA", "APPDATA", "NUMBER_OF_PROCESSORS"];

#[derive(Clone, Debug)]
pub struct Server { pub node: PathBuf, pub main: PathBuf, pub port: u16 }

/// `C:\x` for `\\?\C:\x`: Node does not find its own files by the long form.
pub fn plain(p: PathBuf) -> PathBuf {
    match p.to_str().and_then(|s| s.strip_prefix(r"\\?\")) { Some(s) if s.as_bytes().get(1) == Some(&b':') => PathBuf::from(s), _ => p }
}

pub fn clean(from: impl Iterator<Item = (OsString, OsString)>) -> Vec<(OsString, OsString)> {
    from.filter(|(k, _)| k.to_str().is_some_and(|k| LET_IN.iter().any(|l| l.eq_ignore_ascii_case(k)))).collect()
}

impl Server {
    /// The server's program with these arguments, and only the settings given here.
    pub fn command(&self, home: &Home, data: &Path, args: &[&str], set: &[(&str, OsString)]) -> Command {
        let mut c = Command::new(&self.node);
        c.arg(&self.main).args(args).env_clear().envs(clean(std::env::vars_os()));
        c.env("RIGHTS_DATA", data).env("RIGHTS_HOST", "127.0.0.1").env("RIGHTS_PORT", self.port.to_string());
        for (k, v) in set { c.env(k, v); }
        c.current_dir(&home.0).creation_flags(NO_WINDOW).stdout(Stdio::piped()).stderr(Stdio::piped());
        c
    }

    /// One of the server's commands: what it said, or why it did not work in its own words. `typed` is what a person
    /// would type when it asks for a password.
    pub fn run(&self, home: &Home, data: &Path, args: &[&str], set: &[(&str, OsString)], typed: Option<&str>, limit: Duration) -> Result<String, String> {
        if let Some(t) = typed { one_line(t)?; }
        if args.iter().any(|a| a.contains('\0')) { return Err("That name cannot be used.".into()); }
        let mut c = self.command(home, data, args, set);
        c.stdin(if typed.is_some() { Stdio::piped() } else { Stdio::null() });
        let (mut child, job) = start(c)?;
        let (out, err) = (reading(child.stdout.take()), reading(child.stderr.take()));
        if let (Some(t), Some(mut i)) = (typed, child.stdin.take()) {
            /* (one that ended before it asked says why itself) */
            let _ = i.write_all(format!("{t}\n").as_bytes());
        }
        let begun = Instant::now();
        let status = loop {
            if let Some(s) = child.try_wait().map_err(|e| e.to_string())? { break Some(s); }
            if begun.elapsed() > limit { break None; }
            std::thread::sleep(Duration::from_millis(40));
        };
        job.end();
        let _ = child.wait();
        let said = |r: mpsc::Receiver<Vec<u8>>| String::from_utf8_lossy(&r.recv_timeout(Duration::from_secs(5)).unwrap_or_default()).into_owned();
        let (out, err) = (said(out), said(err));
        match status {
            Some(s) if s.success() => Ok(out.trim().to_string()),
            Some(_) => Err(words(err.lines()).unwrap_or_else(|| "The server's program stopped and did not say why.".into())),
            None => Err("It took too long and was stopped.".into()),
        }
    }
}

/// Starts it inside a job. One that cannot be held is not left running.
pub fn start(mut c: Command) -> Result<(Child, Job), String> {
    let mut child = c.spawn().map_err(|e| format!("The server's program could not be started: {e}"))?;
    match Job::holding(&child) { Ok(job) => Ok((child, job)), Err(e) => { let _ = child.kill(); let _ = child.wait(); Err(e) } }
}

/// A line break in a password would end it early, without a word, and leave another password than the one typed.
pub fn one_line(s: &str) -> Result<(), String> {
    if s.chars().any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}')) { return Err("A password has only letters, numbers and signs, on one line.".into()); }
    Ok(())
}

const MOST: usize = 64 * 1024;
/// Read to the end whatever comes (a full pipe would stop the program), the first part of it kept.
fn reading(from: Option<impl Read + Send + 'static>) -> mpsc::Receiver<Vec<u8>> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let (mut kept, mut buf) = (Vec::new(), [0u8; 4096]);
        if let Some(mut f) = from {
            while let Ok(n) = f.read(&mut buf) { if n == 0 { break; } if kept.len() < MOST { kept.extend_from_slice(&buf[..n]); } }
        }
        let _ = tx.send(kept);
    });
    rx
}

/// What the server said last, for a person: without Node's own notes, at most three lines.
pub fn words<'a>(lines: impl Iterator<Item = &'a str>) -> Option<String> {
    let l: Vec<&str> = lines.map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("(node:") && !l.starts_with("(Use `node")).collect();
    if l.is_empty() { return None; }
    Some(l[l.len().saturating_sub(3)..].join("\n").chars().take(600).collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nothing_left_on_the_pc_reaches_the_server() {
        let had = ["Path", "SystemRoot", "RIGHTS_HOST", "rights_data", "NODE_OPTIONS", "Node_Path", "SSL_CERT_FILE", "OPENSSL_CONF", "RIGHTS_BEHIND_PROXY", "temp", "HTTP_PROXY"];
        let kept: Vec<_> = clean(had.iter().map(|k| (OsString::from(k), OsString::from("x")))).into_iter().map(|(k, _)| k).collect();
        assert_eq!(kept, ["SystemRoot", "temp"]);
    }
    #[test]
    fn node_gets_paths_it_understands() {
        assert_eq!(plain(r"\\?\C:\Rosa Lane\node.exe".into()), PathBuf::from(r"C:\Rosa Lane\node.exe"));
        for same in [r"C:\x", r"\\?\UNC\there\x", r"\\there\x"] { assert_eq!(plain(same.into()), PathBuf::from(same)); }
    }
    #[test]
    fn a_password_that_would_be_cut_short_is_refused() {
        for bad in ["two\nlines", "two\rlines", "two\u{2028}lines", "nul\0"] { assert!(one_line(bad).is_err(), "{bad:?}"); }
        assert!(one_line("pässwörd with \"quotes\" & %PATH% ^ 日本").is_ok());
    }
    #[test]
    fn only_what_a_person_can_use_is_shown() {
        assert_eq!(words("(node:12) ExperimentalWarning: x\n(Use `node --trace-warnings ...`)\nThe port is taken.\n\n".lines()).unwrap(), "The port is taken.");
        assert_eq!(words("a\nb\nc\nd".lines()).unwrap(), "b\nc\nd");
        assert!(words("\n".lines()).is_none());
    }
}
