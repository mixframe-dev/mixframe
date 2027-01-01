//! Projects and media on the disk. Nothing of Tauri in it, so it can be tested by itself.
//!
//! ```text
//! My film/
//!   My film.mixframe    the project
//!   Media/             what was recorded or generated for it
//!   Backups/           earlier versions
//! ```
//!
//! Footage stays where it is. The project names it by its path, `file:///Volumes/Card/A001.mov`, and by the way there from the project,
//! so a folder that is moved, or a disk that mounts under another name, still finds its media.

use serde::{Deserialize, Serialize};
use serde_json::{value::RawValue, Map, Value};
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use url::Url;

pub const EXT: &str = "mixframe";
const MEDIA: &str = "Media";
const BACKUPS: &str = "Backups";
const KEEP: usize = 20;
const EVERY: Duration = Duration::from_secs(600);
const RECENT: usize = 40;
/// The most that is read for one request. The page asks again for what comes next, so a film is never in memory as a whole.
pub const PIECE: u64 = 4 * 1024 * 1024;

/// What the page may read, and as what. Anything else on the disk is out of its reach.
pub fn type_of(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_lowercase().as_str() {
        "mp4" | "m4v" => "video/mp4", "mov" => "video/quicktime", "webm" => "video/webm", "mkv" => "video/x-matroska", "ts" | "mts" | "m2ts" => "video/mp2t",
        "mp3" => "audio/mpeg", "m4a" => "audio/mp4", "aac" => "audio/aac", "wav" => "audio/wav", "flac" => "audio/flac", "ogg" | "opus" => "audio/ogg", "aif" | "aiff" => "audio/aiff",
        "png" => "image/png", "jpg" | "jpeg" => "image/jpeg", "webp" => "image/webp", "gif" => "image/gif", "avif" => "image/avif", "svg" => "image/svg+xml", "bmp" => "image/bmp",
        "ttf" => "font/ttf", "otf" => "font/otf", "woff" => "font/woff", "woff2" => "font/woff2", "psd" | "psb" => "image/vnd.adobe.photoshop", "json" => "application/json", "lottie" => "application/zip", "cube" => "text/plain",
        _ => return None,
    })
}

/// An error with a code the page can act on.
#[derive(Debug, Serialize)]
pub struct Problem { pub code: String, pub message: String }
pub type Outcome<T> = Result<T, Problem>;
pub fn problem<T>(code: &str, message: impl Into<String>) -> Outcome<T> { Err(Problem { code: code.into(), message: message.into() }) }
impl From<io::Error> for Problem {
    fn from(e: io::Error) -> Self {
        let full = e.kind() == io::ErrorKind::StorageFull;
        Problem { code: if full { "full" } else { "io" }.into(), message: if full { "The disk is full".into() } else { e.to_string() } }
    }
}
impl From<serde_json::Error> for Problem { fn from(e: serde_json::Error) -> Self { Problem { code: "json".into(), message: e.to_string() } } }

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Info { pub id: PathBuf, pub name: String, /** Which editor it is for. */ pub kind: String, pub updated_at: String, #[serde(skip_serializing_if = "Option::is_none")] pub thumb: Option<PathBuf>, #[serde(skip_serializing_if = "Option::is_none")] pub shot: Option<u64> }
#[derive(Debug, Serialize)]
pub struct Loaded { pub id: PathBuf, pub name: String, pub kind: String, pub scene: String, pub version: String, pub missing: Vec<String> }
#[derive(Debug, Serialize, PartialEq)]
pub struct Saved { pub id: PathBuf, pub version: String }
#[derive(Debug, Deserialize)]
pub struct Save { pub id: PathBuf, pub name: String, #[serde(default)] pub kind: Option<String>, pub scene: String, pub version: Option<String>, pub thumb: Option<Vec<u8>> }
/// A file the person chose, as the page gets to know it.
#[derive(Debug, Clone, Serialize)]
pub struct Chosen { pub uri: String, pub name: String, pub size: u64, #[serde(rename = "type")] pub kind: String }
/// The app's own notes.
#[derive(Default, Serialize, Deserialize)]
struct Notes { #[serde(default)] recent: Vec<PathBuf>, #[serde(default)] base: Option<PathBuf> }
/// A project file. The scene is passed on as it is written, never taken apart.
#[derive(Deserialize)]
struct Project { #[serde(default)] version: u64, #[serde(default)] media: HashMap<String, String>, scene: Option<Box<RawValue>> }
struct Writer { file: File, part: PathBuf, to: PathBuf }
/// A part of a file, ready to send.
pub struct Piece { pub data: Vec<u8>, pub from: u64, pub all: u64, pub kind: &'static str, pub partial: bool }
#[derive(Debug, PartialEq)]
pub enum Refused { Forbidden, Missing, Beyond(u64) }

/// A name every system takes.
pub fn tidy(name: &str) -> String {
    let clean: String = name.chars().map(|c| if "\\/:*?\"<>|".contains(c) || c.is_control() { ' ' } else { c }).collect();
    let words = clean.split_whitespace().collect::<Vec<_>>().join(" ");
    let out: String = words.trim_matches(|c| c == '.' || c == ' ').chars().take(80).collect();
    if out.trim().is_empty() { "Untitled".into() } else { out.trim_end().into() }
}
fn stem(p: &Path) -> String { p.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default() }
fn folder(p: &Path) -> PathBuf { p.parent().map(Path::to_path_buf).unwrap_or_default() }
fn is_project(p: &Path) -> bool { p.extension().is_some_and(|e| e == EXT) }
fn only_project(p: &Path) -> Outcome<()> { if is_project(p) && p.is_absolute() { Ok(()) } else { problem("kind", "That is not a project of this app") } }
/// Which editor a project is for. It is written at the start of the file, so a long project isn't read for it. Those without it are films.
pub fn kind_of(id: &Path) -> String {
    let mut start = vec![]; let _ = File::open(id).and_then(|f| f.take(200).read_to_end(&mut start)); let text = String::from_utf8_lossy(&start);
    text.strip_prefix(r#"{"format":1,"kind":""#).and_then(|t| t.split('"').next()).filter(|k| plain(k)).unwrap_or("video").to_string()
}
fn plain(kind: &str) -> bool { !kind.is_empty() && kind.len() <= 40 && kind.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') }
fn unique() -> String { static N: AtomicU64 = AtomicU64::new(0); format!("{:x}{:x}", SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0), N.fetch_add(1, Ordering::Relaxed)) }
fn iso(t: SystemTime) -> String { time::OffsetDateTime::from(t).format(&time::format_description::well_known::Rfc3339).unwrap_or_default() }

/// Every file a saved scene names, by where its address begins and ends.
fn links(scene: &str) -> Vec<(usize, usize)> {
    let (mut out, mut at) = (vec![], 0);
    while let Some(i) = scene[at..].find("file:///") {
        let from = at + i;
        let to = scene[from..].find(|c: char| c == '"' || c == '\\' || c == '#' || c.is_whitespace()).map_or(scene.len(), |n| from + n);
        out.push((from, to));
        at = to.max(from + 8);
    }
    out
}
pub fn links_in(scene: &str) -> Vec<String> { let mut seen = HashSet::new(); links(scene).into_iter().map(|(a, b)| scene[a..b].to_string()).filter(|u| seen.insert(u.clone())).collect() }
fn relinked(scene: &str, to: &HashMap<String, String>) -> String {
    let (mut out, mut at) = (String::with_capacity(scene.len()), 0);
    for (a, b) in links(scene) { out.push_str(&scene[at..a]); out.push_str(to.get(&scene[a..b]).map_or(&scene[a..b], |s| s)); at = b; }
    out.push_str(&scene[at..]); out
}
pub fn path_of(uri: &str) -> Option<PathBuf> { Url::parse(uri).ok()?.to_file_path().ok() }
fn uri_of(path: &Path) -> Option<String> { Url::from_file_path(path).ok().map(String::from) }
/// The way from a folder to a file, with forward slashes. None across disks.
fn way(from: &Path, to: &Path) -> Option<String> {
    let (a, b): (Vec<_>, Vec<_>) = (from.components().collect(), to.components().collect());
    if a.first() != b.first() { return None; }
    let same = a.iter().zip(&b).take_while(|(x, y)| x == y).count();
    let mut out: Vec<String> = vec!["..".into(); a.len() - same];
    out.extend(b[same..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned()));
    Some(out.join("/"))
}
/// Follows such a way. Doesn't look at the disk.
fn follow(from: &Path, way: &str) -> PathBuf {
    let mut out = from.to_path_buf();
    for c in Path::new(way).components() { match c { Component::ParentDir => { out.pop(); } Component::Normal(n) => out.push(n), _ => {} } }
    out
}
/// Writes beside the old file, then puts the new one in its place, so a crash or a full disk never leaves half a project.
pub fn replace(file: &Path, data: &[u8]) -> Outcome<()> {
    let next = folder(file).join(format!(".{}.{}.tmp", file.file_name().unwrap_or_default().to_string_lossy(), unique()));
    let done = File::create(&next).and_then(|mut f| f.write_all(data).and_then(|_| f.sync_all())).and_then(|_| fs::rename(&next, file));
    if done.is_err() { let _ = fs::remove_file(&next); }
    Ok(done?)
}

pub struct Files {
    data: PathBuf, home: PathBuf, trash: fn(&Path) -> Outcome<()>,
    notes: Mutex<Option<Notes>>, allowed: Mutex<HashSet<PathBuf>>, writers: Mutex<HashMap<String, Writer>>, finished: Mutex<HashSet<PathBuf>>, saving: Mutex<()>,
}
impl Files {
    /// `data` is a folder for the app's own notes, `home` where projects go until someone chooses another.
    pub fn new(data: PathBuf, home: PathBuf, trash: fn(&Path) -> Outcome<()>) -> Self { Files { data, home, trash, notes: Mutex::new(None), allowed: Mutex::default(), writers: Mutex::default(), finished: Mutex::default(), saving: Mutex::new(()) } }

    // --- the app's notes ---
    fn noted<T>(&self, use_: impl FnOnce(&mut Notes) -> (T, bool)) -> Outcome<T> {
        let mut held = self.notes.lock().unwrap(); let path = self.data.join("projects.json");
        let notes = held.get_or_insert_with(|| fs::read(&path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default());
        let (out, changed) = use_(notes);
        if changed { fs::create_dir_all(&self.data)?; replace(&path, &serde_json::to_vec(notes)?)?; }
        Ok(out)
    }
    pub fn base(&self) -> PathBuf { self.noted(|n| (n.base.clone(), false)).ok().flatten().unwrap_or_else(|| self.home.clone()) }
    pub fn set_base(&self, to: PathBuf) -> Outcome<()> { self.noted(|n| { n.base = Some(to); ((), true) }) }
    // On a phone the app's folder moves with every update, so what lies in it is kept as the way there.
    fn short(&self, id: &Path) -> PathBuf { id.strip_prefix(&self.home).map(Path::to_path_buf).unwrap_or_else(|_| id.to_path_buf()) }
    fn long(&self, id: &Path) -> PathBuf { self.home.join(id) }
    fn remember(&self, id: &Path) -> Outcome<()> { let s = self.short(id); self.noted(|n| { if n.recent.first() == Some(&s) { return ((), false); } n.recent.retain(|x| *x != s); n.recent.insert(0, s); n.recent.truncate(RECENT); ((), true) }) }
    fn picture(&self, id: &Path) -> PathBuf { let mut h: u64 = 0xcbf29ce484222325; for b in self.short(id).to_string_lossy().bytes() { h = (h ^ b as u64).wrapping_mul(0x100000001b3); } self.data.join("Pictures").join(format!("{h:016x}.jpg")) }
    pub fn allow(&self, p: &Path) { self.allowed.lock().unwrap().insert(p.to_path_buf()); }

    // --- projects ---
    pub fn list(&self) -> Outcome<Vec<Info>> {
        let mut found: HashSet<PathBuf> = self.noted(|n| (n.recent.clone(), false))?.iter().map(|p| self.long(p)).collect();
        for d in fs::read_dir(self.base()).into_iter().flatten().flatten() { let p = d.path(); if p.is_dir() { let inner = p.join(format!("{}.{EXT}", d.file_name().to_string_lossy())); if inner.is_file() { found.insert(inner); } else { found.extend(fs::read_dir(&p).into_iter().flatten().flatten().map(|e| e.path()).filter(|e| is_project(e))); } } else if is_project(&p) { found.insert(p); } }
        let mut out: Vec<Info> = found.into_iter().filter_map(|id| {
            let at = fs::metadata(&id).ok()?.modified().ok()?; let picture = self.picture(&id); let shot = fs::metadata(&picture).and_then(|m| m.modified()).ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64);
            if shot.is_some() { self.allow(&picture); }
            Some(Info { name: stem(&id), kind: kind_of(&id), id, updated_at: iso(at), thumb: shot.map(|_| picture), shot })
        }).collect();
        out.sort_by(|a, b| b.updated_at.cmp(&a.updated_at)); Ok(out)
    }
    fn read(&self, id: &Path) -> Outcome<Project> {
        only_project(id)?;
        let text = match fs::read(id) { Ok(t) => t, Err(e) if e.kind() == io::ErrorKind::NotFound => return problem("gone", "This project was moved or removed"), Err(e) => return Err(e.into()) };
        serde_json::from_slice(&text).or_else(|_| problem("damaged", format!("This project file is damaged. Earlier versions are in the {BACKUPS} folder beside it")))
    }
    /// Opens a project, and lets the page read the media it names. Media that moved along with the project is found again.
    pub fn load(&self, id: &Path) -> Outcome<Loaded> {
        let p = self.read(id)?; let dir = folder(id); let (mut missing, mut moved) = (vec![], HashMap::new());
        let mut scene = p.scene.map(|s| serde_json::from_str::<String>(s.get()).unwrap_or_else(|_| s.get().to_string())).unwrap_or_default();
        for uri in links_in(&scene) {
            let known = path_of(&uri); let mut file = known.clone().filter(|f| f.exists());
            if file.is_none() { if let Some(near) = p.media.get(&uri).map(|w| follow(&dir, w)).filter(|n| type_of(n).is_some() && n.exists()) { if let Some(u) = uri_of(&near) { moved.insert(uri.clone(), u); file = Some(near); } } }
            if file.is_none() { missing.push(uri); }
            if let Some(f) = file.or(known).filter(|f| type_of(f).is_some()) { self.allow(&f); }
        }
        if !moved.is_empty() { scene = relinked(&scene, &moved); }
        self.remember(id)?;
        Ok(Loaded { id: id.to_path_buf(), name: stem(id), kind: kind_of(id), scene, version: p.version.to_string(), missing })
    }
    /// One save at a time. A save that started from an older version than the one on the disk is refused.
    pub fn save(&self, s: Save) -> Outcome<Saved> {
        only_project(&s.id)?; let _one = self.saving.lock().unwrap();
        let old = if s.id.exists() { Some(self.read(&s.id)?) } else { None }; let was = old.as_ref().map_or(0, |p| p.version); let dir = folder(&s.id);
        if old.is_some() && s.version.as_ref().is_some_and(|v| *v != was.to_string()) { return problem("conflict", "A newer version was saved somewhere else"); }
        let name = tidy(&s.name); let named = dir.join(format!("{name}.{EXT}")); let same = named.to_string_lossy().to_lowercase() == s.id.to_string_lossy().to_lowercase();
        if !same && named.exists() { return problem("taken", format!("There is already a project called “{name}” there")); }
        fs::create_dir_all(&dir)?; if old.is_some() { self.back_up(&s.id)?; }
        let media: Map<String, Value> = links_in(&s.scene).into_iter().filter_map(|u| { let w = way(&dir, &path_of(&u)?)?; Some((u, Value::String(w))) }).collect();
        let scene = if serde_json::from_str::<&RawValue>(&s.scene).is_ok() { s.scene } else { serde_json::to_string(&s.scene)? };
        let kind = s.kind.filter(|k| plain(k)).unwrap_or_else(|| if old.is_some() { kind_of(&s.id) } else { "video".into() });
        replace(&s.id, format!(r#"{{"format":1,"kind":"{kind}","version":{},"updatedAt":"{}","media":{},"scene":{scene}}}"#, was + 1, iso(SystemTime::now()), serde_json::to_string(&media)?).as_bytes())?;
        if let Some(t) = s.thumb { let p = self.picture(&s.id); let _ = fs::create_dir_all(folder(&p)); let _ = replace(&p, &t); }
        // A new name is a new file name, as anywhere else. The folder and its media stay, so nothing that points to them breaks.
        if named != s.id { fs::rename(&s.id, &named)?; let _ = fs::rename(self.picture(&s.id), self.picture(&named)); let (a, b) = (self.short(&s.id), self.short(&named)); self.noted(|n| { n.recent.retain(|x| *x != a && *x != b); ((), false) })?; }
        self.remember(&named)?;
        Ok(Saved { id: named, version: (was + 1).to_string() })
    }
    /// Keeps the version that is about to be replaced, at most one every ten minutes.
    fn back_up(&self, id: &Path) -> Outcome<()> {
        let dir = folder(id).join(BACKUPS); let start = format!("{} 2", stem(id));
        let mut mine: Vec<PathBuf> = fs::read_dir(&dir).into_iter().flatten().flatten().map(|e| e.path()).filter(|p| is_project(p) && stem(p).starts_with(&start)).collect(); mine.sort();
        if let Some(last) = mine.last() { if fs::metadata(last).and_then(|m| m.modified()).ok().and_then(|t| t.elapsed().ok()).is_some_and(|a| a < EVERY) { return Ok(()); } }
        fs::create_dir_all(&dir)?; let t = time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
        let to = dir.join(format!("{} {:04}-{:02}-{:02} {:02}.{:02}.{:02}.{EXT}", stem(id), t.year(), t.month() as u8, t.day(), t.hour(), t.minute(), t.second()));
        // Written anew rather than copied: a copy keeps the old date on some systems.
        fs::write(to, fs::read(id)?)?;
        for old in mine.iter().take((mine.len() + 1).saturating_sub(KEEP)) { let _ = fs::remove_file(old); }
        Ok(())
    }
    pub fn remove(&self, id: &Path) -> Outcome<()> {
        only_project(id)?; let dir = folder(id); let mine = |n: &str| n == format!("{}.{EXT}", stem(id)) || n == MEDIA || n == BACKUPS || n == ".DS_Store";
        // A folder that holds only this project goes as a whole. In any other folder, only the project file does.
        let own = dir.parent() == Some(self.base().as_path()) && fs::read_dir(&dir)?.flatten().all(|e| mine(&e.file_name().to_string_lossy()));
        (self.trash)(if own { &dir } else { id })?; let _ = fs::remove_file(self.picture(id)); let s = self.short(id);
        self.noted(|n| { n.recent.retain(|x| *x != s); ((), true) })
    }
    /// Where a new project of this name goes. Nothing is made yet.
    pub fn reserve(&self, name: &str) -> PathBuf { let (base, name) = (self.base(), tidy(name)); (1..).map(|n| if n == 1 { name.clone() } else { format!("{name} {n}") }).find(|s| !base.join(s).exists()).map(|s| base.join(&s).join(format!("{s}.{EXT}"))).unwrap() }

    // --- media ---
    /// For a file the person chose. The page can read it from now on.
    pub fn choose(&self, path: &Path) -> Option<Chosen> { let kind = type_of(path)?; if !path.is_absolute() { return None; } self.allow(path); Some(Chosen { uri: uri_of(path)?, name: path.file_name()?.to_string_lossy().into_owned(), size: fs::metadata(path).ok()?.len(), kind: kind.into() }) }
    fn media(id: &Path, name: &str) -> Outcome<PathBuf> { only_project(id)?; match Path::new(name).file_name() { Some(n) if type_of(Path::new(n)).is_some() => Ok(folder(id).join(MEDIA).join(n)), _ => problem("kind", "This kind of file cannot be kept with a project") } }
    /// A file kept with the project.
    pub fn own(&self, id: &Path, name: &str) -> Option<PathBuf> { let f = Self::media(id, name).ok().filter(|f| f.is_file())?; self.allow(&f); Some(f) }
    /// Copies a chosen file in, for systems where other places can't be read again later.
    pub fn adopt(&self, id: &Path, uri: &str, name: &str) -> Outcome<()> { let from = path_of(uri).filter(|p| self.allowed.lock().unwrap().contains(p)); let Some(from) = from else { return problem("gone", "This file can’t be read any more") }; let to = Self::media(id, name)?; fs::create_dir_all(folder(&to))?; fs::copy(from, to)?; Ok(()) }
    /// The part that is asked for, or as much of it as fits in one piece.
    pub fn serve(&self, file: &Path, range: Option<&str>) -> Result<Piece, Refused> {
        if !self.allowed.lock().unwrap().contains(file) { return Err(Refused::Forbidden); }
        let mut f = File::open(file).map_err(|_| Refused::Missing)?; let all = f.metadata().map_err(|_| Refused::Missing)?.len(); let kind = type_of(file).unwrap_or("application/octet-stream");
        let wanted = range.and_then(|r| r.strip_prefix("bytes=")).and_then(|r| r.split_once('-')).and_then(|(a, b)| match (a.parse::<u64>(), b.parse::<u64>()) { (Ok(a), Ok(b)) => Some((a, b)), (Ok(a), _) => Some((a, u64::MAX)), (_, Ok(n)) => Some((all.saturating_sub(n), u64::MAX)), _ => None });
        let (from, to) = match wanted { Some((a, _)) if a >= all => return Err(Refused::Beyond(all)), Some((a, b)) if b < a => return Err(Refused::Beyond(all)), Some((a, b)) => (a, b.min(all - 1).min(a + PIECE - 1)), None => (0, all.saturating_sub(1)) };
        let mut data = Vec::with_capacity(if all == 0 { 0 } else { (to - from + 1) as usize }); f.seek(SeekFrom::Start(from)).and_then(|_| f.take(if all == 0 { 0 } else { to - from + 1 }).read_to_end(&mut data)).map_err(|_| Refused::Missing)?;
        Ok(Piece { data, from, all, kind, partial: wanted.is_some() })
    }

    // --- writing, a piece at a time ---
    /// Opens a file to write. It gets its name once it is whole.
    pub fn open(&self, to: PathBuf) -> Outcome<String> { let dir = folder(&to); fs::create_dir_all(&dir)?; let key = unique(); let part = dir.join(format!(".{}.{key}.part", to.file_name().unwrap_or_default().to_string_lossy())); let file = OpenOptions::new().write(true).create_new(true).open(&part)?; self.writers.lock().unwrap().insert(key.clone(), Writer { file, part, to }); Ok(key) }
    pub fn open_own(&self, id: &Path, name: &str) -> Outcome<String> { self.open(Self::media(id, name)?) }
    pub fn put(&self, key: &str, data: &[u8], at: u64) -> Outcome<()> { let mut all = self.writers.lock().unwrap(); let Some(w) = all.get_mut(key) else { return problem("closed", "This file is no longer open") }; w.file.seek(SeekFrom::Start(at))?; Ok(w.file.write_all(data)?) }
    pub fn close(&self, key: &str) -> Outcome<PathBuf> { let Some(w) = self.writers.lock().unwrap().remove(key) else { return problem("closed", "This file is no longer open") }; w.file.sync_all()?; drop(w.file); fs::rename(&w.part, &w.to)?; self.finished.lock().unwrap().insert(w.to.clone()); Ok(w.to) }
    pub fn drop_file(&self, key: &str) { if let Some(w) = self.writers.lock().unwrap().remove(key) { drop(w.file); let _ = fs::remove_file(w.part); } }
    pub fn drop_all(&self) { let keys: Vec<String> = self.writers.lock().unwrap().keys().cloned().collect(); for k in keys { self.drop_file(&k); } }
    /// Whether this app wrote it in this visit.
    pub fn wrote(&self, file: &Path) -> bool { self.finished.lock().unwrap().contains(file) }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn trash(p: &Path) -> Outcome<()> { Ok(if p.is_dir() { fs::remove_dir_all(p)? } else { fs::remove_file(p)? }) }
    fn fresh() -> (tempfile::TempDir, Files) { let d = tempfile::tempdir().unwrap(); let f = Files::new(d.path().join("data"), d.path().join("Projects"), trash); (d, f) }
    fn save(f: &Files, id: &Path, name: &str, scene: &str, version: Option<&str>) -> Outcome<Saved> { f.save(Save { id: id.into(), name: name.into(), kind: None, scene: scene.into(), version: version.map(Into::into), thumb: None }) }
    fn film(dir: &Path) -> PathBuf { fs::create_dir_all(dir).unwrap(); let p = dir.join("A 001 é.mov"); fs::write(&p, "0123456789").unwrap(); p }
    fn code<T: std::fmt::Debug>(r: Outcome<T>) -> String { r.unwrap_err().code }
    #[test]
    fn a_project_says_which_editor_it_is_for() {
        let (_d, f) = fresh(); let film = f.reserve("Film"); save(&f, &film, "Film", "{}", None).unwrap(); let card = f.reserve("Card");
        let new = |kind: Option<&str>, version: Option<&str>| f.save(Save { id: card.clone(), name: "Card".into(), kind: kind.map(Into::into), scene: "{}".into(), version: version.map(Into::into), thumb: None });
        new(Some("image"), None).unwrap(); new(None, Some("1")).unwrap();
        assert_eq!(f.load(&card).unwrap().kind, "image"); assert_eq!(f.load(&film).unwrap().kind, "video");
        let mut all: Vec<_> = f.list().unwrap().into_iter().map(|p| (p.name, p.kind)).collect(); all.sort(); assert_eq!(all, [("Card".into(), "image".into()), ("Film".into(), "video".into())]);
        new(Some("no\"pe"), Some("2")).unwrap(); assert_eq!(kind_of(&card), "image");
        fs::write(&film, r#"{"format":1,"version":3,"scene":{}}"#).unwrap(); assert_eq!(kind_of(&film), "video");
    }

    #[test]
    fn a_project_is_a_folder_with_one_file_in_it_and_opens_as_it_was_saved() {
        let (_d, f) = fresh(); let id = f.reserve("My: film"); assert!(id.ends_with("Projects/My film/My film.mixframe"));
        assert_eq!(save(&f, &id, "My: film", r#"{"clips":[]}"#, None).unwrap(), Saved { id: id.clone(), version: "1".into() });
        assert!(f.reserve("My film").ends_with("My film 2/My film 2.mixframe")); assert_eq!(f.load(&id).unwrap().scene, r#"{"clips":[]}"#); assert_eq!(f.list().unwrap().len(), 1);
    }
    #[test]
    fn a_save_from_an_older_version_is_refused() {
        let (_d, f) = fresh(); let id = f.reserve("Two"); save(&f, &id, "Two", r#"{"a":1}"#, None).unwrap(); save(&f, &id, "Two", r#"{"a":2}"#, Some("1")).unwrap();
        assert_eq!(code(save(&f, &id, "Two", r#"{"a":3}"#, Some("1"))), "conflict"); assert_eq!(f.load(&id).unwrap().scene, r#"{"a":2}"#);
    }
    #[test]
    fn keeps_earlier_versions_and_says_where_they_are() {
        let (_d, f) = fresh(); let id = f.reserve("Safe"); for n in 1..4 { save(&f, &id, "Safe", &format!(r#"{{"a":{n}}}"#), None).unwrap(); }
        let old: Vec<_> = fs::read_dir(folder(&id).join("Backups")).unwrap().flatten().collect(); assert_eq!(old.len(), 1); assert!(fs::read_to_string(old[0].path()).unwrap().contains(r#""a":1"#));
        fs::write(&id, "{\"half").unwrap(); let e = f.load(&id).unwrap_err(); assert!(e.message.contains("Backups")); assert!(!fs::read_dir(folder(&id)).unwrap().flatten().any(|e| e.file_name().to_string_lossy().ends_with(".tmp")));
    }
    #[test]
    fn a_new_name_renames_the_file_never_over_another_project() {
        let (_d, f) = fresh(); let id = f.reserve("One"); save(&f, &id, "One", "{}", None).unwrap(); let r = save(&f, &id, "Other", "{}", Some("1")).unwrap();
        assert!(r.id.ends_with("One/Other.mixframe")); assert!(!id.exists()); assert_eq!(f.list().unwrap().iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["Other"]);
        fs::write(folder(&r.id).join("Third.mixframe"), "{}").unwrap(); assert_eq!(code(save(&f, &r.id, "Third", "{}", Some("2"))), "taken"); assert_eq!(f.load(&r.id).unwrap().version, "2");
    }
    #[test]
    fn footage_stays_where_it_is_and_is_found_again_when_it_moved_with_the_project() {
        let (d, f) = fresh(); let id = f.reserve("Move"); let clip = film(&d.path().join("Projects/Footage")); let uri = f.choose(&clip).unwrap().uri; assert!(uri.ends_with("/A%20001%20%C3%A9.mov"));
        let scene = |u: &str| format!(r#"{{"clips":["{u}","track=1;{u}"]}}"#); assert_eq!(links_in(&scene(&uri)), [uri.clone()]); save(&f, &id, "Move", &scene(&uri), None).unwrap();
        let to = d.path().join("Moved"); fs::rename(d.path().join("Projects"), &to).unwrap(); let later = Files::new(d.path().join("later"), to.clone(), trash); let p = later.load(&to.join("Move/Move.mixframe")).unwrap();
        assert_eq!(p.scene, scene(&uri_of(&to.join("Footage/A 001 é.mov")).unwrap())); assert!(p.missing.is_empty());
        fs::remove_dir_all(to.join("Footage")).unwrap(); assert_eq!(later.load(&p.id).unwrap().missing.len(), 1);
    }
    #[test]
    fn serves_the_part_that_is_asked_for_and_only_files_that_were_chosen() {
        let (d, f) = fresh(); let clip = film(d.path()); let get = |r: Option<&str>| f.serve(&clip, r).map(|p| String::from_utf8(p.data).unwrap()); assert_eq!(get(None), Err(Refused::Forbidden)); f.choose(&clip);
        assert_eq!(get(None).unwrap(), "0123456789"); assert_eq!(get(Some("bytes=2-4")).unwrap(), "234"); assert_eq!(get(Some("bytes=7-")).unwrap(), "789"); assert_eq!(get(Some("bytes=-2")).unwrap(), "89"); assert_eq!(get(Some("bytes=10-")), Err(Refused::Beyond(10)));
        let large = d.path().join("large.mp4"); File::create(&large).unwrap().set_len(PIECE * 3).unwrap(); f.choose(&large); let p = f.serve(&large, Some("bytes=5-")).unwrap(); assert_eq!((p.data.len() as u64, p.from, p.all), (PIECE, 5, PIECE * 3));
        #[cfg(unix)] { assert!(f.choose(Path::new("/etc/passwd")).is_none()); let id = f.reserve("Bad"); save(&f, &id, "Bad", r#"["file:///etc/passwd"]"#, None).unwrap(); f.load(&id).unwrap(); assert!(matches!(f.serve(Path::new("/etc/passwd"), None), Err(Refused::Forbidden))); assert!(f.own(&id, "../../../A 001 é.mov").is_none()); }
    }
    #[test]
    fn a_written_file_appears_when_it_is_whole_and_never_when_it_was_stopped() {
        let (d, f) = fresh(); let out = d.path().join("out/film.mp4"); let k = f.open(out.clone()).unwrap(); f.put(&k, &[4, 5, 6], 3).unwrap(); f.put(&k, &[1, 2, 3], 0).unwrap(); assert!(!out.exists()); f.close(&k).unwrap(); assert_eq!(fs::read(&out).unwrap(), [1, 2, 3, 4, 5, 6]); assert!(f.wrote(&out));
        let k = f.open(d.path().join("out/no.mp4")).unwrap(); f.put(&k, &[0; 9], 0).unwrap(); f.drop_file(&k); assert_eq!(fs::read_dir(d.path().join("out")).unwrap().count(), 1); assert_eq!(code(f.put(&k, &[1], 0)), "closed");
    }
    #[test]
    fn deleting_takes_the_folder_only_when_nothing_else_is_in_it() {
        let (_d, f) = fresh(); let (a, b) = (f.reserve("A"), f.reserve("B")); save(&f, &a, "A", "{}", None).unwrap(); save(&f, &b, "B", "{}", None).unwrap(); fs::write(folder(&b).join("notes.txt"), "mine").unwrap();
        f.remove(&a).unwrap(); f.remove(&b).unwrap(); assert!(!folder(&a).exists()); assert!(folder(&b).join("notes.txt").exists()); assert!(!b.exists()); assert!(f.list().unwrap().is_empty());
    }
    #[test]
    fn recent_projects_survive_the_apps_folder_moving() {
        let (d, f) = fresh(); let id = f.reserve("Phone"); save(&f, &id, "Phone", "{}", None).unwrap(); fs::rename(d.path().join("Projects"), d.path().join("New")).unwrap();
        let g = Files::new(d.path().join("data"), d.path().join("New"), trash); assert_eq!(g.list().unwrap()[0].id, d.path().join("New/Phone/Phone.mixframe")); assert_eq!(g.list().unwrap().len(), 1);
    }
}
