//! Puts what the app's page shares with the server's pages beside it, so both look like one program. The copies are not in
//! git. The page may call the commands named here and nothing else (capabilities/default.json).

use std::fs;

const SHARED: [&str; 4] = ["ui.js", "how.js", "admin.css", "logo.svg"];
const COMMANDS: &[&str] = &["look", "add_admin", "choose_folder", "choose_backup", "set_backups", "back_up", "passphrase", "put_back", "start_with_pc", "finish", "try_again", "open"];

fn main() {
    for f in SHARED {
        let (from, to) = (format!("../../page/{f}"), format!("../page/{f}"));
        println!("cargo:rerun-if-changed={from}");
        println!("cargo:rerun-if-changed={to}");
        let is = fs::read(&from).unwrap_or_else(|e| panic!("{from}: {e}"));
        if fs::read(&to).ok().as_ref() != Some(&is) { fs::write(&to, &is).unwrap_or_else(|e| panic!("{to}: {e}")); }
        /* (a shared file that begins to need another one would leave the app with an empty window) */
        if f.ends_with(".js") {
            let text = String::from_utf8_lossy(&is).into_owned();
            for part in text.split("from '/").skip(1) {
                let needs = part.split('\'').next().unwrap_or_default();
                assert!(SHARED.contains(&needs), "page/{f} needs {needs}: add it to SHARED in app/src-tauri/build.rs");
            }
        }
    }
    println!("cargo:rerun-if-changed=../page");
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(COMMANDS))).expect("the app cannot be built");
}
