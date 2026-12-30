//! PDFBrick Rights for Windows: the window, the icon by the clock, and the few things the page may ask for. What is done
//! with the server and its data is in `core`.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod start;

use rights_core::keeper::{Keeper, State as Is};
use rights_core::putback::Found;
use rights_core::{backups, node, putback, win, Home, Server, PORT};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

const TRAY: &str = "rights";
const SHORT: Duration = Duration::from_secs(90);

struct Desk {
    home: Home,
    server: Server,
    keeper: Keeper,
    /// One thing at a time: a backup, a restore, a new account.
    at_work: Mutex<()>,
    /// What the server last said of itself, and when it was asked.
    status: Mutex<Option<(Instant, Result<Value, String>)>>,
    /// What the start found out, to be told once in the window.
    told: Mutex<Option<String>>,
}

impl Desk {
    fn work(&self) -> Result<MutexGuard<'_, ()>, String> {
        match self.at_work.try_lock() {
            Ok(g) => Ok(g),
            Err(std::sync::TryLockError::Poisoned(e)) => Ok(e.into_inner()),
            Err(_) => Err("Something else is still being done. Wait a moment and try again.".into()),
        }
    }
    fn status(&self, fresh: bool) -> Result<Value, String> {
        let mut s = self.status.lock().unwrap_or_else(|e| e.into_inner());
        if !fresh { if let Some((at, v)) = &*s { if at.elapsed() < Duration::from_secs(if v.is_ok() { 120 } else { 10 }) { return v.clone(); } } }
        let v = self.server.run(&self.home, &self.home.data(), &["status"], &[], None, SHORT).and_then(|t| serde_json::from_str(&t).map_err(|_| "The server's answer cannot be read.".into()));
        *s = Some((Instant::now(), v.clone()));
        v
    }
    fn forget(&self) { *self.status.lock().unwrap_or_else(|e| e.into_inner()) = None; }
    fn tell(&self, what: String) { *self.told.lock().unwrap_or_else(|e| e.into_inner()) = Some(what); }
}

/// Commands that take a while: never on the window's own thread.
async fn away<T: Send + 'static>(app: AppHandle, work: impl FnOnce(&Desk) -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || work(&app.state::<Desk>())).await.map_err(|_| "Something went wrong in the app itself. Start it again.".to_string())?
}

#[tauri::command]
async fn look(app: AppHandle, fresh: bool) -> Result<Value, String> {
    let version = app.package_info().version.to_string();
    away(app, move |d| {
        let settings = d.home.settings();
        let (done, backup) = settings.as_ref().map(|s| (s.done, s.backup.clone())).unwrap_or((true, None));
        /* (not while something is being done: a restore moves the folder this reads) */
        let status = if d.home.has_server() { match d.work().map(drop) { Ok(()) => Some(d.status(fresh)), Err(_) => d.status.lock().unwrap_or_else(|e| e.into_inner()).as_ref().map(|s| s.1.clone()) } } else { None };
        let told = d.told.lock().unwrap_or_else(|e| e.into_inner()).take();
        Ok(json!({
            "version": version, "done": done, "server": d.keeper.state(), "told": told,
            "trouble": settings.err().or_else(|| status.as_ref().and_then(|s| s.as_ref().err().cloned())),
            "status": status.and_then(Result::ok),
            "backup": backup.map(|b| json!({ "dir": b.dir, "there": b.dir.is_dir(), "sameDisk": win::same_disk(&b.dir, &d.home.0) })),
            "withPc": start::on(),
        }))
    }).await
}

#[tauri::command]
async fn add_admin(app: AppHandle, name: String, password: String) -> Result<(), String> {
    away(app, move |d| {
        let _g = d.work()?;
        if d.home.settings()?.done { return Err("The setup was finished already. Add people on the People page.".into()); }
        if name.trim().is_empty() || name.chars().count() > 80 || name.chars().any(char::is_control) { return Err("Give a name of 1 to 80 letters.".into()); }
        d.server.run(&d.home, &d.home.data(), &["add-admin", name.trim()], &[], Some(&password), SHORT)?;
        d.forget();
        d.keeper.run();
        Ok(())
    }).await
}

#[tauri::command]
async fn choose_folder(app: AppHandle) -> Result<Option<Value>, String> {
    let picked = app.dialog().file().set_title("Where should the backups go?");
    let picked = match app.get_webview_window("main") { Some(w) => picked.set_parent(&w), None => picked };
    away(app, move |d| {
        let Some(p) = picked.blocking_pick_folder() else { return Ok(None) };
        let p = p.into_path().map_err(|_| "This folder cannot be used.".to_string())?;
        backups::fits(&d.home, &p)?;
        Ok(Some(json!({ "dir": p, "sameDisk": win::same_disk(&p, &d.home.0) })))
    }).await
}

#[tauri::command]
async fn choose_backup(app: AppHandle) -> Result<Option<PathBuf>, String> {
    let picked = app.dialog().file().set_title("Choose the backup").add_filter("Backups", &["bak"]).add_filter("All files", &["*"]);
    let picked = match app.get_webview_window("main") { Some(w) => picked.set_parent(&w), None => picked };
    away(app, move |_| picked.blocking_pick_file().map(|p| p.into_path().map_err(|_| "This file cannot be used.".to_string())).transpose()).await
}

#[tauri::command]
async fn set_backups(app: AppHandle, dir: PathBuf, passphrase: Option<String>) -> Result<(), String> {
    away(app, move |d| {
        let _g = d.work()?;
        let made = backups::set_up(&d.home, &d.server, dir, passphrase.as_deref());
        d.forget();
        made?;
        /* (the server reads its settings when it starts) */
        d.keeper.stop()?;
        d.keeper.run();
        Ok(())
    }).await
}

fn back_up_now(d: &Desk) -> Result<(), String> {
    let _g = d.work()?;
    let r = backups::now(&d.home, &d.server);
    d.forget();
    r
}
#[tauri::command]
async fn back_up(app: AppHandle) -> Result<(), String> { away(app, back_up_now).await }

#[tauri::command]
async fn passphrase(app: AppHandle) -> Result<String, String> { away(app, |d| backups::passphrase(&d.home)).await }

#[tauri::command]
async fn put_back(app: AppHandle, file: PathBuf, passphrase: String) -> Result<Option<PathBuf>, String> {
    away(app, move |d| {
        let _g = d.work()?;
        let r = putback::put_back(&d.home, &d.server, &file, &passphrase, || d.keeper.stop());
        d.forget();
        if d.home.has_server() { d.keeper.run(); }
        r
    }).await
}

#[tauri::command]
async fn start_with_pc(on: bool) -> Result<(), String> { start::set(on) }

/// The end of the first setup: only now is anything written outside the app's own folder.
#[tauri::command]
async fn finish(app: AppHandle, with_pc: bool) -> Result<(), String> {
    away(app, move |d| {
        let _g = d.work()?;
        if !d.home.has_server() { return Err("There is no account yet.".into()); }
        let mut s = d.home.settings()?;
        s.done = true;
        d.home.keep(&s)?;
        start::set(with_pc).map_err(|e| format!("It is set up, but Windows does not let it start with the PC: {e}"))
    }).await
}

#[tauri::command]
fn try_again(desk: State<Desk>) { desk.keeper.run(); }

/// Only these, each by its name: the page cannot name an address or a file.
#[tauri::command]
async fn open(app: AppHandle, what: String) -> Result<(), String> {
    away(app, move |d| {
        let at = |rest: &str| Ok(format!("http://127.0.0.1:{PORT}/{rest}"));
        let to = match what.as_str() {
            "server" => at(""),
            "documents" => at("#docs"),
            "how" => at("#how"),
            "log" => existing(d.home.log()),
            "home" => existing(d.home.0.clone()),
            "backups" => existing(d.home.settings()?.backup.ok_or("There are no backups yet.")?.dir),
            _ => Err("There is nothing like that.".into()),
        }?;
        launch(&to)
    }).await
}
fn existing(p: PathBuf) -> Result<String, String> { if p.exists() { Ok(p.display().to_string()) } else { Err("It is not there.".into()) } }

/// Opened by Windows itself with the program the person uses for it; no command line is made.
fn launch(what: &str) -> Result<(), String> {
    use windows::core::{w, HSTRING, PCWSTR};
    let r = unsafe { windows::Win32::UI::Shell::ShellExecuteW(None, w!("open"), &HSTRING::from(what), PCWSTR::null(), PCWSTR::null(), windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL) };
    if r.0 as usize > 32 { Ok(()) } else { Err(format!("Windows could not open {what}.")) }
}

fn show(app: &AppHandle) { if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); } }

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let item = |id: &str, text: &str| MenuItem::with_id(app, id, text, true, None::<&str>);
    let menu = Menu::with_items(app, &[&item("open", "Open PDFBrick Rights")?, &item("show", "Show this window")?, &item("backup", "Back up now")?, &item("quit", "Stop and quit")?])?;
    let mut b = TrayIconBuilder::with_id(TRAY).tooltip("PDFBrick Rights").menu(&menu).show_menu_on_left_click(false)
        .on_menu_event(|app, e| match e.id().as_ref() {
            /* (one that does not run has nothing to open: the window says why) */
            "open" => if !matches!(app.state::<Desk>().keeper.state(), Is::Running | Is::Unwell(_)) || launch(&format!("http://127.0.0.1:{PORT}/")).is_err() { show(app) },
            "show" => show(app),
            "backup" => back_up_from_tray(app.clone()),
            "quit" => ask_to_quit(app.clone()),
            _ => {}
        })
        .on_tray_icon_event(|t, e| if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e { show(t.app_handle()) });
    if let Some(i) = app.default_window_icon() { b = b.icon(i.clone()); }
    b.build(app)?;
    /* what the icon says when the mouse is on it */
    let app = app.clone();
    std::thread::spawn(move || {
        let mut said = "";
        loop {
            let now = match app.state::<Desk>().keeper.state() { Is::Running => "PDFBrick Rights: running", Is::Starting | Is::Again => "PDFBrick Rights: starting", _ => "PDFBrick Rights: not running" };
            if now != said { if let Some(t) = app.tray_by_id(TRAY) { let _ = t.set_tooltip(Some(now)); } said = now; }
            std::thread::sleep(Duration::from_secs(2));
        }
    });
    Ok(())
}

fn back_up_from_tray(app: AppHandle) {
    std::thread::spawn(move || {
        let d = app.state::<Desk>();
        if d.home.settings().is_ok_and(|s| s.backup.is_none()) { return show(&app); }
        let (text, kind) = match back_up_now(&d) { Ok(()) => ("The backup is made, and it was checked.".to_string(), MessageDialogKind::Info), Err(e) => (format!("No backup was made. {e}"), MessageDialogKind::Error) };
        app.dialog().message(text).title("PDFBrick Rights").kind(kind).show(|_| {});
    });
}

fn ask_to_quit(app: AppHandle) {
    let busy = app.state::<Desk>().work().is_err();
    let text = if busy { "A backup is being made or put back. Wait for it, or it has to be done again.\n\nStop anyway? Protected files will not open until you start PDFBrick Rights again." } else { "Protected files will not open until you start PDFBrick Rights again. Nothing is lost." };
    app.dialog().message(text).title("Stop PDFBrick Rights?").kind(MessageDialogKind::Warning).buttons(MessageDialogButtons::OkCancelCustom("Stop and quit".into(), "Cancel".into())).show({
        let app = app.clone();
        move |yes| if yes { std::thread::spawn(move || { let _ = app.state::<Desk>().keeper.stop(); app.exit(0); }); }
    });
}

fn window(app: &AppHandle, visible: bool) -> tauri::Result<()> {
    let w = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).title("PDFBrick Rights").inner_size(760.0, 780.0).min_inner_size(400.0, 480.0).center().visible(visible)
        /* the app's own page and nothing else, ever */
        .on_navigation(|u| u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost"))
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()?;
    let app = app.clone();
    w.on_window_event(move |e| if let WindowEvent::CloseRequested { api, .. } = e {
        let d = app.state::<Desk>();
        /* (in an unfinished setup nobody was told that it goes on, so closing ends it; it goes on from there next time) */
        if d.home.settings().map_or(true, |s| s.done) || d.work().is_err() { api.prevent_close(); if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); } }
    });
    Ok(())
}

fn begin(app: &AppHandle) -> Result<(), String> {
    let at = node::plain(app.path().resource_dir().map_err(|e| e.to_string())?);
    let home = Home::find()?;
    home.make()?;
    let server = Server { node: at.join("node.exe"), main: at.join("server").join("rights.mjs"), port: PORT };
    let found = putback::recover(&home);
    let keeper = Keeper::new(home.clone(), server.clone());
    let done = home.settings().map_or(true, |s| s.done);
    let desk = Desk { home, server, keeper, at_work: Mutex::new(()), status: Mutex::new(None), told: Mutex::new(None) };
    match &found {
        Ok(Found::Nothing) => {}
        Ok(Found::Old) => desk.tell("Putting a backup back was cut off. Nothing was changed.".into()),
        Ok(Found::New(old)) => desk.tell(format!("The backup is back. It was cut off and is finished now.{}", old.as_deref().map(kept).unwrap_or_default())),
        Err(e) => desk.tell(e.clone()),
    }
    /* (an unfinished setup may have an account already; without one there is nothing to run) */
    if found.is_ok() && (done || desk.home.has_server()) { desk.keeper.run(); }
    app.manage(desk);
    let hidden = done && found.is_ok() && std::env::args().any(|a| a == start::HIDDEN);
    /* (without the icon a hidden window could not be brought back) */
    let icon = tray(app).is_ok();
    window(app, !hidden || !icon).map_err(|e| e.to_string())
}
fn kept(old: &Path) -> String { format!(" The data from before is kept in {}.", old.display()) }

fn main() {
    let app = tauri::Builder::default()
        /* (first: a second start ends here, before it touches anything) */
        .plugin(tauri_plugin_single_instance::init(|app, args, _| if !args.iter().any(|a| a == start::HIDDEN) { show(app) }))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![look, add_admin, choose_folder, choose_backup, set_backups, back_up, passphrase, put_back, start_with_pc, finish, try_again, open])
        .setup(|app| {
            let app = app.handle();
            if let Err(e) = begin(app) {
                app.dialog().message(e).title("PDFBrick Rights cannot start").kind(MessageDialogKind::Error).show({ let app = app.clone(); move |_| app.exit(1) });
            }
            Ok(())
        })
        .build(tauri::generate_context!());
    match app {
        /* (Windows ends the server with the app, by its job: nothing is left running however this ends) */
        Ok(app) => app.run(|_, _| {}),
        Err(e) => { eprintln!("{e}"); std::process::exit(1); }
    }
}
