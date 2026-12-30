//! The few things only Windows itself can do or say.

use std::path::Path;
use std::process::Child;
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Storage::FileSystem::{CreateFileW, GetVolumeNameForVolumeMountPointW, GetVolumePathNameW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
use windows::Win32::System::Ioctl::{IOCTL_STORAGE_GET_DEVICE_NUMBER, STORAGE_DEVICE_NUMBER};
use windows::Win32::System::JobObjects::*;
use windows::Win32::System::SystemInformation::GetLocalTime;
use windows::Win32::System::IO::DeviceIoControl;

/// Holds a program and everything it starts: when the job is let go, however this app ends, Windows ends them all.
pub struct Job(HANDLE);
/* (a handle to a kernel object: any thread may use it) */
unsafe impl Send for Job {}
unsafe impl Sync for Job {}

impl Job {
    pub fn holding(child: &Child) -> Result<Job, String> {
        use std::os::windows::io::AsRawHandle;
        let bad = |e: windows::core::Error| format!("Windows does not let the server be held: {e}");
        unsafe {
            let job = Job(CreateJobObjectW(None, PCWSTR::null()).map_err(bad)?);
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            SetInformationJobObject(job.0, JobObjectExtendedLimitInformation, &info as *const _ as *const _, std::mem::size_of_val(&info) as u32).map_err(bad)?;
            AssignProcessToJobObject(job.0, HANDLE(child.as_raw_handle())).map_err(bad)?;
            Ok(job)
        }
    }
    /// Ends everything in it and waits until it is gone: only then does Windows let go of the files.
    pub fn end(&self) -> bool {
        unsafe { let _ = TerminateJobObject(self.0, 1); }
        let start = Instant::now();
        while start.elapsed() < Duration::from_secs(15) {
            let mut info = JOBOBJECT_BASIC_ACCOUNTING_INFORMATION::default();
            let asked = unsafe { QueryInformationJobObject(Some(self.0), JobObjectBasicAccountingInformation, &mut info as *mut _ as *mut _, std::mem::size_of_val(&info) as u32, None) };
            if asked.is_ok() && info.ActiveProcesses == 0 { return true; }
            std::thread::sleep(Duration::from_millis(25));
        }
        false
    }
}
impl Drop for Job { fn drop(&mut self) { unsafe { let _ = CloseHandle(self.0); } } }

/// The time on this PC's clock, as `2030-01-31 09:05:07`.
pub fn clock() -> String {
    let t = unsafe { GetLocalTime() };
    format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", t.wYear, t.wMonth, t.wDay, t.wHour, t.wMinute, t.wSecond)
}

fn wide(p: &std::ffi::OsStr) -> Vec<u16> { use std::os::windows::ffi::OsStrExt; p.encode_wide().chain([0]).collect() }

/// The number of the disk a folder is on: C: and D: can be two parts of one disk. None when Windows does not say (a
/// folder on another computer).
fn disk(path: &Path) -> Option<u32> {
    unsafe {
        let mut root = [0u16; 512];
        GetVolumePathNameW(PCWSTR(wide(path.as_os_str()).as_ptr()), &mut root).ok()?;
        let mut name = [0u16; 64];
        GetVolumeNameForVolumeMountPointW(PCWSTR(root.as_ptr()), &mut name).ok()?;
        /* (asked without the last backslash it is the volume; with it, the folder at its top) */
        let end = name.iter().position(|c| *c == 0)?.checked_sub(1)?;
        name[end] = 0;
        let volume = CreateFileW(PCWSTR(name.as_ptr()), 0, FILE_SHARE_READ | FILE_SHARE_WRITE, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None).ok()?;
        let mut n = STORAGE_DEVICE_NUMBER::default();
        let mut got = 0;
        let asked = DeviceIoControl(volume, IOCTL_STORAGE_GET_DEVICE_NUMBER, None, 0, Some(&mut n as *mut _ as *mut _), std::mem::size_of_val(&n) as u32, Some(&mut got), None);
        let _ = CloseHandle(volume);
        asked.ok()?;
        Some(n.DeviceNumber)
    }
}
pub fn same_disk(a: &Path, b: &Path) -> bool { matches!((disk(a), disk(b)), (Some(a), Some(b)) if a == b) }

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU32, Ordering};
    pub fn folder(name: &str) -> std::path::PathBuf {
        static N: AtomicU32 = AtomicU32::new(0);
        let d = std::env::temp_dir().join(format!("rights-core-{}-{}-{name}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
        std::fs::create_dir_all(&d).unwrap();
        d
    }
    #[test]
    fn two_folders_side_by_side_are_on_the_same_disk_and_another_computer_is_not() {
        let d = folder("disk");
        assert!(disk(&d).is_some());
        assert!(same_disk(&d, &std::env::temp_dir()));
        assert!(!same_disk(&d, Path::new(r"\\no-such-computer.invalid\share")));
        std::fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn the_clock_can_be_part_of_a_name() { let c = clock(); assert_eq!(c.len(), 19); assert!(c.starts_with("20")); }
}
