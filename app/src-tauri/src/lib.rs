//! The app around the editor: its window, menus and the few things a page may not do by itself. The page never names a path: it gets
//! the addresses of files the person chose.
mod files;

use files::{path_of, problem, Chosen, Files, Info, Loaded, Outcome, Problem, Refused, Save, Saved, EXT};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::http::{header, Response, StatusCode};
use tauri::{AppHandle, Emitter, Manager, State, UriSchemeContext, UriSchemeResponder};
use tauri_plugin_dialog::{DialogExt, FilePath};

const SERVICE: &str = "dev.mixframe.app";
/// What the app remembers while it runs.
#[derive(Default)]
struct Now { /** A project that was opened before the page could listen. */ waiting: Mutex<Option<PathBuf>>, /** Where the last export went. */ exports: Mutex<Option<PathBuf>>, listening: Mutex<bool>, leaving: Mutex<bool> }

// --- reading ---
/// `disk://localhost/<name>?path=<path>`, a piece at a time.
fn disk<R: tauri::Runtime>(cx: UriSchemeContext<'_, R>, request: tauri::http::Request<Vec<u8>>, answer: UriSchemeResponder) {
    let app = cx.app_handle().clone();
    // Reading waits for the disk, so it doesn't happen where the window is drawn.
    tauri::async_runtime::spawn_blocking(move || answer.respond(read(&app.state::<Files>(), &request)));
}
fn read(files: &Files, request: &tauri::http::Request<Vec<u8>>) -> Response<Vec<u8>> {
    let open = || Response::builder().header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*").header(header::ACCESS_CONTROL_ALLOW_HEADERS, "range").header(header::ACCESS_CONTROL_EXPOSE_HEADERS, "content-range, content-length, accept-ranges").header(header::ACCEPT_RANGES, "bytes").header(header::CACHE_CONTROL, "no-store");
    let bare = |s: StatusCode| open().status(s).body(vec![]).unwrap();
    if request.method() == tauri::http::Method::OPTIONS { return bare(StatusCode::NO_CONTENT); }
    let path = request.uri().query().and_then(|q| q.split('&').find_map(|p| p.strip_prefix("path="))).map(|p| percent_encoding::percent_decode_str(p).decode_utf8_lossy().into_owned());
    let Some(path) = path else { return bare(StatusCode::NOT_FOUND) };
    match files.serve(Path::new(&path), request.headers().get(header::RANGE).and_then(|r| r.to_str().ok())) {
        Ok(p) => { let mut r = open().header(header::CONTENT_TYPE, p.kind).header(header::CONTENT_LENGTH, p.data.len()); if p.partial { r = r.status(StatusCode::PARTIAL_CONTENT).header(header::CONTENT_RANGE, format!("bytes {}-{}/{}", p.from, p.from + p.data.len() as u64 - 1, p.all)); } r.body(p.data).unwrap() }
        Err(Refused::Beyond(all)) => open().status(StatusCode::RANGE_NOT_SATISFIABLE).header(header::CONTENT_RANGE, format!("bytes */{all}")).body(vec![]).unwrap(),
        Err(Refused::Forbidden) => bare(StatusCode::FORBIDDEN),
        Err(Refused::Missing) => bare(StatusCode::NOT_FOUND),
    }
}

// --- what the page can ask for. Everything that touches the disk is async, so it never holds up the window ---
#[tauri::command(async)] fn list(files: State<Files>) -> Outcome<Vec<Info>> { files.list() }
#[tauri::command(async)] fn load(files: State<Files>, id: PathBuf) -> Outcome<Loaded> { files.load(&id) }
/// Which editor opens a project.
#[tauri::command(async)] fn kind(id: PathBuf) -> String { files::kind_of(&id) }
#[tauri::command(async)] fn save(files: State<Files>, project: Save) -> Outcome<Saved> { files.save(project) }
#[tauri::command(async)] fn remove(files: State<Files>, id: PathBuf) -> Outcome<()> { files.remove(&id) }
#[tauri::command(async)] fn reserve(files: State<Files>, name: String) -> PathBuf { files.reserve(&name) }
#[tauri::command(async)] fn own(files: State<Files>, id: PathBuf, name: String) -> Option<PathBuf> { files.own(&id, &name) }
#[tauri::command(async)] fn adopt(files: State<Files>, id: PathBuf, uri: String, name: String) -> Outcome<()> { files.adopt(&id, &uri, &name) }
#[tauri::command(async)] fn base(files: State<Files>) -> PathBuf { files.base() }
#[tauri::command(async)] fn open_own(files: State<Files>, id: PathBuf, name: String) -> Outcome<String> { files.open_own(&id, &name) }
/// The bytes come as they are, with where they go in the headers. As JSON they would be five times the size.
#[tauri::command(async)]
fn put(files: State<Files>, request: tauri::ipc::Request<'_>) -> Outcome<()> {
    let head = |n: &str| request.headers().get(n).and_then(|v| v.to_str().ok()); let (Some(key), Some(at)) = (head("key"), head("at").and_then(|v| v.parse().ok())) else { return problem("kind", "A piece without a place") };
    match request.body() { tauri::ipc::InvokeBody::Raw(data) => files.put(key, data, at), _ => problem("kind", "A piece without bytes") }
}
#[tauri::command(async)] fn close(files: State<Files>, key: String) -> Outcome<PathBuf> { files.close(&key) }
#[tauri::command(async)] fn discard(files: State<Files>, key: String) { files.drop_file(&key) }
#[tauri::command(async)]
fn show(app: AppHandle, files: State<Files>, file: PathBuf) { if files.wrote(&file) { #[cfg(desktop)] { use tauri_plugin_opener::OpenerExt; let _ = app.opener().reveal_item_in_dir(file); } #[cfg(mobile)] let _ = app; } }
/// The project this app was opened with. From now on the page hears about others by itself.
#[tauri::command] fn waiting(now: State<Now>) -> Option<PathBuf> { *now.listening.lock().unwrap() = true; now.waiting.lock().unwrap().take() }

fn local(p: FilePath) -> Option<PathBuf> { p.into_path().ok() }
#[tauri::command]
async fn choose_base(app: AppHandle) -> Outcome<PathBuf> {
    #[cfg(desktop)] if let Some(p) = { let (tx, rx) = std::sync::mpsc::channel(); app.dialog().file().set_directory(app.state::<Files>().base()).pick_folder(move |p| { let _ = tx.send(p); }); tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.ok().flatten() }.and_then(local) { app.state::<Files>().set_base(p)?; }
    Ok(app.state::<Files>().base())
}
async fn pick(app: &AppHandle, about: &str, endings: Vec<&'static str>, many: bool) -> Vec<PathBuf> {
    let (tx, rx) = std::sync::mpsc::channel(); let ask = app.dialog().file().add_filter(about, &endings);
    if many { ask.pick_files(move |l| { let _ = tx.send(l.unwrap_or_default()); }); } else { ask.pick_file(move |p| { let _ = tx.send(p.into_iter().collect()); }); }
    tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or_default()).await.unwrap_or_default().into_iter().filter_map(local).collect()
}
#[tauri::command] async fn pick_project(app: AppHandle) -> Option<PathBuf> { pick(&app, "Projects", vec![EXT], false).await.pop() }
#[tauri::command]
async fn pick_media(app: AppHandle, kinds: Vec<String>, many: bool) -> Vec<Chosen> {
    let all: [(&str, &[&str]); 3] = [("video", &["mp4", "m4v", "mov", "webm", "mkv", "ts", "mts", "m2ts"]), ("audio", &["mp3", "m4a", "aac", "wav", "flac", "ogg", "opus", "aif", "aiff"]), ("image", &["png", "jpg", "jpeg", "webp", "gif", "avif", "svg", "bmp", "psd", "psb"])];
    let endings = all.iter().filter(|(k, _)| kinds.iter().any(|x| x == k)).flat_map(|(_, e)| e.iter().copied()).collect(); let picked = pick(&app, "Media", endings, many).await; let files = app.state::<Files>(); picked.iter().filter_map(|p| files.choose(p)).collect()
}
/// Asks where an export goes. A phone has no such question: there it lands in the app's folder, which the Files app shows.
#[tauri::command]
async fn open_export(app: AppHandle, name: String) -> Outcome<Option<(String, PathBuf)>> {
    let name = Path::new(&name).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(); let ext = Path::new(&name).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    #[cfg(desktop)] let to = {
        let last = app.state::<Now>().exports.lock().unwrap().clone().or_else(|| app.path().video_dir().ok()); let (tx, rx) = std::sync::mpsc::channel(); let mut ask = app.dialog().file().set_file_name(&name).add_filter(ext.to_uppercase(), &[&ext]);
        if let Some(d) = last { ask = ask.set_directory(d); } ask.save_file(move |p| { let _ = tx.send(p); }); tauri::async_runtime::spawn_blocking(move || rx.recv().ok().flatten()).await.ok().flatten().and_then(local)
    };
    #[cfg(mobile)] let to = { let _ = ext; let dir = app.state::<Files>().base().join("Exports"); (1..).map(|n| if n == 1 { dir.join(&name) } else { dir.join(format!("{n} {name}")) }).find(|p| !p.exists()) };
    let Some(to) = to else { return Ok(None) }; *app.state::<Now>().exports.lock().unwrap() = to.parent().map(Path::to_path_buf);
    Ok(Some((app.state::<Files>().open(to.clone())?, to)))
}
/// Keys for AI services are kept by the system: Keychain, Credential Manager or Secret Service. One entry for each, as some systems allow little in one.
fn kept(e: keyring::Error) -> Problem { Problem { code: "keys".into(), message: format!("This device can’t keep keys safely, so they last until the app closes ({e})") } }
#[tauri::command(async)]
fn keys(services: Vec<String>) -> Vec<String> { services.iter().filter_map(|s| keyring::Entry::new(SERVICE, s).ok()?.get_password().ok()).collect() }
#[tauri::command(async)]
fn keep_keys(services: Vec<String>, list: Vec<(String, String)>) -> Outcome<()> {
    for s in services.iter().filter(|s| !list.iter().any(|(k, _)| k == *s)) { if let Ok(e) = keyring::Entry::new(SERVICE, s) { let _ = e.delete_credential(); } }
    for (s, v) in list { keyring::Entry::new(SERVICE, &s).and_then(|e| e.set_password(&v)).map_err(kept)?; } Ok(())
}

// --- opening and closing ---
fn opened(app: &AppHandle, file: PathBuf) {
    if file.extension().is_none_or(|e| e != EXT) { return; } let now = app.state::<Now>();
    if *now.listening.lock().unwrap() { let _ = app.emit("open", file); } else { *now.waiting.lock().unwrap() = Some(file); }
}
/// The page has written its last changes, or says why it couldn't.
#[tauri::command]
async fn leave(app: AppHandle, failed: Option<String>, exporting: bool) {
    #[cfg(desktop)] {
        use tauri_plugin_dialog::{MessageDialogButtons as B, MessageDialogKind as K};
        let ask = |title: &str, message: String, yes: &str, no: &str| { let (tx, rx) = std::sync::mpsc::channel(); app.dialog().message(message).title(title).kind(K::Warning).buttons(B::OkCancelCustom(yes.into(), no.into())).show(move |v| { let _ = tx.send(v); }); async { tauri::async_runtime::spawn_blocking(move || rx.recv().unwrap_or(false)).await.unwrap_or(false) } };
        if exporting && !ask("An export is still running", "Closing now stops it and removes the unfinished file.".into(), "Stop and close", "Keep going").await { return; }
        if let Some(why) = failed { if !ask("The last changes are not saved", why, "Close anyway", "Go back").await { return; } }
        app.state::<Files>().drop_all(); *app.state::<Now>().leaving.lock().unwrap() = true; app.exit(0);
    }
    #[cfg(mobile)] { let _ = (app, failed, exporting); }
}

#[cfg(desktop)]
fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItemBuilder, PredefinedMenuItem as P, SubmenuBuilder};
    let say = |id: &str, label: &str, key: &str| { let b = MenuItemBuilder::with_id(id, label); if key.is_empty() { b.build(app) } else { b.accelerator(key).build(app) } }; let name = app.package_info().name.clone();
    let mut file = SubmenuBuilder::new(app, "File").items(&[&say("apps", "All Apps", "CmdOrCtrl+Shift+H")?, &say("projects", "Projects", "CmdOrCtrl+Shift+O")?, &say("pick", "Open…", "CmdOrCtrl+O")?]).separator().item(&say("save", "Save", "CmdOrCtrl+S")?);
    if !cfg!(target_os = "macos") { file = file.separator().item(&say("quit", "Quit", "CmdOrCtrl+Q")?); }
    // The editor hears its keys first. These are for text fields, and for people who use the menu.
    let edit = SubmenuBuilder::new(app, "Edit").items(&[&say("undo", "Undo", "CmdOrCtrl+Z")?, &say("redo", "Redo", "CmdOrCtrl+Shift+Z")?]).separator().cut().copy().paste().select_all().build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().item(&P::fullscreen(app, None)?).build()?; let file = file.build()?;
    if cfg!(target_os = "macos") {
        // Not the system's own Quit: that one ends the app before the last changes are written.
        let own = SubmenuBuilder::new(app, &name).item(&P::about(app, None, None)?).separator().services().separator().hide().hide_others().show_all().separator().item(&say("quit", &format!("Quit {name}"), "Cmd+Q")?).build()?;
        Menu::with_items(app, &[&own, &file, &edit, &window])
    } else { Menu::with_items(app, &[&file, &edit, &window]) }
}

/// Where projects go until someone chooses another place, and how one is thrown away.
fn home(app: &AppHandle) -> tauri::Result<PathBuf> {
    if let Some(p) = std::env::var_os("EDITOR_HOME").filter(|_| cfg!(debug_assertions)) { return Ok(p.into()); }
    // On a phone this is the folder the Files app shows.
    if cfg!(mobile) { app.path().document_dir() } else { Ok(app.path().video_dir().or_else(|_| app.path().document_dir())?.join(&app.package_info().name)) }
}
#[cfg(desktop)] fn trash(p: &Path) -> Outcome<()> { trash::delete(p).or_else(|e| problem("trash", e.to_string())) }
#[cfg(mobile)] fn trash(p: &Path) -> Outcome<()> { Ok(if p.is_dir() { std::fs::remove_dir_all(p)? } else { std::fs::remove_file(p)? }) }

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut app = tauri::Builder::default();
    #[cfg(desktop)] { app = app.plugin(tauri_plugin_single_instance::init(|app, argv, _| { if let Some(w) = app.get_webview_window("main") { let _ = w.unminimize(); let _ = w.set_focus(); } if let Some(f) = argv.iter().skip(1).map(PathBuf::from).find(|p| p.is_file()) { opened(app, f); } })); }
    app = app.plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_opener::init()).manage(Now::default())
        .register_asynchronous_uri_scheme_protocol("disk", disk)
        .invoke_handler(tauri::generate_handler![list, load, kind, save, remove, reserve, own, adopt, base, choose_base, pick_project, pick_media, open_own, open_export, put, close, discard, show, keys, keep_keys, waiting, leave])
        .setup(|app| {
            let h = app.handle(); let data = std::env::var_os("EDITOR_DATA").filter(|_| cfg!(debug_assertions)).map(PathBuf::from).map_or_else(|| h.path().app_data_dir(), Ok)?; app.manage(Files::new(data, home(h)?, trash));
            #[cfg(desktop)] { app.set_menu(menu(h)?)?; app.on_menu_event(|app, e| { if e.id() == "quit" { let _ = app.emit("flush", ()); } else { let _ = app.emit("menu", e.id().0.clone()); } });
                if let Some(f) = std::env::args_os().skip(1).map(PathBuf::from).find(|p| p.is_file()) { opened(h, f); } }
            // Links open in the browser. The window never shows anything but the editor.
            let go = h.clone(); let window = tauri::WebviewWindowBuilder::from_config(h, &app.config().app.windows[0])?
                .on_navigation(|to| to.scheme() == "tauri" || to.host_str().is_some_and(|h| h == "tauri.localhost" || (cfg!(debug_assertions) && h == "localhost")) || to.scheme() == "about" || to.scheme() == "blob")
                .on_new_window(move |to, _| { if matches!(to.scheme(), "http" | "https") { use tauri_plugin_opener::OpenerExt; let _ = go.opener().open_url(to.as_str(), None::<&str>); } tauri::webview::NewWindowResponse::Deny });
            window.build()?; Ok(())
        })
        .on_window_event(|window, event| match event {
            #[cfg(desktop)] tauri::WindowEvent::CloseRequested { api, .. } if !*window.state::<Now>().leaving.lock().unwrap() => { api.prevent_close(); let _ = window.emit("flush", ()); }
            // The page gets addresses it can use, never the paths.
            tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) => { if let Some(p) = paths.iter().find(|p| p.extension().is_some_and(|e| e == EXT)) { opened(window.app_handle(), p.clone()); } else { let files = window.state::<Files>(); let list: Vec<Chosen> = paths.iter().filter_map(|p| files.choose(p)).collect(); let at = position.to_logical::<f64>(window.scale_factor().unwrap_or(1.0)); let _ = window.emit("dropped", (list, at.x, at.y)); } }
            _ => {}
        });
    app.build(tauri::generate_context!()).expect("the app could not start").run(|_app, _event| {
        #[cfg(any(target_os = "macos", target_os = "ios"))] if let tauri::RunEvent::Opened { urls } = _event { for u in urls { if let Some(p) = path_of(u.as_str()) { opened(_app, p); } } }
    });
    #[cfg(not(any(target_os = "macos", target_os = "ios")))] let _ = path_of;
}
