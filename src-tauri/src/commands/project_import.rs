//! Import projects into the agent workspace (fork addition).
//!
//! A project that lives somewhere else (in the folder of another AI agent, in
//! a zip that was downloaded from one, in a repository) becomes a folder of
//! its own under `~/agent-workspace`, where the Coding Agent can work on it.
//!
//! The rules, each held by a test at the bottom of this file:
//!
//! * The original is only read. Nothing is moved, changed or deleted there.
//! * The copy lands in a NEW folder directly under the workspace. A name that
//!   is taken gets `-2`, `-3`. Nothing that exists is written into or replaced.
//! * The copy is built under a working name and renamed once it is whole, so
//!   a stopped or failed import leaves no half project behind.
//! * What is downloaded or rebuilt anyway stays out: `node_modules`, Python
//!   environments, caches. The history in `.git` comes along with a folder.
//! * A `.git` from a zip stays out: it can carry settings that start a
//!   program the moment anything asks git about the folder. So does a `.git`
//!   that only points at a history kept elsewhere: git in the copy would
//!   write into the original.
//! * Links are neither followed nor copied. A link can point anywhere on the
//!   disk, and the workspace is what an agent may read.
//! * A zip entry that would leave its folder refuses the whole archive.
//! * A folder or a zip can only be imported after the person picked it (or
//!   the folder it sits in) in the system's own dialog. The page cannot name
//!   a path.
//! * A repository is cloned over https or ssh only, without a sign-in inside
//!   the address, and git never gets a terminal to ask on.
//! * Files that usually hold keys are listed after the import, so the person
//!   can take them out of the copy before a cloud model works in the folder.

use once_cell::sync::Lazy;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::ffi::OsStr;
use std::io::{BufReader, ErrorKind, Read, Seek, Write};
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

use crate::os_error;

/// The event a running import reports on.
pub const PROGRESS_EVENT: &str = "project-import-progress";

/// What a stopped import answers with.
pub const STOPPED: &str = "Stopped. Nothing was imported.";

/// Folders that are downloaded or rebuilt from the project itself.
const LEFT_OUT: &[&str] = &[
    "node_modules", "__pycache__", ".pytest_cache", ".mypy_cache", ".ruff_cache", ".tox", ".gradle", ".next",
    ".nuxt", ".svelte-kit", ".turbo", ".parcel-cache", "__MACOSX",
];

/// A folder with one of these files in it is a Python environment or a cache
/// that says so itself (Cargo's `target` carries the second one).
const LEFT_OUT_MARKS: &[&str] = &["pyvenv.cfg", "CACHEDIR.TAG"];

/// What makes a folder look like one project, lower case, most telling first.
const PROJECT_MARKS: &[&str] = &[
    ".git", "package.json", "pyproject.toml", "cargo.toml", "go.mod", "pom.xml", "build.gradle", "build.gradle.kts",
    "composer.json", "gemfile", "requirements.txt", "setup.py", "cmakelists.txt", "makefile", "dockerfile",
    "deno.json", "pubspec.yaml", "mix.exs", "index.html", "readme.md", "readme.txt", "readme",
];
const PROJECT_MARK_ENDINGS: &[&str] = &[".sln", ".csproj", ".xcodeproj"];

/// How the things git keeps elsewhere are named in the list of what stayed out.
const GIT_HISTORY: &str = ".git";
const GIT_LINK: &str = ".git link";
const GIT_WORKTREES: &str = ".git/worktrees";
const GIT_LINK_NOTE: &str = "This folder is linked to a Git history that is kept in another folder. The link was \
     left out, so the copy has all the files and no history, and nothing done in it reaches the original.";
const GIT_ZIP_NOTE: &str = "This zip held a Git history (.git). It was left out: a history from a download can carry \
     settings that start programs. To keep the history, import the repository by its address.";

/// More files than this is not a project anybody copies by accident.
const MAX_FILES: u64 = 400_000;
/// How many entries a reading counts before it says "more than".
const SCAN_CAP: u64 = 150_000;
/// How many folders of a holder are offered.
const MAX_PARTS: usize = 200;
/// Room that stays free on the disk after an import.
const DISK_RESERVE: u64 = 200 * 1024 * 1024;
/// How long git may say nothing before it is stopped. Generous on purpose: a
/// sign-in window of the system's credential helper counts as silence.
const GIT_SILENCE: Duration = Duration::from_secs(600);
/// The transports a clone may use. Everything else is closed for the call,
/// so an address cannot start a helper program.
const GIT_PROTOCOLS: &[&str] = &["https", "ssh"];
const WORKING_PREFIX: &str = ".importing-";
/// A working folder this old belongs to an import that never ended.
const STALE_AFTER: Duration = Duration::from_secs(24 * 60 * 60);
const NAME_MAX: usize = 80;
const LIST_MAX: usize = 20;
const KEYS_MAX: usize = 50;
const COPY_BUFFER: usize = 256 * 1024;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

fn human(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    let b = bytes as f64;
    if b < KB * KB {
        format!("{:.0} KB", (b / KB).max(1.0))
    } else if b < KB * KB * KB {
        format!("{:.0} MB", b / (KB * KB))
    } else {
        format!("{:.1} GB", b / (KB * KB * KB))
    }
}

/// A length of time in words: "10 minutes", "1 minute", "45 seconds".
fn span(time: Duration) -> String {
    let secs = time.as_secs().max(1);
    let (n, unit) = if secs >= 60 { (secs / 60, "minute") } else { (secs, "second") };
    format!("{n} {unit}{}", if n == 1 { "" } else { "s" })
}

/// A path inside a project the way a message names it: forward slashes.
fn shown(rel: &Path) -> String {
    rel.components().map(|c| c.as_os_str().to_string_lossy()).collect::<Vec<_>>().join("/")
}

// ── Names ───────────────────────────────────────────────────────────────────

fn is_windows_reserved(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit()
            && stem.as_bytes()[3] != b'0')
}

/// A name Windows does not store the way it is written: a device, a name
/// with a colon (that is a hidden stream of another file), another character
/// it refuses, or one that ends in a dot or a space (it drops those, so the
/// name lands on a different file).
fn windows_refuses(name: &str) -> bool {
    is_windows_reserved(name)
        || name.ends_with(['.', ' '])
        || name.chars().any(|c| c.is_control() || matches!(c, '<' | '>' | ':' | '"' | '\\' | '|' | '?' | '*'))
}

fn is_git_name(name: &OsStr) -> bool {
    name.to_str().is_some_and(|name| name.eq_ignore_ascii_case(".git"))
}

/// One folder name that works on every system, from whatever was typed or
/// found: no separators, nothing Windows refuses, no leading dot or dash (a
/// project folder is neither hidden nor an option of a command), no spaces
/// (too many build tools trip over them).
pub fn clean_name(raw: &str) -> String {
    let mut out = String::new();
    let mut gap = false;
    for c in raw.trim().chars() {
        if c.is_control() || c.is_whitespace() || matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*') {
            gap = true;
            continue;
        }
        if gap && c != '-' && !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
        gap = false;
        out.push(c);
    }
    let trimmed = out.trim_start_matches(['.', '-']).trim_end_matches(['.', '-']);
    let mut name: String = trimmed.chars().take(NAME_MAX).collect();
    while name.ends_with(['.', '-']) {
        name.pop();
    }
    if name.is_empty() {
        name = "project".to_string();
    }
    if is_windows_reserved(&name) {
        name.insert(0, '_');
    }
    name
}

/// Folders the app makes for itself in the workspace: an agent chat without
/// an id works in the first, the remote chat in the second
/// (`commands/agent.rs`). An import never takes these names, also while no
/// such folder is there, or the agent would later work inside the project.
const OWN_NAMES: &[&str] = &["default", "__remote__"];

/// `name`, or `name-2`, `name-3` when the workspace already has it or the
/// app uses that name itself.
fn free_name(root: &Path, name: &str) -> Result<String, String> {
    let taken = |n: &str| {
        OWN_NAMES.iter().any(|own| n.eq_ignore_ascii_case(own)) || std::fs::symlink_metadata(root.join(n)).is_ok()
    };
    if !taken(name) {
        return Ok(name.to_string());
    }
    (2..1000)
        .map(|i| format!("{name}-{i}"))
        .find(|n| !taken(n))
        .ok_or_else(|| format!("The workspace already has many folders called {name}. Give this one another name."))
}

// ── What a project folder holds ─────────────────────────────────────────────

fn left_out_dir(name: &str, dir: &Path) -> bool {
    LEFT_OUT.contains(&name) || LEFT_OUT_MARKS.iter().any(|mark| dir.join(mark).is_file())
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct LeftOut {
    pub name: String,
    pub count: u64,
}

/// What a reading of a source found.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Sizes {
    pub files: u64,
    pub bytes: u64,
    pub left_out: Vec<LeftOut>,
    pub links: u64,
    /// The reading stopped counting: there is more than this.
    pub capped: bool,
}

#[derive(Debug, Clone, Default)]
struct Tally {
    files: u64,
    bytes: u64,
    left: BTreeMap<String, u64>,
    links: u64,
}

impl Tally {
    fn take(&mut self, seen: &Seen<'_>) {
        match seen {
            Seen::File(len) => {
                self.files += 1;
                self.bytes += len;
            }
            Seen::LeftOut(name) => *self.left.entry((*name).to_string()).or_default() += 1,
            Seen::Link => self.links += 1,
            Seen::Dir | Seen::Unreadable => {}
        }
    }

    fn left_out(&self) -> Vec<LeftOut> {
        self.left.iter().map(|(name, count)| LeftOut { name: name.clone(), count: *count }).collect()
    }

    fn sizes(&self, capped: bool) -> Sizes {
        Sizes { files: self.files, bytes: self.bytes, left_out: self.left_out(), links: self.links, capped }
    }
}

enum Seen<'a> {
    Dir,
    File(u64),
    LeftOut(&'a str),
    /// A link or a special file: counted, never read.
    Link,
    Unreadable,
}

#[derive(PartialEq)]
enum Flow {
    Go,
    Stop,
}

/// Whether the `.git` FILE at `path` leads out of the project. Such a file
/// is one line, `gitdir: <path>`, and stands where the history would be: a
/// linked working folder has one that names the main folder's history by its
/// place on the disk. Copied, it would make git in the copy write there.
/// `rel` is the file's path inside the project.
fn gitdir_leaves(path: &Path, rel: &Path) -> bool {
    let small = std::fs::metadata(path).is_ok_and(|meta| meta.len() <= 64 * 1024);
    let Some(bytes) = small.then(|| std::fs::read(path).ok()).flatten() else { return false };
    let text = String::from_utf8_lossy(&bytes);
    let Some(target) = text.lines().next().and_then(|line| line.strip_prefix("gitdir:")) else { return false };
    let target = target.trim();
    if target.starts_with(['/', '\\']) || target.as_bytes().get(1) == Some(&b':') {
        return true;
    }
    let mut depth = rel.components().count().saturating_sub(1);
    for part in target.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." if depth == 0 => return true,
            ".." => depth -= 1,
            _ => depth += 1,
        }
    }
    false
}

/// One pass over a project folder under the rules of an import. `visit` gets
/// every folder and file that would be carried over, a folder before what is
/// in it, with its path inside the project and its path on the disk.
fn walk_project(src: &Path, visit: &mut dyn FnMut(&Path, &Path, Seen<'_>) -> Flow) {
    let mut entries = walkdir::WalkDir::new(src).follow_links(false).min_depth(1).sort_by_file_name().into_iter();
    while let Some(next) = entries.next() {
        let entry = match next {
            Ok(entry) => entry,
            Err(problem) => {
                // A folder that cannot be listed, or an entry that went away.
                let Some(path) = problem.path() else { continue };
                let rel = path.strip_prefix(src).unwrap_or(path);
                if visit(rel, path, Seen::Unreadable) == Flow::Stop {
                    return;
                }
                continue;
            }
        };
        let path = entry.path();
        let rel = path.strip_prefix(src).unwrap_or(path);
        let kind = entry.file_type();
        let name = entry.file_name().to_string_lossy();
        // `is_symlink` is true for a Windows junction too, and neither is
        // entered: this walk does not follow links.
        let flow = if kind.is_symlink() {
            visit(rel, path, Seen::Link)
        } else if kind.is_dir() {
            let in_git = rel.parent().and_then(Path::file_name).is_some_and(is_git_name);
            if in_git && name == "worktrees" {
                // The list of a repository's other working folders, by their
                // places on this disk. The copy has none of them, and git in
                // the copy must not reach for the original's.
                entries.skip_current_dir();
                visit(rel, path, Seen::LeftOut(GIT_WORKTREES))
            } else if left_out_dir(&name, path) {
                entries.skip_current_dir();
                visit(rel, path, Seen::LeftOut(&name))
            } else {
                visit(rel, path, Seen::Dir)
            }
        } else if kind.is_file() {
            if is_git_name(entry.file_name()) && gitdir_leaves(path, rel) {
                visit(rel, path, Seen::LeftOut(GIT_LINK))
            } else {
                match entry.metadata() {
                    Ok(meta) => visit(rel, path, Seen::File(meta.len())),
                    Err(_) => visit(rel, path, Seen::Unreadable),
                }
            }
        } else {
            visit(rel, path, Seen::Link)
        };
        if flow == Flow::Stop {
            return;
        }
    }
}

/// One thing the person can tick: a folder or a zip, and what is in it.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Candidate {
    /// What `project_import_run` takes back.
    pub source: String,
    /// The folder name it would get.
    pub name: String,
    pub sizes: Sizes,
    /// The file that makes it look like a project.
    pub mark: Option<String>,
    /// Why it cannot be imported.
    pub problem: Option<String>,
}

/// A picked folder, read both ways: as one project, and as a holder whose
/// folders are projects.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct FolderReading {
    pub whole: Candidate,
    pub parts: Vec<Candidate>,
    /// Folders beyond the ones listed.
    pub more_parts: u64,
    /// The folder looks like a holder and not like one project.
    pub suggest_parts: bool,
}

/// The entry of `dir` that marks it as a project, as it is spelled there.
fn project_mark(dir: &Path) -> Option<String> {
    let names: Vec<String> = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .take(4000)
        .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
        .collect();
    let lower: Vec<String> = names.iter().map(|n| n.to_lowercase()).collect();
    PROJECT_MARKS
        .iter()
        .find_map(|mark| lower.iter().position(|n| n == mark))
        .or_else(|| lower.iter().position(|n| PROJECT_MARK_ENDINGS.iter().any(|end| n.ends_with(end))))
        .map(|at| names[at].clone())
}

/// Why `src` cannot become a project of `root`, or None.
fn place_problem(src: &Path, root: &Path) -> Option<String> {
    let src = std::fs::canonicalize(src).ok()?;
    let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    if src.starts_with(&root) {
        Some("It is already inside the agent workspace.".to_string())
    } else if root.starts_with(&src) {
        Some("It contains the agent workspace itself. Pick the project folder inside it.".to_string())
    } else {
        None
    }
}

fn folder_name(dir: &Path) -> String {
    clean_name(&dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())
}

/// Read a picked folder. One pass counts it as a whole and each of its
/// folders on its own.
pub fn read_folder(dir: &Path, root: &Path) -> FolderReading {
    let mut part_names: Vec<String> = match std::fs::read_dir(dir) {
        Ok(entries) => entries
            .flatten()
            .filter(|entry| entry.file_type().map(|kind| kind.is_dir() && !kind.is_symlink()).unwrap_or(false))
            .filter_map(|entry| entry.file_name().to_str().map(str::to_string))
            .filter(|name| !name.starts_with('.') && !left_out_dir(name, &dir.join(name)))
            .collect(),
        Err(_) => Vec::new(),
    };
    part_names.sort_by_key(|name| name.to_lowercase());
    let more_parts = part_names.len().saturating_sub(MAX_PARTS) as u64;
    part_names.truncate(MAX_PARTS);

    let mut whole = Tally::default();
    let mut parts: BTreeMap<String, Tally> = part_names.iter().map(|name| (name.clone(), Tally::default())).collect();
    let mut seen_entries = 0u64;
    let mut capped = false;
    walk_project(dir, &mut |rel, _path, seen| {
        seen_entries += 1;
        if seen_entries > SCAN_CAP {
            capped = true;
            return Flow::Stop;
        }
        whole.take(&seen);
        // A folder counts for the part it lies in, and a part does not count itself.
        let mut names = rel.components();
        if let (Some(first), Some(_)) = (names.next(), names.next()) {
            if let Some(part) = parts.get_mut(first.as_os_str().to_string_lossy().as_ref()) {
                part.take(&seen);
            }
        }
        Flow::Go
    });

    let unreadable = std::fs::read_dir(dir).is_err();
    let mark = project_mark(dir);
    let whole = Candidate {
        source: dir.to_string_lossy().into_owned(),
        name: folder_name(dir),
        sizes: whole.sizes(capped),
        problem: if unreadable {
            Some("This folder could not be read.".to_string())
        } else {
            place_problem(dir, root)
        },
        mark: mark.clone(),
    };
    let parts: Vec<Candidate> = part_names
        .iter()
        .map(|name| {
            let path = dir.join(name);
            Candidate {
                source: path.to_string_lossy().into_owned(),
                name: clean_name(name),
                sizes: parts.get(name).map(|tally| tally.sizes(capped)).unwrap_or_default(),
                mark: project_mark(&path),
                problem: place_problem(&path, root),
            }
        })
        .collect();
    FolderReading { suggest_parts: mark.is_none() && !parts.is_empty(), whole, parts, more_parts }
}

// ── Zip archives ────────────────────────────────────────────────────────────

fn zip_words(e: &zip::result::ZipError) -> String {
    match e {
        zip::result::ZipError::Io(io) => os_error::io_english(io),
        other => other.to_string(),
    }
}

struct ZipFileItem {
    index: usize,
    rel: PathBuf,
    size: u64,
    mode: Option<u32>,
}

struct ZipPlan {
    files: Vec<ZipFileItem>,
    dirs: Vec<PathBuf>,
    tally: Tally,
    /// Files whose names this system cannot store.
    unstorable: Vec<PathBuf>,
    /// The archive held a `.git`, which stayed out.
    git_left_out: bool,
}

/// `base` and `rel`, where `rel` is nothing but plain names. Anything else
/// (a root, a drive, `..`) is no path inside `base`.
fn safe_join(base: &Path, rel: &Path) -> Option<PathBuf> {
    let mut out = base.to_path_buf();
    let mut any = false;
    for part in rel.components() {
        match part {
            Component::Normal(name) => {
                out.push(name);
                any = true;
            }
            _ => return None,
        }
    }
    any.then_some(out)
}

/// Read the list of a zip and decide what would be unpacked, without
/// unpacking anything. `windows` says whether the names have to pass what
/// Windows stores.
fn plan_zip<R: Read + Seek>(archive: &mut zip::ZipArchive<R>, windows: bool) -> Result<ZipPlan, String> {
    struct Entry {
        index: usize,
        rel: PathBuf,
        dir: bool,
        link: bool,
        size: u64,
        mode: Option<u32>,
    }
    if archive.len() as u64 > MAX_FILES {
        return Err(format!("This zip has more than {MAX_FILES} entries, which is more than LU imports as one project."));
    }
    let mut entries: Vec<Entry> = Vec::with_capacity(archive.len());
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(|e| format!("This zip could not be read: {}", zip_words(&e)))?;
        let raw: String = entry.name().map(|n| n.chars().take(120).collect()).unwrap_or_default();
        let rel = entry
            .enclosed_name()
            .filter(|rel| rel.components().all(|part| matches!(part, Component::Normal(_))))
            .ok_or_else(|| format!("This zip names a path outside its own folder ({raw}), so LU did not unpack any of it."))?;
        if rel.as_os_str().is_empty() {
            continue;
        }
        if entry.encrypted() {
            return Err("This zip is protected by a password. Unpack it yourself and import the folder.".to_string());
        }
        if !entry.is_dir() && !matches!(entry.compression(), zip::CompressionMethod::Stored | zip::CompressionMethod::Deflated) {
            return Err(format!(
                "This zip is packed in a way LU cannot read ({}). Unpack it yourself and import the folder.",
                entry.compression()
            ));
        }
        entries.push(Entry {
            index,
            rel,
            dir: entry.is_dir(),
            link: entry.is_symlink(),
            size: entry.size(),
            mode: entry.unix_mode(),
        });
    }

    // One folder that holds everything is the archive's own wrapping (a
    // download of a repository has it) and not part of the project.
    let mut top: Option<&OsStr> = None;
    let mut wrapped = true;
    for entry in &entries {
        let mut names = entry.rel.components();
        let Some(first) = names.next() else { continue };
        let first = first.as_os_str();
        if first == "__MACOSX" {
            continue;
        }
        if names.next().is_none() && !entry.dir {
            wrapped = false;
            break;
        }
        match top {
            None => top = Some(first),
            Some(seen) if seen == first => {}
            Some(_) => {
                wrapped = false;
                break;
            }
        }
    }
    let top: Option<PathBuf> = if wrapped { top.map(PathBuf::from) } else { None };
    let inside = |rel: &Path| -> PathBuf {
        match &top {
            Some(top) => rel.strip_prefix(top).map(Path::to_path_buf).unwrap_or_else(|_| rel.to_path_buf()),
            None => rel.to_path_buf(),
        }
    };

    // A folder that says of itself that it is an environment or a cache.
    let marked: HashSet<PathBuf> = entries
        .iter()
        .filter(|entry| !entry.dir)
        .filter_map(|entry| {
            let rel = inside(&entry.rel);
            let is_mark = rel.file_name().and_then(OsStr::to_str).is_some_and(|name| LEFT_OUT_MARKS.contains(&name));
            let parent = rel.parent().filter(|p| !p.as_os_str().is_empty())?.to_path_buf();
            is_mark.then_some(parent)
        })
        .collect();

    let mut plan = ZipPlan {
        files: Vec::new(),
        dirs: Vec::new(),
        tally: Tally::default(),
        unstorable: Vec::new(),
        git_left_out: false,
    };
    let mut left_dirs: HashSet<PathBuf> = HashSet::new();
    for entry in &entries {
        let rel = inside(&entry.rel);
        if rel.as_os_str().is_empty() {
            continue;
        }
        // The outermost thing on the way that stays out: a folder by its
        // name or its mark, and a `.git` whether it is a folder or a file.
        let mut walked = PathBuf::new();
        let mut out: Option<PathBuf> = None;
        let parts: Vec<&OsStr> = rel.iter().collect();
        for (at, part) in parts.iter().enumerate() {
            walked.push(part);
            let is_folder = at + 1 < parts.len() || entry.dir;
            let by_name = part.to_str().is_some_and(|name| LEFT_OUT.contains(&name));
            if is_git_name(part) || (is_folder && (by_name || marked.contains(&walked))) {
                out = Some(walked.clone());
                break;
            }
        }
        if let Some(left) = out {
            if left_dirs.insert(left.clone()) {
                let git = left.file_name().is_some_and(is_git_name);
                plan.git_left_out |= git;
                let name = match left.file_name() {
                    _ if git => GIT_HISTORY.to_string(),
                    Some(name) => name.to_string_lossy().into_owned(),
                    None => String::new(),
                };
                plan.tally.take(&Seen::LeftOut(&name));
            }
            continue;
        }
        if windows && rel.iter().any(|part| !part.to_str().is_some_and(|name| !windows_refuses(name))) {
            if !entry.dir {
                plan.unstorable.push(rel);
            }
            continue;
        }
        if entry.link {
            plan.tally.take(&Seen::Link);
        } else if entry.dir {
            plan.dirs.push(rel);
        } else {
            plan.tally.take(&Seen::File(entry.size));
            plan.files.push(ZipFileItem { index: entry.index, rel, size: entry.size, mode: entry.mode });
        }
    }
    if plan.files.is_empty() {
        return Err("This zip holds no files LU can unpack.".to_string());
    }
    Ok(plan)
}

fn open_zip(path: &Path) -> Result<zip::ZipArchive<BufReader<std::fs::File>>, String> {
    let file = std::fs::File::open(path).map_err(|e| format!("The zip could not be opened: {}", os_error::english(&e)))?;
    zip::ZipArchive::new(BufReader::new(file)).map_err(|e| format!("This is not a zip LU can read: {}", zip_words(&e)))
}

/// A picked zip as something to tick.
pub fn read_zip(path: &Path) -> Candidate {
    let stem = path.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let read = open_zip(path).and_then(|mut archive| plan_zip(&mut archive, cfg!(windows)));
    Candidate {
        source: path.to_string_lossy().into_owned(),
        name: clean_name(&stem),
        sizes: read.as_ref().map(|plan| plan.tally.sizes(false)).unwrap_or_default(),
        mark: None,
        problem: read.err(),
    }
}

// ── Repository addresses ────────────────────────────────────────────────────

/// An address git gets, and the folder name it suggests.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GitAddress {
    pub url: String,
    pub name: String,
}

const ADDRESS_HELP: &str =
    "LU takes https and ssh addresses, like https://github.com/owner/project or git@github.com:owner/project.git.";

fn plain_host(host: &str) -> bool {
    !host.is_empty()
        && !host.starts_with(['-', '.'])
        && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
}

fn plain_user(user: &str) -> bool {
    !user.is_empty()
        && !user.starts_with('-')
        && user.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn repository_name(path: &str) -> String {
    let last = path.trim_end_matches('/').rsplit('/').next().unwrap_or("");
    clean_name(last.strip_suffix(".git").unwrap_or(last))
}

/// Check an address a person typed or pasted, and bring it into the one form
/// git is handed. Pure: nothing is asked of the network.
pub fn check_git_address(raw: &str) -> Result<GitAddress, String> {
    let text = raw.trim();
    if text.is_empty() {
        return Err("Enter the address of a repository.".to_string());
    }
    if text.len() > 2000 || text.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("An address is one piece of text without spaces.".to_string());
    }
    if text.starts_with('-') {
        return Err(ADDRESS_HELP.to_string());
    }
    let lower = text.to_ascii_lowercase();
    if lower.starts_with("https://") || lower.starts_with("ssh://") {
        let parsed = url::Url::parse(text).map_err(|_| ADDRESS_HELP.to_string())?;
        let https = parsed.scheme() == "https";
        if parsed.password().is_some() || (https && !parsed.username().is_empty()) {
            return Err(
                "This address holds a sign-in (the part before the @). Remove it: LU never keeps a password or token in a project."
                    .to_string(),
            );
        }
        let host = parsed.host_str().unwrap_or("").to_string();
        let bare = host.trim_start_matches('[').trim_end_matches(']');
        let host_ok = plain_host(&host) || (host.starts_with('[') && bare.chars().all(|c| c.is_ascii_hexdigit() || c == ':'));
        if !host_ok || (!https && !parsed.username().is_empty() && !plain_user(parsed.username())) {
            return Err(ADDRESS_HELP.to_string());
        }
        let mut parts: Vec<&str> = parsed.path().split('/').filter(|part| !part.is_empty()).collect();
        if parts.iter().any(|part| part.starts_with('-') && *part != "-") {
            return Err(ADDRESS_HELP.to_string());
        }
        // The address of a page inside a repository is cut down to the repository.
        if let Some(at) = parts.iter().position(|part| *part == "-") {
            parts.truncate(at);
        }
        let known = matches!(host.as_str(), "github.com" | "www.github.com" | "bitbucket.org");
        if https && known {
            parts.truncate(2);
            if parts.len() < 2 {
                return Err(format!(
                    "This is not the address of a repository: it needs the owner and the project, like https://{host}/owner/project."
                ));
            }
        }
        if parts.is_empty() {
            return Err(ADDRESS_HELP.to_string());
        }
        let path = parts.join("/");
        let port = parsed.port().map(|port| format!(":{port}")).unwrap_or_default();
        let user = if parsed.username().is_empty() { String::new() } else { format!("{}@", parsed.username()) };
        let host = if host == "www.github.com" { "github.com".to_string() } else { host };
        return Ok(GitAddress {
            url: format!("{}://{user}{host}{port}/{path}", parsed.scheme()),
            name: repository_name(&path),
        });
    }
    if lower.starts_with("http://") || lower.starts_with("git://") {
        return Err("This address is not encrypted. Use the https or ssh address of the repository.".to_string());
    }
    let local = lower.starts_with("file:")
        || text.starts_with(['/', '~', '.', '\\'])
        || (text.len() > 2 && text.as_bytes()[1] == b':' && matches!(text.as_bytes()[2], b'\\' | b'/'));
    if local {
        return Err("This is a folder on this computer. Use \"Choose a folder\" for it.".to_string());
    }
    // An address copied without its scheme: github.com/owner/project.
    if !text.contains(['@', ':']) {
        if let Some((host, rest)) = text.split_once('/') {
            if host.contains('.') && plain_host(host) && !rest.is_empty() {
                return check_git_address(&format!("https://{text}"));
            }
        }
    }
    // The short ssh form: user@host:path.
    if let Some((login, path)) = text.split_once(':') {
        if let Some((user, host)) = login.split_once('@') {
            let path_ok = !path.is_empty()
                && !path.starts_with(['-', ':'])
                && !path.contains("::")
                && path.split('/').all(|part| !part.starts_with('-'));
            if plain_user(user) && plain_host(host) && path_ok {
                return Ok(GitAddress { url: format!("{user}@{host}:{path}"), name: repository_name(path) });
            }
        }
    }
    Err(ADDRESS_HELP.to_string())
}

// ── Running imports ─────────────────────────────────────────────────────────

/// Where an import stands. `files` and `bytes` are what is done so far.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Step {
    pub phase: &'static str,
    pub files: u64,
    pub total_files: u64,
    pub bytes: u64,
    pub total_bytes: u64,
    pub note: String,
}

struct Job {
    stop: Arc<AtomicBool>,
    running: bool,
}

static JOBS: Lazy<Mutex<HashMap<String, Job>>> = Lazy::new(|| Mutex::new(HashMap::new()));

/// The stop flag of a job that starts now. A stop that came first (the page
/// asked before this line was reached) is still there and holds.
fn job_start(id: &str) -> Arc<AtomicBool> {
    let mut jobs = lock(&JOBS);
    let job = jobs.entry(id.to_string()).or_insert_with(|| Job { stop: Arc::new(AtomicBool::new(false)), running: false });
    job.running = true;
    job.stop.clone()
}

fn job_end(id: &str) {
    lock(&JOBS).remove(id);
}

fn job_stop(id: &str) {
    let mut jobs = lock(&JOBS);
    // Stops for jobs that never start must not pile up.
    if jobs.len() > 64 {
        jobs.retain(|_, job| job.running);
    }
    jobs.entry(id.to_string())
        .or_insert_with(|| Job { stop: Arc::new(AtomicBool::new(false)), running: false })
        .stop
        .store(true, Ordering::SeqCst);
}

/// Working folders of imports that run in this process: the sweep leaves them.
static ACTIVE: Lazy<Mutex<HashSet<PathBuf>>> = Lazy::new(|| Mutex::new(HashSet::new()));
/// Choosing the final name and taking it is one step.
static FINISH: Mutex<()> = Mutex::new(());

/// Remove a working folder of this module. Windows refuses a read-only file
/// (git writes its packs that way), and a scanner can hold a fresh file for a
/// moment, so the flag is cleared and the removal tried again.
fn remove_working(path: &Path) {
    for attempt in 0..4u64 {
        match std::fs::remove_dir_all(path) {
            Ok(()) => return,
            Err(gone) if gone.kind() == ErrorKind::NotFound => return,
            Err(_) => {}
        }
        for entry in walkdir::WalkDir::new(path).follow_links(false).into_iter().flatten() {
            if let Ok(meta) = entry.metadata() {
                let mut permissions = meta.permissions();
                if permissions.readonly() && !meta.is_dir() {
                    #[allow(clippy::permissions_set_readonly_false)]
                    permissions.set_readonly(false);
                    let _ = std::fs::set_permissions(entry.path(), permissions);
                }
            }
        }
        std::thread::sleep(Duration::from_millis(250 * (attempt + 1)));
    }
}

/// The folder an import is built in. Dropped without `release`, it is removed.
struct Working {
    path: PathBuf,
    keep: bool,
}

impl Working {
    fn new(root: &Path) -> Result<Working, String> {
        let path = root.join(format!("{WORKING_PREFIX}{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir(&path)
            .map_err(|e| format!("Could not make a folder in the agent workspace: {}", os_error::english(&e)))?;
        lock(&ACTIVE).insert(path.clone());
        Ok(Working { path, keep: false })
    }

    fn release(mut self) -> PathBuf {
        self.keep = true;
        self.path.clone()
    }
}

impl Drop for Working {
    fn drop(&mut self) {
        lock(&ACTIVE).remove(&self.path);
        if !self.keep {
            remove_working(&self.path);
        }
    }
}

/// Remove working folders an import left behind when the app or the computer
/// went down under it. Only this module's own prefix, only old ones, and
/// never one that an import of this process works in.
fn sweep_stale(root: &Path, older_than: Duration) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let ours = entry.file_name().to_string_lossy().starts_with(WORKING_PREFIX)
            && entry.file_type().map(|kind| kind.is_dir() && !kind.is_symlink()).unwrap_or(false);
        if !ours || lock(&ACTIVE).contains(&path) {
            continue;
        }
        let age = entry
            .metadata()
            .and_then(|meta| meta.modified())
            .ok()
            .and_then(|at| SystemTime::now().duration_since(at).ok());
        if age.is_some_and(|age| age >= older_than) {
            remove_working(&path);
        }
    }
}

fn check_room(root: &Path, bytes: u64) -> Result<(), String> {
    match crate::disk::available_bytes(root) {
        Some(free) if bytes.saturating_add(DISK_RESERVE) > free => Err(format!(
            "There is not enough room on the disk: the project needs {} and {} are free.",
            human(bytes),
            human(free)
        )),
        _ => Ok(()),
    }
}

fn too_many() -> String {
    format!("This holds more than {MAX_FILES} files, which is more than LU imports as one project.")
}

/// Files that did not make it into the copy, by their path in the project.
#[derive(Debug, Clone, Default)]
struct Missing {
    list: Vec<String>,
    count: u64,
}

impl Missing {
    fn note(&mut self, rel: &Path) {
        self.count += 1;
        if self.list.len() < LIST_MAX {
            self.list.push(shown(rel));
        }
    }
}

struct Carried {
    tally: Tally,
    missing: Missing,
    notes: Vec<String>,
}

enum Pump {
    Stopped,
    Read,
    Write(std::io::Error),
    /// More came than the archive said.
    Overrun,
}

/// Move bytes, with a look at the stop flag between pieces.
fn pump(
    from: &mut dyn Read,
    to: &mut dyn Write,
    limit: Option<u64>,
    buffer: &mut [u8],
    stop: &AtomicBool,
) -> Result<u64, Pump> {
    let mut moved = 0u64;
    loop {
        if stop.load(Ordering::Relaxed) {
            return Err(Pump::Stopped);
        }
        let n = match from.read(buffer) {
            Ok(0) => return Ok(moved),
            Ok(n) => n,
            Err(again) if again.kind() == ErrorKind::Interrupted => continue,
            Err(_) => return Err(Pump::Read),
        };
        moved += n as u64;
        if limit.is_some_and(|limit| moved > limit) {
            return Err(Pump::Overrun);
        }
        to.write_all(&buffer[..n]).map_err(Pump::Write)?;
    }
}

enum CopyFail {
    Stopped,
    /// The original could not be read: the file is missing in the copy.
    Source,
    /// The copy could not be written: the import cannot go on.
    Target(std::io::Error),
}

/// A new file for the copy. A name that exists is never written into.
fn new_file(path: &Path) -> std::io::Result<std::fs::File> {
    std::fs::OpenOptions::new().write(true).create_new(true).open(path)
}

fn copy_file(from: &Path, to: &Path, buffer: &mut [u8], stop: &AtomicBool) -> Result<u64, CopyFail> {
    let mut input = std::fs::File::open(from).map_err(|_| CopyFail::Source)?;
    let meta = input.metadata().map_err(|_| CopyFail::Source)?;
    let mut output = match new_file(to) {
        Ok(file) => file,
        // Two names that differ only in upper and lower case, on a disk that
        // does not tell them apart: the first one stays.
        Err(clash) if clash.kind() == ErrorKind::AlreadyExists => return Err(CopyFail::Source),
        Err(refused) => return Err(CopyFail::Target(refused)),
    };
    match pump(&mut input, &mut output, None, buffer, stop) {
        Ok(moved) => {
            if let Ok(at) = meta.modified() {
                let _ = output.set_modified(at);
            }
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let mode = meta.permissions().mode() & 0o777;
                let _ = output.set_permissions(std::fs::Permissions::from_mode(mode));
            }
            Ok(moved)
        }
        Err(fail) => {
            drop(output);
            let _ = std::fs::remove_file(to);
            Err(match fail {
                Pump::Stopped => CopyFail::Stopped,
                Pump::Write(refused) => CopyFail::Target(refused),
                Pump::Read | Pump::Overrun => CopyFail::Source,
            })
        }
    }
}

/// Copy a project folder into `dest`, which is new and empty.
fn copy_tree(
    src: &Path,
    dest: &Path,
    root: &Path,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(Step),
) -> Result<Carried, String> {
    // First what there is, so that the copy can say how far it is and a
    // project that does not fit is refused before a byte is written.
    let mut plan = Tally::default();
    let mut stopped = false;
    walk_project(src, &mut |_rel, _path, seen| {
        if stop.load(Ordering::Relaxed) {
            stopped = true;
            return Flow::Stop;
        }
        plan.take(&seen);
        if plan.files > MAX_FILES {
            return Flow::Stop;
        }
        if plan.files % 500 == 0 {
            progress(Step { phase: "count", files: plan.files, bytes: plan.bytes, ..Step::default() });
        }
        Flow::Go
    });
    if stopped {
        return Err(STOPPED.to_string());
    }
    if plan.files > MAX_FILES {
        return Err(too_many());
    }
    if plan.files == 0 {
        return Err("This folder holds no files.".to_string());
    }
    check_room(root, plan.bytes)?;

    let mut done = Tally::default();
    let mut missing = Missing::default();
    let mut failure: Option<String> = None;
    let mut buffer = vec![0u8; COPY_BUFFER];
    walk_project(src, &mut |rel, path, seen| {
        if stop.load(Ordering::Relaxed) {
            failure = Some(STOPPED.to_string());
            return Flow::Stop;
        }
        let Some(to) = safe_join(dest, rel) else {
            missing.note(rel);
            return Flow::Go;
        };
        match seen {
            Seen::Dir => {
                if let Err(refused) = std::fs::create_dir(&to) {
                    failure = Some(format!(
                        "A folder of the copy could not be made ({}): {}",
                        shown(rel),
                        os_error::io_english(&refused)
                    ));
                    return Flow::Stop;
                }
            }
            Seen::File(_) => match copy_file(path, &to, &mut buffer, stop) {
                Ok(moved) => done.take(&Seen::File(moved)),
                Err(CopyFail::Source) => missing.note(rel),
                Err(CopyFail::Stopped) => {
                    failure = Some(STOPPED.to_string());
                    return Flow::Stop;
                }
                Err(CopyFail::Target(refused)) => {
                    failure = Some(format!(
                        "The copy could not be written ({}): {}",
                        shown(rel),
                        os_error::io_english(&refused)
                    ));
                    return Flow::Stop;
                }
            },
            Seen::Unreadable => missing.note(rel),
            other => done.take(&other),
        }
        progress(Step {
            phase: "copy",
            files: done.files,
            total_files: plan.files,
            bytes: done.bytes,
            total_bytes: plan.bytes,
            note: String::new(),
        });
        Flow::Go
    });
    if let Some(why) = failure {
        return Err(why);
    }
    if done.files == 0 {
        return Err("None of the files in this folder could be read.".to_string());
    }
    let mut notes = Vec::new();
    if done.left.contains_key(GIT_LINK) {
        notes.push(GIT_LINK_NOTE.to_string());
    }
    Ok(Carried { tally: done, missing, notes })
}

/// Unpack a zip into `dest`, which is new and empty.
fn unpack_zip(
    zip_path: &Path,
    dest: &Path,
    root: &Path,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(Step),
) -> Result<Carried, String> {
    let mut archive = open_zip(zip_path)?;
    let plan = plan_zip(&mut archive, cfg!(windows))?;
    if plan.tally.files > MAX_FILES {
        return Err(too_many());
    }
    check_room(root, plan.tally.bytes)?;
    let cannot_write = |rel: &Path, refused: &std::io::Error| {
        format!("The copy could not be written ({}): {}", shown(rel), os_error::io_english(refused))
    };

    for rel in &plan.dirs {
        if let Some(dir) = safe_join(dest, rel) {
            std::fs::create_dir_all(&dir).map_err(|e| cannot_write(rel, &e))?;
        }
    }
    let mut done = Tally { left: plan.tally.left.clone(), links: plan.tally.links, ..Tally::default() };
    let mut missing = Missing::default();
    let mut notes = Vec::new();
    if plan.git_left_out {
        notes.push(GIT_ZIP_NOTE.to_string());
    }
    if !plan.unstorable.is_empty() {
        let n = plan.unstorable.len();
        notes.push(format!(
            "{n} {} in this zip {} a name this system cannot store, and {} not in the copy.",
            if n == 1 { "file" } else { "files" },
            if n == 1 { "has" } else { "have" },
            if n == 1 { "is" } else { "are" }
        ));
        for rel in &plan.unstorable {
            missing.note(rel);
        }
    }
    let mut buffer = vec![0u8; COPY_BUFFER];
    for item in &plan.files {
        if stop.load(Ordering::Relaxed) {
            return Err(STOPPED.to_string());
        }
        let Some(to) = safe_join(dest, &item.rel) else {
            missing.note(&item.rel);
            continue;
        };
        if let Some(parent) = to.parent() {
            std::fs::create_dir_all(parent).map_err(|e| cannot_write(&item.rel, &e))?;
        }
        let Ok(mut entry) = archive.by_index(item.index) else {
            missing.note(&item.rel);
            continue;
        };
        let mut output = match new_file(&to) {
            Ok(file) => file,
            Err(full) if full.kind() == ErrorKind::StorageFull => return Err(cannot_write(&item.rel, &full)),
            // The same name twice, or a name this system does not allow.
            Err(_) => {
                missing.note(&item.rel);
                continue;
            }
        };
        match pump(&mut entry, &mut output, Some(item.size), &mut buffer, stop) {
            Ok(moved) => {
                done.take(&Seen::File(moved));
                #[cfg(unix)]
                if let Some(mode) = item.mode.map(|mode| mode & 0o777).filter(|mode| *mode != 0) {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = output.set_permissions(std::fs::Permissions::from_mode(mode | 0o600));
                }
                #[cfg(not(unix))]
                let _ = item.mode;
            }
            Err(fail) => {
                drop(output);
                let _ = std::fs::remove_file(&to);
                match fail {
                    Pump::Stopped => return Err(STOPPED.to_string()),
                    Pump::Write(refused) => return Err(cannot_write(&item.rel, &refused)),
                    Pump::Overrun => {
                        return Err("This zip is damaged: one of its files is larger than the archive says.".to_string())
                    }
                    Pump::Read => missing.note(&item.rel),
                }
            }
        }
        progress(Step {
            phase: "unpack",
            files: done.files,
            total_files: plan.tally.files,
            bytes: done.bytes,
            total_bytes: plan.tally.bytes,
            note: String::new(),
        });
    }
    if done.files == 0 {
        return Err("None of the files in this zip could be unpacked.".to_string());
    }
    Ok(Carried { tally: done, missing, notes })
}

// ── Cloning ─────────────────────────────────────────────────────────────────

const GIT_MISSING: &str = "Git is not installed on this computer. Open the Code tab: it offers to install Git. \
     Or download the repository as a zip from its page and import the zip.";

/// What git wrote, kept as lines: progress overwrites itself with carriage
/// returns, so only what ended in a line feed is worth keeping for an error.
#[derive(Default)]
struct Said {
    open: String,
    /// The newest line, progress included: what the page shows while it runs.
    last: String,
    kept: VecDeque<String>,
    /// The line before this point ended in a carriage return.
    after_return: bool,
}

impl Said {
    fn feed(&mut self, bytes: &[u8]) {
        for c in String::from_utf8_lossy(bytes).chars() {
            match c {
                '\r' => {
                    if self.close() {
                        self.after_return = true;
                    }
                }
                // A line feed ends a line worth keeping, also when a carriage
                // return came right before it (Windows line ends).
                '\n' => {
                    if self.close() || self.after_return {
                        if self.kept.len() == 12 {
                            self.kept.pop_front();
                        }
                        self.kept.push_back(self.last.clone());
                    }
                    self.after_return = false;
                }
                other => {
                    self.after_return = false;
                    self.open.push(other);
                }
            }
        }
    }

    /// End the open line. True when it held text, which is `last` from then on.
    fn close(&mut self) -> bool {
        let line = os_error::english_child_text(self.open.trim()).into_owned();
        self.open.clear();
        if line.is_empty() {
            return false;
        }
        self.last = line;
        true
    }

    fn tail(&self) -> String {
        self.kept.iter().cloned().collect::<Vec<_>>().join("\n")
    }
}

/// A failed clone in words a person can act on, with git's own lines after.
fn explain_git_failure(said: &str) -> String {
    let lower = said.to_lowercase();
    let has = |needles: &[&str]| needles.iter().any(|needle| lower.contains(needle));
    let lead = if has(&[
        "terminal prompts disabled",
        "authentication failed",
        "could not read username",
        "could not read password",
        "permission denied (publickey",
        "invalid username or password",
        "repository not found",
        "logon failed",
    ]) {
        "The server did not let this computer in, or there is no repository at this address. If it is a private \
         repository: sign in to Git on this computer first, or download it as a zip from its page and import the zip."
    } else if has(&["host key verification failed"]) {
        "This computer has not connected to that server over ssh before. Connect once in a terminal, or use the https address."
    } else if has(&["could not resolve host", "failed to connect", "connection timed out", "network is unreachable", "couldn't connect to server"]) {
        "Git could not reach the server. Check the internet connection and the address."
    } else if has(&["not allowed", "protocol"]) && has(&["transport"]) {
        "This kind of address is closed for imports. Use the https or ssh address of the repository."
    } else {
        "Git could not clone this repository."
    };
    let last: Vec<&str> = said.split('\n').filter(|line| !line.trim().is_empty()).collect();
    let tail = last[last.len().saturating_sub(3)..].join(" ");
    if tail.is_empty() {
        lead.to_string()
    } else {
        format!("{lead} Git said: {tail}")
    }
}

/// Clone `url` into `dest`, which is new and empty. `program` is git;
/// `protocols` are the only transports the call may use.
fn clone_repo(
    program: &OsStr,
    url: &str,
    dest: &Path,
    protocols: &[&str],
    silence: Duration,
    stop: &AtomicBool,
    progress: &mut dyn FnMut(Step),
) -> Result<(), String> {
    let mut cmd = crate::process_util::foreign_system_command(program);
    cmd.arg("-c").arg("protocol.allow=never");
    for protocol in protocols {
        cmd.arg("-c").arg(format!("protocol.{protocol}.allow=always"));
    }
    // Links are checked out as plain files: a link in a repository can point
    // anywhere on the disk. `--config` writes that into the new repository
    // too, so its status stays clean afterwards.
    cmd.args(["clone", "--progress", "--no-recurse-submodules", "--config", "core.symlinks=false", "--"]);
    cmd.arg(url).arg(dest);
    // No terminal to ask on. The system's own credential helper may still
    // open its sign-in window: that is how a private repository gets in, and
    // LU never sees what is typed there. Messages in English, so that a
    // failure can be told apart.
    cmd.env("GIT_TERMINAL_PROMPT", "0").env("LANGUAGE", "en").env("LC_MESSAGES", "C");
    cmd.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| match e.kind() {
        ErrorKind::NotFound => GIT_MISSING.to_string(),
        _ => format!("Git could not be started: {}", os_error::english(&e)),
    })?;

    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    if let Some(mut pipe) = child.stderr.take() {
        std::thread::spawn(move || {
            let mut piece = [0u8; 4096];
            while let Ok(n) = pipe.read(&mut piece) {
                if n == 0 || tx.send(piece[..n].to_vec()).is_err() {
                    break;
                }
            }
        });
    }

    let mut said = Said::default();
    let mut heard = Instant::now();
    let status = loop {
        while let Ok(piece) = rx.try_recv() {
            said.feed(&piece);
            heard = Instant::now();
        }
        if stop.load(Ordering::Relaxed) {
            let _ = crate::process_util::kill_tree(&mut child);
            return Err(STOPPED.to_string());
        }
        if heard.elapsed() >= silence {
            let _ = crate::process_util::kill_tree(&mut child);
            return Err(format!(
                "Git sent nothing for {}, so LU stopped it. If a sign-in window was open, finish it and try again.",
                span(silence)
            ));
        }
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {}
            Err(lost) => {
                let _ = crate::process_util::kill_tree(&mut child);
                return Err(format!("Git could not be watched: {}", os_error::io_english(&lost)));
            }
        }
        progress(Step { phase: "clone", note: said.last.clone(), ..Step::default() });
        std::thread::sleep(Duration::from_millis(100));
    };
    // Whatever git still had to say.
    let until = Instant::now() + Duration::from_millis(500);
    while Instant::now() < until {
        match rx.recv_timeout(Duration::from_millis(50)) {
            Ok(piece) => said.feed(&piece),
            Err(mpsc::RecvTimeoutError::Disconnected) => break,
            Err(mpsc::RecvTimeoutError::Timeout) => {}
        }
    }
    said.feed(b"\n");
    if status.success() {
        Ok(())
    } else {
        Err(explain_git_failure(&said.tail()))
    }
}

/// What a person should know about a fresh clone.
fn clone_notes(program: &OsStr, dest: &Path) -> Vec<String> {
    let mut notes = Vec::new();
    if dest.join(".gitmodules").is_file() {
        notes.push("This repository has submodules. They were not fetched.".to_string());
    }
    let mut cmd = crate::process_util::foreign_system_command(program);
    cmd.arg("-C").arg(dest).args(["ls-files", "-s"]).stdin(Stdio::null()).stderr(Stdio::null());
    let links = match cmd.output() {
        Ok(out) if out.status.success() => {
            String::from_utf8_lossy(&out.stdout).split('\n').filter(|line| line.starts_with("120000 ")).count()
        }
        _ => 0,
    };
    if links == 1 {
        notes.push("1 link in this repository was checked out as a plain file.".to_string());
    } else if links > 1 {
        notes.push(format!("{links} links in this repository were checked out as plain files."));
    }
    notes
}

// ── Files that usually hold keys ────────────────────────────────────────────

/// One file of an imported project that usually holds a password or a key.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct KeyFile {
    /// Its path inside the project.
    pub path: String,
    pub why: String,
    /// "trash": the file goes to the system's Trash. "clean": the sign-in is
    /// taken out of the file and the file stays.
    pub fix: &'static str,
}

const GIT_CONFIG_WHY: &str = "a sign-in inside the address of its remote";

/// The text of a `.git/config` without the sign-ins in it, or None when it
/// holds none. A sign-in is the part before the @ of an http address, and a
/// stored authorization header.
pub fn scrub_git_config(text: &str) -> Option<String> {
    let mut out = String::with_capacity(text.len());
    let mut changed = false;
    for line in text.split_inclusive('\n') {
        let Some((key, value)) = line.split_once('=') else {
            out.push_str(line);
            continue;
        };
        let key_lower = key.trim().to_ascii_lowercase();
        let value_lower = value.to_ascii_lowercase();
        if key_lower.ends_with("extraheader") && value_lower.contains("authorization") {
            changed = true;
            continue;
        }
        let at_scheme = ["https://", "http://"].iter().find_map(|scheme| value_lower.find(scheme).map(|at| at + scheme.len()));
        let is_url = key_lower == "url" || key_lower == "pushurl";
        if let (true, Some(start)) = (is_url, at_scheme) {
            let rest = &value[start..];
            let host_end = rest.find(['/', '\r', '\n']).unwrap_or(rest.len());
            if let Some(at) = rest[..host_end].rfind('@') {
                out.push_str(key);
                out.push('=');
                out.push_str(&value[..start]);
                out.push_str(&rest[at + 1..]);
                changed = true;
                continue;
            }
        }
        out.push_str(line);
    }
    changed.then_some(out)
}

fn read_small(path: &Path) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() > 1024 * 1024 {
        return None;
    }
    std::fs::read_to_string(path).ok()
}

/// Walk an imported project once: its files and bytes (without the history
/// in `.git`) and every file that usually holds a key.
fn survey(dir: &Path, mut key: impl FnMut(KeyFile, &Path)) -> (u64, u64) {
    let (mut files, mut bytes) = (0u64, 0u64);
    let mut entries = walkdir::WalkDir::new(dir).follow_links(false).min_depth(1).sort_by_file_name().into_iter();
    while let Some(next) = entries.next() {
        let Ok(entry) = next else { continue };
        let path = entry.path();
        let rel = shown(path.strip_prefix(dir).unwrap_or(path));
        let kind = entry.file_type();
        if kind.is_dir() && entry.file_name() == ".git" {
            let config = path.join("config");
            if read_small(&config).is_some_and(|text| scrub_git_config(&text).is_some()) {
                key(KeyFile { path: format!("{rel}/config"), why: GIT_CONFIG_WHY.to_string(), fix: "clean" }, &config);
            }
            entries.skip_current_dir();
            continue;
        }
        if !kind.is_file() {
            continue;
        }
        files += 1;
        bytes += entry.metadata().map(|meta| meta.len()).unwrap_or(0);
        if let Some(why) = crate::secret_paths::reason(&rel) {
            key(KeyFile { path: rel, why: why.to_string(), fix: "trash" }, path);
        }
    }
    (files, bytes)
}

/// What taking the keys out of a copy did.
#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Dropped {
    /// Files moved to the system's Trash.
    pub trashed: u64,
    /// Files the sign-in was taken out of.
    pub cleaned: u64,
    /// The first of the paths that could not be handled, each with its reason.
    pub failed: Vec<String>,
    /// How many could not be handled.
    pub failed_count: u64,
}

/// Take every key file out of an imported project. `trash` moves one file to
/// the system's Trash.
fn drop_keys_with(dir: &Path, trash: &mut dyn FnMut(&Path) -> Result<(), String>) -> Dropped {
    let mut found: Vec<(KeyFile, PathBuf)> = Vec::new();
    survey(dir, |key, path| found.push((key, path.to_path_buf())));
    let mut dropped = Dropped::default();
    for (key, path) in found {
        let result = if key.fix == "clean" {
            read_small(&path)
                .and_then(|text| scrub_git_config(&text))
                .ok_or_else(|| "it could not be read".to_string())
                .and_then(|clean| std::fs::write(&path, clean).map_err(|e| os_error::english(&e)))
        } else {
            trash(&path)
        };
        match result {
            Ok(()) if key.fix == "clean" => dropped.cleaned += 1,
            Ok(()) => dropped.trashed += 1,
            Err(why) => {
                dropped.failed_count += 1;
                if dropped.failed.len() < LIST_MAX {
                    dropped.failed.push(format!("{}: {why}", key.path));
                }
            }
        }
    }
    dropped
}

// ── One import ──────────────────────────────────────────────────────────────

/// Where a project comes from.
pub enum Source {
    Folder(PathBuf),
    Zip(PathBuf),
    Git(GitAddress),
}

/// A finished import.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    /// The name of the new folder in the workspace.
    pub name: String,
    /// Where it is.
    pub path: String,
    pub files: u64,
    pub bytes: u64,
    pub left_out: Vec<LeftOut>,
    pub links: u64,
    /// Files that could not be read and are not in the copy.
    pub missing: Vec<String>,
    pub missing_count: u64,
    pub keys: Vec<KeyFile>,
    pub keys_count: u64,
    pub notes: Vec<String>,
}

/// Rename with patience: a scanner that still reads a folder that was written
/// a second ago makes the first tries fail on Windows.
fn rename_patiently(from: &Path, to: &Path) -> std::io::Result<()> {
    let mut last = None;
    for _ in 0..12 {
        match std::fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(refused) => last = Some(refused),
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Err(last.unwrap_or_else(|| std::io::Error::other("rename failed")))
}

/// Give a whole working folder its name in the workspace.
fn finish(working: Working, root: &Path, wanted: &str) -> Result<(String, PathBuf), String> {
    let _one_at_a_time = lock(&FINISH);
    let name = free_name(root, &clean_name(wanted))?;
    let dest = root.join(&name);
    rename_patiently(&working.path, &dest)
        .map_err(|e| format!("The finished copy could not get its name: {}", os_error::io_english(&e)))?;
    working.release();
    Ok((name, dest))
}

/// Run one import into `root`. `git` is the git program, `protocols` what a
/// clone may use.
pub fn run_import(
    source: &Source,
    wanted: &str,
    root: &Path,
    git: &OsStr,
    protocols: &[&str],
    stop: &AtomicBool,
    progress: &mut dyn FnMut(Step),
) -> Result<Imported, String> {
    std::fs::create_dir_all(root)
        .map_err(|e| format!("The agent workspace could not be made: {}", os_error::english(&e)))?;
    sweep_stale(root, STALE_AFTER);
    if let Source::Folder(src) = source {
        if !src.is_dir() {
            return Err("This folder is not there any more.".to_string());
        }
        if let Some(problem) = place_problem(src, root) {
            return Err(problem);
        }
    }
    let working = Working::new(root)?;
    let carried = match source {
        Source::Folder(src) => copy_tree(src, &working.path, root, stop, progress)?,
        Source::Zip(zip) => unpack_zip(zip, &working.path, root, stop, progress)?,
        Source::Git(address) => {
            clone_repo(git, &address.url, &working.path, protocols, GIT_SILENCE, stop, progress)?;
            Carried { tally: Tally::default(), missing: Missing::default(), notes: clone_notes(git, &working.path) }
        }
    };
    if stop.load(Ordering::Relaxed) {
        return Err(STOPPED.to_string());
    }
    progress(Step { phase: "check", ..Step::default() });
    let (name, dest) = finish(working, root, wanted)?;
    let mut keys = Vec::new();
    let mut keys_count = 0u64;
    let (files, bytes) = survey(&dest, |key, _path| {
        keys_count += 1;
        if keys.len() < KEYS_MAX {
            keys.push(key);
        }
    });
    lock(&IMPORTED).insert(name.clone());
    Ok(Imported {
        path: dest.to_string_lossy().into_owned(),
        name,
        files,
        bytes,
        left_out: carried.tally.left_out(),
        links: carried.tally.links,
        missing: carried.missing.list,
        missing_count: carried.missing.count,
        keys,
        keys_count,
        notes: carried.notes,
    })
}

// ── What the person picked ──────────────────────────────────────────────────

#[derive(Default)]
struct PickedSet {
    folders: HashSet<PathBuf>,
    zips: HashSet<PathBuf>,
}

/// Folders and zips the person chose in the system's dialog during this run
/// of the app. The page cannot add to it: it cannot open the dialog's answer.
static PICKED: Lazy<Mutex<PickedSet>> = Lazy::new(|| Mutex::new(PickedSet::default()));
/// Folders this run of the app imported: only their keys can be dropped.
static IMPORTED: Lazy<Mutex<HashSet<String>>> = Lazy::new(|| Mutex::new(HashSet::new()));

const NOT_PICKED: &str = "Choose this in the dialog first: LU imports only what you picked there.";

fn remember_folder(path: &Path) {
    if let Ok(real) = std::fs::canonicalize(path) {
        lock(&PICKED).folders.insert(real);
    }
}

fn remember_zip(path: &Path) {
    if let Ok(real) = std::fs::canonicalize(path) {
        lock(&PICKED).zips.insert(real);
    }
}

/// The folder behind `source`, if the person picked it or the folder it sits in.
fn picked_folder(source: &str) -> Result<PathBuf, String> {
    let real = std::fs::canonicalize(source).map_err(|_| "This folder is not there any more.".to_string())?;
    let picked = lock(&PICKED);
    let allowed = picked.folders.contains(&real) || real.parent().is_some_and(|parent| picked.folders.contains(parent));
    if allowed {
        Ok(real)
    } else {
        Err(NOT_PICKED.to_string())
    }
}

fn picked_zip(source: &str) -> Result<PathBuf, String> {
    let real = std::fs::canonicalize(source).map_err(|_| "This zip is not there any more.".to_string())?;
    if lock(&PICKED).zips.contains(&real) {
        Ok(real)
    } else {
        Err(NOT_PICKED.to_string())
    }
}

// ── Commands ────────────────────────────────────────────────────────────────

/// The work of a command ran on another thread and did not come back.
fn task_lost(lost: tokio::task::JoinError) -> String {
    format!("The import stopped unexpectedly: {lost}")
}

/// A picked folder with what is in it, or None when the dialog was closed.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedFolder {
    /// The folder's own name, for the heading.
    pub label: String,
    pub reading: FolderReading,
}

/// The system's folder dialog, then a reading of what was picked. This is
/// not `pick_folder`: that one makes a folder a place an agent may work in,
/// and a source of an import is only ever read.
#[tauri::command]
pub async fn project_import_pick_folder() -> Result<Option<PickedFolder>, String> {
    let Some(handle) = rfd::AsyncFileDialog::new()
        .set_title("Choose a project folder, or a folder that holds several projects")
        .pick_folder()
        .await
    else {
        return Ok(None);
    };
    let dir = handle.path().to_path_buf();
    tokio::task::spawn_blocking(move || {
        remember_folder(&dir);
        let root = crate::os_paths::agent_workspace_root();
        let _ = std::fs::create_dir_all(&root);
        let label = dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        Some(PickedFolder { label, reading: read_folder(&dir, &root) })
    })
    .await
    .map_err(task_lost)
}

/// The system's file dialog for one or more zips, then a reading of each.
#[tauri::command]
pub async fn project_import_pick_zips() -> Result<Option<Vec<Candidate>>, String> {
    let Some(handles) = rfd::AsyncFileDialog::new()
        .set_title("Choose one or more zip files")
        .add_filter("Zip archives", &["zip"])
        .pick_files()
        .await
    else {
        return Ok(None);
    };
    let paths: Vec<PathBuf> = handles.iter().map(|handle| handle.path().to_path_buf()).collect();
    tokio::task::spawn_blocking(move || {
        Some(
            paths
                .iter()
                .map(|path| {
                    remember_zip(path);
                    read_zip(path)
                })
                .collect(),
        )
    })
    .await
    .map_err(task_lost)
}

/// Check a repository address before it goes on the list.
#[tauri::command]
pub async fn project_import_check_git(address: String) -> Result<GitAddress, String> {
    check_git_address(&address)
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ProgressPayload {
    job: String,
    phase: &'static str,
    files: u64,
    total_files: u64,
    bytes: u64,
    total_bytes: u64,
    note: String,
}

/// Import one project. `kind` is "folder", "zip" or "git"; `source` is what a
/// pick answered with, or a repository address; `job` is a name the page
/// makes up, for progress and for Stop.
#[tauri::command]
pub async fn project_import_run(
    app: tauri::AppHandle,
    job: String,
    kind: String,
    source: String,
    name: String,
) -> Result<Imported, String> {
    let stop = job_start(&job);
    let id = job.clone();
    let result = tokio::task::spawn_blocking(move || {
        let source = match kind.as_str() {
            "folder" => Source::Folder(picked_folder(&source)?),
            "zip" => Source::Zip(picked_zip(&source)?),
            "git" => Source::Git(check_git_address(&source)?),
            other => return Err(format!("LU knows no import of the kind {other:?}.")),
        };
        let root = crate::os_paths::agent_workspace_root();
        let mut sent: Option<(Instant, &'static str)> = None;
        let mut report = |step: Step| {
            use tauri::Emitter;
            let due = match sent {
                Some((at, phase)) => phase != step.phase || at.elapsed() >= Duration::from_millis(150),
                None => true,
            };
            if !due {
                return;
            }
            sent = Some((Instant::now(), step.phase));
            let _ = app.emit(
                PROGRESS_EVENT,
                ProgressPayload {
                    job: job.clone(),
                    phase: step.phase,
                    files: step.files,
                    total_files: step.total_files,
                    bytes: step.bytes,
                    total_bytes: step.total_bytes,
                    note: step.note,
                },
            );
        };
        run_import(&source, &name, &root, OsStr::new("git"), GIT_PROTOCOLS, &stop, &mut report)
    })
    .await
    .map_err(task_lost);
    job_end(&id);
    result?
}

/// Stop a running import. Its working folder is removed.
#[tauri::command]
pub async fn project_import_cancel(job: String) -> Result<(), String> {
    job_stop(&job);
    Ok(())
}

/// Take the files that usually hold keys out of a project this run of the
/// app imported: they go to the system's Trash, and a sign-in inside a
/// `.git/config` is taken out of that file.
#[tauri::command]
pub async fn project_import_drop_keys(name: String) -> Result<Dropped, String> {
    tokio::task::spawn_blocking(move || {
        if !lock(&IMPORTED).contains(&name) {
            return Err("LU only does this for a project it imported since the app was started.".to_string());
        }
        let dir = crate::os_paths::agent_workspace_root().join(&name);
        if !dir.is_dir() {
            return Err("This project folder is not there any more.".to_string());
        }
        Ok(drop_keys_with(&dir, &mut |path| crate::commands::os_trash::system_trash(path)))
    })
    .await
    .map_err(task_lost)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    // ── Helpers ─────────────────────────────────────────────────────────────

    fn write(path: &Path, text: &str) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, text).unwrap();
    }

    /// Every file under `dir` with its text, by its path with forward slashes.
    fn tree(dir: &Path) -> BTreeMap<String, String> {
        let mut out = BTreeMap::new();
        for entry in walkdir::WalkDir::new(dir).min_depth(1).into_iter().flatten() {
            if entry.file_type().is_file() {
                let rel = shown(entry.path().strip_prefix(dir).unwrap());
                out.insert(rel, fs::read_to_string(entry.path()).unwrap_or_else(|_| "<bytes>".to_string()));
            }
        }
        out
    }

    /// The names directly in `dir`, sorted.
    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> =
            fs::read_dir(dir).unwrap().flatten().map(|entry| entry.file_name().to_string_lossy().into_owned()).collect();
        out.sort();
        out
    }

    /// A workspace and a place beside it, both in one temp folder.
    struct Bench {
        _tmp: tempfile::TempDir,
        base: PathBuf,
        root: PathBuf,
        outside: PathBuf,
    }

    fn bench() -> Bench {
        let tmp = tempfile::tempdir().unwrap();
        let base = fs::canonicalize(tmp.path()).unwrap();
        let root = base.join("workspace");
        let outside = base.join("elsewhere");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&outside).unwrap();
        Bench { _tmp: tmp, base, root, outside }
    }

    fn import(source: &Source, wanted: &str, root: &Path) -> Result<Imported, String> {
        run_import(source, wanted, root, OsStr::new("git"), &["file"], &AtomicBool::new(false), &mut |_| {})
    }

    fn left(list: &[LeftOut]) -> Vec<(String, u64)> {
        list.iter().map(|one| (one.name.clone(), one.count)).collect()
    }

    enum Z<'a> {
        File(&'a str, &'a str),
        Exec(&'a str, &'a str),
        Dir(&'a str),
        Link(&'a str, &'a str),
    }

    fn zip_bytes(entries: &[Z<'_>]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(std::io::Cursor::new(Vec::new()));
        let options = zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        for entry in entries {
            match entry {
                Z::File(name, text) => {
                    zip.start_file(*name, options).unwrap();
                    zip.write_all(text.as_bytes()).unwrap();
                }
                Z::Exec(name, text) => {
                    zip.start_file(*name, options.unix_permissions(0o755)).unwrap();
                    zip.write_all(text.as_bytes()).unwrap();
                }
                Z::Dir(name) => zip.add_directory(*name, options).unwrap(),
                Z::Link(name, target) => zip.add_symlink(*name, *target, options).unwrap(),
            }
        }
        zip.finish().unwrap().into_inner()
    }

    fn make_zip(path: &Path, entries: &[Z<'_>]) {
        fs::write(path, zip_bytes(entries)).unwrap();
    }

    fn git(dir: &Path, args: &[&str]) -> String {
        let out = std::process::Command::new("git")
            .current_dir(dir)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .expect("git is installed where these tests run");
        assert!(out.status.success(), "git {args:?} failed: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    /// A repository with one commit in `dir`.
    fn repository(dir: &Path, files: &[(&str, &str)]) {
        fs::create_dir_all(dir).unwrap();
        git(dir, &["init", "-q", "-b", "main"]);
        for (name, text) in files {
            write(&dir.join(name), text);
        }
        git(dir, &["add", "-A"]);
        git(dir, &["commit", "-q", "-m", "first"]);
    }

    fn address(dir: &Path, name: &str) -> Source {
        Source::Git(GitAddress { url: dir.to_string_lossy().into_owned(), name: name.to_string() })
    }

    // ── Names ───────────────────────────────────────────────────────────────

    #[test]
    fn a_name_is_cleaned_into_one_folder_name() {
        let long = "a".repeat(200);
        let table: &[(&str, &str)] = &[
            ("site", "site"),
            ("My Project", "My-Project"),
            ("  spaced   out  ", "spaced-out"),
            ("a - b", "a-b"),
            ("a/b\\c", "a-b-c"),
            ("tab\there", "tab-here"),
            ("what?*<>|\":name", "what-name"),
            ("..hidden", "hidden"),
            ("--option", "option"),
            ("trailing...", "trailing"),
            ("dotted.name.v2", "dotted.name.v2"),
            ("", "project"),
            ("///", "project"),
            (".", "project"),
            ("..", "project"),
            ("CON", "_CON"),
            ("nul.txt", "_nul.txt"),
            ("com1", "_com1"),
            ("LPT9.log", "_LPT9.log"),
            ("COM0", "COM0"),
            ("console", "console"),
            ("проект-ñ", "проект-ñ"),
            (&long, &long[..80]),
        ];
        for (raw, clean) in table {
            assert_eq!(clean_name(raw), *clean, "from {raw:?}");
        }
        // A name that is cut must not end in a dot or a dash either.
        let cut = format!("{}-tail", "b".repeat(79));
        assert_eq!(clean_name(&cut), "b".repeat(79));
    }

    #[test]
    fn a_taken_name_gets_a_number() {
        let b = bench();
        assert_eq!(free_name(&b.root, "site").unwrap(), "site");
        fs::create_dir(b.root.join("site")).unwrap();
        assert_eq!(free_name(&b.root, "site").unwrap(), "site-2");
        // A file of that name takes it just as well.
        write(&b.root.join("site-2"), "a file");
        assert_eq!(free_name(&b.root, "site").unwrap(), "site-3");
        assert_eq!(free_name(&b.root, "other").unwrap(), "other");
    }

    #[test]
    fn a_name_the_app_uses_itself_gets_a_number_too() {
        let b = bench();
        // Nothing of that name is there, and an import still does not take
        // it: an agent chat without an id works in `default`.
        assert_eq!(free_name(&b.root, "default").unwrap(), "default-2");
        assert_eq!(free_name(&b.root, "Default").unwrap(), "Default-2");
        assert_eq!(free_name(&b.root, "__remote__").unwrap(), "__remote__-2");
        assert_eq!(free_name(&b.root, "defaults").unwrap(), "defaults");

        let src = b.outside.join("default");
        write(&src.join("a.txt"), "a");
        let done = import(&Source::Folder(src), "default", &b.root).unwrap();
        assert_eq!(done.name, "default-2");
        assert_eq!(names(&b.root), ["default-2"]);
    }

    #[test]
    fn names_windows_does_not_store_are_told_apart() {
        for name in ["CON", "nul", "aux.txt", "COM1", "lpt3.log", "conin$", "a:b", "what?", "trail.", "trail ", "a\\b", "a\tb", "x<y", "x|y"] {
            assert!(windows_refuses(name), "{name:?} is refused");
        }
        for name in ["readme.md", ".env", "con1", "COM0", "common", "my file.txt", "a.b.c", "nulls"] {
            assert!(!windows_refuses(name), "{name:?} is fine");
        }
    }

    // ── Addresses ───────────────────────────────────────────────────────────

    #[test]
    fn an_address_is_checked_and_brought_into_one_form() {
        let fine: &[(&str, &str, &str)] = &[
            ("https://github.com/owner/project", "https://github.com/owner/project", "project"),
            ("https://github.com/owner/project.git", "https://github.com/owner/project.git", "project"),
            ("  https://github.com/owner/project/  ", "https://github.com/owner/project", "project"),
            ("https://github.com/owner/project/tree/main/src", "https://github.com/owner/project", "project"),
            ("https://github.com/owner/project?tab=readme#top", "https://github.com/owner/project", "project"),
            ("https://www.github.com/owner/project", "https://github.com/owner/project", "project"),
            ("HTTPS://GitHub.com/Owner/My.Project", "https://github.com/Owner/My.Project", "My.Project"),
            ("github.com/owner/project", "https://github.com/owner/project", "project"),
            ("https://bitbucket.org/team/app/src/main/", "https://bitbucket.org/team/app", "app"),
            ("https://gitlab.com/group/sub/project/-/tree/main", "https://gitlab.com/group/sub/project", "project"),
            ("https://git.example.com:8443/team/app.git", "https://git.example.com:8443/team/app.git", "app"),
            ("ssh://git@github.com/owner/project.git", "ssh://git@github.com/owner/project.git", "project"),
            ("ssh://git@git.example.com:2222/srv/app.git", "ssh://git@git.example.com:2222/srv/app.git", "app"),
            ("git@github.com:owner/project.git", "git@github.com:owner/project.git", "project"),
            ("git@git.example.com:team/sub/app", "git@git.example.com:team/sub/app", "app"),
        ];
        for (raw, url, name) in fine {
            let got = check_git_address(raw).unwrap_or_else(|why| panic!("{raw:?} was refused: {why}"));
            assert_eq!((got.url.as_str(), got.name.as_str()), (*url, *name), "from {raw:?}");
        }

        let refused: &[(&str, &str)] = &[
            ("", "Enter the address"),
            ("   ", "Enter the address"),
            ("https://github.com/owner", "needs the owner and the project"),
            ("https://github.com/", "needs the owner and the project"),
            ("https://user:secret@github.com/owner/project", "holds a sign-in"),
            ("https://token@github.com/owner/project", "holds a sign-in"),
            ("ssh://git:secret@github.com/owner/project", "holds a sign-in"),
            ("http://github.com/owner/project", "not encrypted"),
            ("git://github.com/owner/project", "not encrypted"),
            ("file:///home/user/project", "folder on this computer"),
            ("/home/user/project", "folder on this computer"),
            ("~/project", "folder on this computer"),
            ("./project", "folder on this computer"),
            ("..\\project", "folder on this computer"),
            ("C:\\work\\project", "folder on this computer"),
            ("C:/work/project", "folder on this computer"),
            ("two words", "one piece of text"),
            ("ext::sh -c id", "one piece of text"),
            ("https://github.com/owner/pro ject", "one piece of text"),
            ("ext::git-upload-pack", "https and ssh addresses"),
            ("--upload-pack=id", "https and ssh addresses"),
            ("-oProxyCommand=id@host:path", "https and ssh addresses"),
            ("git@-oProxyCommand=id:path", "https and ssh addresses"),
            ("ssh://-oProxyCommand=id/path", "https and ssh addresses"),
            ("ssh://git@github.com/-owner/project", "https and ssh addresses"),
            ("git@github.com:-owner/project", "https and ssh addresses"),
            ("git@github.com:owner/--upload-pack=id", "https and ssh addresses"),
            ("https://github.com/owner/--upload-pack=id", "https and ssh addresses"),
            ("https://", "https and ssh addresses"),
            ("owner/project", "https and ssh addresses"),
            ("project", "https and ssh addresses"),
        ];
        for (raw, why) in refused {
            let got = check_git_address(raw).expect_err(&format!("{raw:?} must be refused"));
            assert!(got.contains(why), "{raw:?} was refused with {got:?}, expected {why:?}");
        }
        assert!(check_git_address(&format!("https://github.com/owner/{}", "p".repeat(2100))).is_err());
    }

    // ── Reading a folder ────────────────────────────────────────────────────

    #[test]
    fn a_folder_with_a_project_mark_reads_as_one_project() {
        let b = bench();
        let dir = b.outside.join("My Site");
        write(&dir.join("Package.json"), "{}");
        write(&dir.join("src/app.js"), "let a = 1");
        write(&dir.join("src/lib/util.js"), "let b = 22");
        write(&dir.join("node_modules/left-pad/index.js"), "x".repeat(5000).as_str());
        write(&dir.join("packages/web/node_modules/y/index.js"), "y");
        write(&dir.join("packages/web/main.js"), "m");

        let reading = read_folder(&dir, &b.root);
        assert_eq!(reading.whole.name, "My-Site");
        assert_eq!(reading.whole.source, dir.to_string_lossy());
        assert_eq!(reading.whole.mark.as_deref(), Some("Package.json"), "the mark as it is spelled there");
        assert_eq!(reading.whole.problem, None);
        assert_eq!(reading.whole.sizes.files, 4);
        assert_eq!(reading.whole.sizes.bytes, 2 + 9 + 10 + 1);
        assert_eq!(left(&reading.whole.sizes.left_out), [("node_modules".to_string(), 2)]);
        assert!(!reading.whole.sizes.capped);
        assert!(!reading.suggest_parts, "a folder with a mark is one project");
        // Its folders are still there to choose from.
        assert_eq!(reading.parts.iter().map(|part| part.name.as_str()).collect::<Vec<_>>(), ["packages", "src"]);
    }

    #[test]
    fn a_folder_without_a_mark_reads_as_a_holder_of_projects() {
        let b = bench();
        let dir = b.outside.join("projects");
        write(&dir.join("beta/Cargo.toml"), "[package]");
        write(&dir.join("beta/src/main.rs"), "fn main() {}");
        write(&dir.join("beta/target/CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55");
        write(&dir.join("beta/target/debug/big"), "0".repeat(9000).as_str());
        write(&dir.join("Alpha one/notes.txt"), "plain");
        write(&dir.join(".cache/x"), "hidden");
        write(&dir.join("node_modules/z/index.js"), "z");
        write(&dir.join("loose.txt"), "loose");

        let reading = read_folder(&dir, &b.root);
        assert!(reading.suggest_parts);
        assert_eq!(reading.whole.mark, None);
        assert_eq!(reading.more_parts, 0);
        let parts: Vec<(&str, Option<&str>, u64)> =
            reading.parts.iter().map(|part| (part.name.as_str(), part.mark.as_deref(), part.sizes.files)).collect();
        // Hidden folders and the ones that are rebuilt anyway are not offered.
        assert_eq!(parts, [("Alpha-one", None, 1), ("beta", Some("Cargo.toml"), 2)]);
        assert_eq!(left(&reading.parts[1].sizes.left_out), [("target".to_string(), 1)]);
        assert_eq!(reading.parts[1].sizes.bytes, 9 + 12);
        assert_eq!(reading.parts[0].source, dir.join("Alpha one").to_string_lossy());
        // The whole counts everything that would be carried: loose.txt and .cache too.
        assert_eq!(reading.whole.sizes.files, 5);
    }

    #[test]
    fn a_folder_inside_the_workspace_or_around_it_is_refused() {
        let b = bench();
        write(&b.root.join("already/readme.md"), "here");
        write(&b.outside.join("fine/readme.md"), "fine");

        let inside = read_folder(&b.root.join("already"), &b.root);
        assert!(inside.whole.problem.as_deref().unwrap().contains("already inside"));
        let around = read_folder(&b.base, &b.root);
        assert!(around.whole.problem.as_deref().unwrap().contains("contains the agent workspace"));
        // As a holder, the workspace is not offered and the folder beside it is.
        let offered: Vec<(&str, bool)> =
            around.parts.iter().map(|part| (part.name.as_str(), part.problem.is_some())).collect();
        assert_eq!(offered, [("elsewhere", false), ("workspace", true)]);

        let before = tree(&b.base);
        let why = import(&Source::Folder(b.root.join("already")), "x", &b.root).unwrap_err();
        assert!(why.contains("already inside"), "{why}");
        let why = import(&Source::Folder(b.base.clone()), "x", &b.root).unwrap_err();
        assert!(why.contains("contains the agent workspace"), "{why}");
        let why = import(&Source::Folder(b.outside.join("gone")), "x", &b.root).unwrap_err();
        assert!(why.contains("not there any more"), "{why}");
        assert_eq!(tree(&b.base), before);
        assert_eq!(names(&b.root), ["already"]);
    }

    // ── Copying a folder ────────────────────────────────────────────────────

    #[test]
    fn a_folder_is_copied_whole_and_the_original_stays_as_it_was() {
        let b = bench();
        let src = b.outside.join("site");
        write(&src.join("package.json"), "{\"name\":\"site\"}");
        write(&src.join("src/app.js"), "let a = 1");
        write(&src.join("src/deep/er/still.txt"), "deep");
        write(&src.join(".git/HEAD"), "ref: refs/heads/main");
        write(&src.join(".git/objects/ab/cdef"), "object");
        write(&src.join(".env"), "KEY=example");
        fs::write(src.join("logo.bin"), [0u8, 159, 146, 150, 255]).unwrap();
        fs::create_dir(src.join("empty")).unwrap();
        let old = SystemTime::UNIX_EPOCH + Duration::from_secs(1_600_000_000);
        fs::File::options().write(true).open(src.join("package.json")).unwrap().set_modified(old).unwrap();
        let before = tree(&src);

        let done = import(&Source::Folder(src.clone()), "site", &b.root).unwrap();

        let dest = b.root.join("site");
        assert_eq!((done.name.as_str(), done.path.as_str()), ("site", dest.to_string_lossy().as_ref()));
        assert_eq!(tree(&dest), before, "the copy holds every file with its text");
        assert_eq!(fs::read(dest.join("logo.bin")).unwrap(), [0u8, 159, 146, 150, 255]);
        assert!(dest.join("empty").is_dir(), "an empty folder comes along");
        assert_eq!(fs::metadata(dest.join("package.json")).unwrap().modified().unwrap(), old, "the date of a file stays");
        assert_eq!(tree(&src), before, "the original is as it was");
        assert_eq!(names(&b.root), ["site"], "no working folder is left");
        // Counted without the history in .git.
        assert_eq!((done.files, done.bytes), (5, 15 + 9 + 4 + 11 + 5));
        assert_eq!((done.links, done.missing_count, done.notes.len()), (0, 0, 0));
        assert!(done.left_out.is_empty());
        assert_eq!(done.keys.iter().map(|key| key.path.as_str()).collect::<Vec<_>>(), [".env"]);
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_may_be_run_may_be_run_in_the_copy() {
        use std::os::unix::fs::PermissionsExt;
        let b = bench();
        let src = b.outside.join("tool");
        write(&src.join("run.sh"), "#!/bin/sh\n");
        write(&src.join("notes.txt"), "n");
        fs::set_permissions(src.join("run.sh"), fs::Permissions::from_mode(0o4755)).unwrap();
        fs::set_permissions(src.join("notes.txt"), fs::Permissions::from_mode(0o640)).unwrap();
        import(&Source::Folder(src), "tool", &b.root).unwrap();
        let mode = |name: &str| fs::metadata(b.root.join("tool").join(name)).unwrap().permissions().mode() & 0o7777;
        assert_eq!(mode("run.sh"), 0o755, "and a set-user bit does not travel");
        assert_eq!(mode("notes.txt"), 0o640);
    }

    #[test]
    fn what_is_rebuilt_anyway_stays_out_and_the_history_comes_along() {
        let b = bench();
        let src = b.outside.join("app");
        write(&src.join("main.py"), "print(1)");
        write(&src.join("node_modules/a/index.js"), "a");
        write(&src.join("web/node_modules/b/index.js"), "b");
        write(&src.join("web/.next/cache/x"), "x");
        write(&src.join("pkg/__pycache__/m.pyc"), "c");
        write(&src.join("env/pyvenv.cfg"), "home = /usr/bin");
        write(&src.join("env/lib/site.py"), "s");
        write(&src.join("target/CACHEDIR.TAG"), "Signature: 8a477f597d28d172789f06886806bc55");
        write(&src.join("target/debug/app"), "binary");
        write(&src.join("dist/bundle.js"), "kept: LU does not guess what a folder called dist is");
        write(&src.join("build/out.txt"), "kept");
        write(&src.join(".git/config"), "[core]\n\tbare = false\n");
        write(&src.join(".git/refs/heads/main"), "0000");

        let done = import(&Source::Folder(src.clone()), "app", &b.root).unwrap();

        let copy: Vec<String> = tree(&b.root.join("app")).into_keys().collect();
        assert_eq!(copy, [".git/config", ".git/refs/heads/main", "build/out.txt", "dist/bundle.js", "main.py"]);
        assert_eq!(
            left(&done.left_out),
            [
                (".next".to_string(), 1),
                ("__pycache__".to_string(), 1),
                ("env".to_string(), 1),
                ("node_modules".to_string(), 2),
                ("target".to_string(), 1)
            ]
        );
        assert_eq!(done.files, 3);
        // The reading before the import says the same.
        assert_eq!(read_folder(&src, &b.root).whole.sizes.left_out, done.left_out);
    }

    #[test]
    fn a_taken_name_is_never_written_into() {
        let b = bench();
        write(&b.root.join("site/keep.txt"), "mine");
        let src = b.outside.join("site");
        write(&src.join("keep.txt"), "theirs");
        write(&src.join("new.txt"), "new");

        let first = import(&Source::Folder(src.clone()), "site", &b.root).unwrap();
        let second = import(&Source::Folder(src), "site", &b.root).unwrap();

        assert_eq!((first.name.as_str(), second.name.as_str()), ("site-2", "site-3"));
        assert_eq!(tree(&b.root.join("site")), BTreeMap::from([("keep.txt".to_string(), "mine".to_string())]));
        assert_eq!(names(&b.root), ["site", "site-2", "site-3"]);
        assert_eq!(fs::read_to_string(b.root.join("site-2/keep.txt")).unwrap(), "theirs");
    }

    #[test]
    fn the_name_that_was_asked_for_is_cleaned() {
        let b = bench();
        let src = b.outside.join("x");
        write(&src.join("a.txt"), "a");
        let done = import(&Source::Folder(src.clone()), "../../My New: Project ", &b.root).unwrap();
        assert_eq!(done.name, "My-New-Project");
        let done = import(&Source::Folder(src), "", &b.root).unwrap();
        assert_eq!(done.name, "project");
        assert_eq!(names(&b.base), ["elsewhere", "workspace"], "nothing landed beside the workspace");
        assert_eq!(names(&b.root), ["My-New-Project", "project"]);
    }

    #[test]
    fn a_stopped_copy_leaves_nothing_behind() {
        let b = bench();
        let src = b.outside.join("big");
        for i in 0..40 {
            write(&src.join(format!("dir{}/file{i}.txt", i % 4)), "some text");
        }
        let before = tree(&src);

        // Stopped while it copies.
        let stop = AtomicBool::new(false);
        let mut copied = 0;
        let got = run_import(&Source::Folder(src.clone()), "big", &b.root, OsStr::new("git"), &[], &stop, &mut |step| {
            if step.phase == "copy" && step.files == 5 {
                copied = step.files;
                stop.store(true, Ordering::SeqCst);
            }
        });
        assert_eq!(got.unwrap_err(), STOPPED);
        assert_eq!(copied, 5);
        assert!(names(&b.root).is_empty(), "left behind: {:?}", names(&b.root));

        // Stopped before it began.
        let stop = AtomicBool::new(true);
        let got = run_import(&Source::Folder(src.clone()), "big", &b.root, OsStr::new("git"), &[], &stop, &mut |_| {});
        assert_eq!(got.unwrap_err(), STOPPED);
        assert!(names(&b.root).is_empty());
        assert_eq!(tree(&src), before);
    }

    #[test]
    fn the_final_name_appears_only_when_the_copy_is_whole() {
        let b = bench();
        let src = b.outside.join("site");
        for i in 0..6 {
            write(&src.join(format!("f{i}.txt")), "text");
        }
        let mut during: Vec<Vec<String>> = Vec::new();
        let stop = AtomicBool::new(false);
        let done = run_import(&Source::Folder(src), "site", &b.root, OsStr::new("git"), &[], &stop, &mut |step| {
            if step.phase == "copy" || step.phase == "check" {
                during.push(names(&b.root));
            }
        })
        .unwrap();
        assert!(during.len() >= 7);
        for seen in &during {
            assert_eq!(seen.len(), 1, "one working folder and nothing else: {seen:?}");
            assert!(seen[0].starts_with(WORKING_PREFIX) && seen[0].len() == WORKING_PREFIX.len() + 32, "{seen:?}");
        }
        assert_eq!(names(&b.root), ["site"]);
        assert_eq!(done.files, 6);
    }

    #[test]
    fn a_folder_without_files_is_not_imported() {
        let b = bench();
        let src = b.outside.join("hollow");
        fs::create_dir_all(src.join("only/folders")).unwrap();
        write(&src.join("node_modules/x.js"), "left out");
        let why = import(&Source::Folder(src), "hollow", &b.root).unwrap_err();
        assert_eq!(why, "This folder holds no files.");
        assert!(names(&b.root).is_empty());
    }

    #[test]
    fn a_file_that_went_away_is_named_and_the_rest_arrives() {
        let b = bench();
        let src = b.outside.join("moving");
        write(&src.join("a.txt"), "a");
        write(&src.join("b.txt"), "b");
        write(&src.join("z.txt"), "z");
        let stop = AtomicBool::new(false);
        let mut removed = false;
        // Gone after the folder was listed and before its turn came.
        let done = run_import(&Source::Folder(src.clone()), "moving", &b.root, OsStr::new("git"), &[], &stop, &mut |step| {
            if step.phase == "copy" && !removed {
                removed = true;
                fs::remove_file(src.join("z.txt")).unwrap();
            }
        })
        .unwrap();
        assert_eq!((done.missing.clone(), done.missing_count), (vec!["z.txt".to_string()], 1));
        let copy: Vec<String> = tree(&b.root.join("moving")).into_keys().collect();
        assert_eq!(copy, ["a.txt", "b.txt"]);
        assert_eq!(done.files, 2);
    }

    #[cfg(unix)]
    #[test]
    fn links_are_counted_and_neither_followed_nor_copied() {
        let b = bench();
        write(&b.outside.join("private/secret.txt"), "not part of the project");
        let src = b.outside.join("linked");
        write(&src.join("real.txt"), "real");
        std::os::unix::fs::symlink(b.outside.join("private/secret.txt"), src.join("file-link")).unwrap();
        std::os::unix::fs::symlink(b.outside.join("private"), src.join("folder-link")).unwrap();
        std::os::unix::fs::symlink("/nowhere/at/all", src.join("dead-link")).unwrap();
        // A project folder that is itself reached through a link inside a holder.
        std::os::unix::fs::symlink(b.outside.join("private"), b.outside.join("holder-link")).unwrap();

        assert_eq!(read_folder(&src, &b.root).whole.sizes.links, 3);
        let done = import(&Source::Folder(src.clone()), "linked", &b.root).unwrap();
        assert_eq!(done.links, 3);
        assert_eq!(names(&b.root.join("linked")), ["real.txt"]);
        assert_eq!(fs::read_to_string(b.outside.join("private/secret.txt")).unwrap(), "not part of the project");

        let holder = read_folder(&b.outside, &b.root);
        let offered: Vec<&str> = holder.parts.iter().map(|part| part.name.as_str()).collect();
        assert_eq!(offered, ["linked", "private"], "a linked folder is not offered as a project");
    }

    #[test]
    fn a_git_link_that_leads_out_stays_out() {
        let b = bench();
        let src = b.outside.join("worktree");
        write(&src.join(".git"), "gitdir: /somewhere/else/main/.git/worktrees/feature\n");
        write(&src.join("code.py"), "x = 1");
        // A submodule's link points into the project's own history and stays.
        write(&src.join("vendor/lib/.git"), "gitdir: ../../.git-modules/lib\n");
        write(&src.join("vendor/lib/lib.py"), "y = 2");

        let done = import(&Source::Folder(src.clone()), "worktree", &b.root).unwrap();
        let copy: Vec<String> = tree(&b.root.join("worktree")).into_keys().collect();
        assert_eq!(copy, ["code.py", "vendor/lib/.git", "vendor/lib/lib.py"]);
        assert_eq!(left(&done.left_out), [(GIT_LINK.to_string(), 1)]);
        assert_eq!(done.notes, [GIT_LINK_NOTE]);
        assert!(src.join(".git").is_file(), "the original keeps its link");

        let probe = b.outside.join("probe");
        let leaves = |text: &str, rel: &str| {
            write(&probe, text);
            gitdir_leaves(&probe, Path::new(rel))
        };
        assert!(leaves("gitdir: /abs/repo/.git/worktrees/a", ".git"));
        assert!(leaves("gitdir: C:/work/repo/.git/worktrees/a\r\n", ".git"));
        assert!(leaves("gitdir: C:\\work\\repo\\.git", "sub/.git"));
        assert!(leaves("gitdir: \\\\server\\share\\repo.git", ".git"));
        assert!(leaves("gitdir: ../main/.git/worktrees/a", ".git"));
        assert!(leaves("gitdir: ../../outside/.git", "sub/.git"));
        assert!(leaves("gitdir: a/../../b", ".git"));
        assert!(!leaves("gitdir: ../.git/modules/sub", "sub/.git"));
        assert!(!leaves("gitdir: .real-git", ".git"));
        assert!(!leaves("just a file that is called .git", ".git"));
        assert!(!leaves("", ".git"));
    }

    #[test]
    fn the_list_of_other_working_folders_stays_out_of_a_copied_history() {
        let b = bench();
        let src = b.outside.join("main");
        write(&src.join(".git/HEAD"), "ref: refs/heads/main");
        write(&src.join(".git/worktrees/feature/gitdir"), "/somewhere/else/feature/.git");
        write(&src.join("docs/worktrees/readme.md"), "a folder that only shares the name");
        write(&src.join("code.py"), "x = 1");
        let done = import(&Source::Folder(src), "main", &b.root).unwrap();
        let copy: Vec<String> = tree(&b.root.join("main")).into_keys().collect();
        assert_eq!(copy, [".git/HEAD", "code.py", "docs/worktrees/readme.md"]);
        assert_eq!(left(&done.left_out), [(GIT_WORKTREES.to_string(), 1)]);
    }

    // ── What the person picked ──────────────────────────────────────────────

    #[test]
    fn only_what_was_picked_is_accepted() {
        let b = bench();
        let holder = b.outside.join("holder");
        write(&holder.join("one/deep/readme.md"), "r");
        write(&b.outside.join("beside/readme.md"), "r");
        let zip = b.outside.join("picked.zip");
        let other = b.outside.join("other.zip");
        make_zip(&zip, &[Z::File("a.txt", "a")]);
        make_zip(&other, &[Z::File("a.txt", "a")]);
        let text = |path: &Path| path.to_string_lossy().into_owned();

        assert_eq!(picked_folder(&text(&holder)).unwrap_err(), NOT_PICKED);
        assert_eq!(picked_zip(&text(&zip)).unwrap_err(), NOT_PICKED);

        remember_folder(&holder);
        remember_zip(&zip);

        assert_eq!(picked_folder(&text(&holder)).unwrap(), holder);
        assert_eq!(picked_folder(&text(&holder.join("one"))).unwrap(), holder.join("one"));
        assert_eq!(picked_folder(&text(&holder.join("one/deep"))).unwrap_err(), NOT_PICKED, "not a folder two levels down");
        assert_eq!(picked_folder(&text(&b.outside.join("beside"))).unwrap_err(), NOT_PICKED);
        assert_eq!(picked_folder(&text(&b.outside)).unwrap_err(), NOT_PICKED, "not the folder around it");
        // A path that climbs out of the picked folder is what it leads to.
        assert_eq!(picked_folder(&text(&holder.join("one/../../beside"))).unwrap_err(), NOT_PICKED);
        assert!(picked_folder(&text(&holder.join("gone"))).unwrap_err().contains("not there any more"));

        assert_eq!(picked_zip(&text(&zip)).unwrap(), zip);
        assert_eq!(picked_zip(&text(&other)).unwrap_err(), NOT_PICKED);
        assert_eq!(picked_zip(&text(&holder)).unwrap_err(), NOT_PICKED, "a picked folder is no picked zip");
    }

    // ── Zip archives ────────────────────────────────────────────────────────

    #[test]
    fn a_zip_is_unpacked_without_its_wrapping_folder() {
        let b = bench();
        let zip = b.outside.join("site-main.zip");
        make_zip(
            &zip,
            &[
                Z::Dir("site-main/"),
                Z::File("site-main/package.json", "{}"),
                Z::Dir("site-main/src/"),
                Z::File("site-main/src/app.js", "let a = 1"),
                Z::Dir("site-main/empty/"),
                Z::Exec("site-main/run.sh", "#!/bin/sh\n"),
                Z::File("__MACOSX/site-main/._package.json", "finder"),
            ],
        );
        let seen = read_zip(&zip);
        assert_eq!((seen.name.as_str(), seen.problem.as_deref(), seen.sizes.files), ("site-main", None, 3));
        assert_eq!(seen.sizes.bytes, 2 + 9 + 10);

        let done = import(&Source::Zip(zip.clone()), "site", &b.root).unwrap();
        let dest = b.root.join("site");
        let copy: Vec<String> = tree(&dest).into_keys().collect();
        assert_eq!(copy, ["package.json", "run.sh", "src/app.js"]);
        assert!(dest.join("empty").is_dir());
        assert_eq!(fs::read_to_string(dest.join("src/app.js")).unwrap(), "let a = 1");
        assert_eq!(left(&done.left_out), [("__MACOSX".to_string(), 1)]);
        assert_eq!((done.files, done.missing_count), (3, 0));
        assert_eq!(names(&b.root), ["site"]);
        assert!(zip.is_file(), "the zip stays where it was");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(dest.join("run.sh")).unwrap().permissions().mode() & 0o111, 0o111);
        }
    }

    #[test]
    fn a_zip_without_a_wrapping_folder_keeps_its_layout() {
        let b = bench();
        let flat = b.outside.join("flat.zip");
        make_zip(&flat, &[Z::File("readme.md", "r"), Z::File("src/a.py", "a")]);
        import(&Source::Zip(flat), "flat", &b.root).unwrap();
        assert_eq!(tree(&b.root.join("flat")).into_keys().collect::<Vec<_>>(), ["readme.md", "src/a.py"]);

        let two = b.outside.join("two.zip");
        make_zip(&two, &[Z::File("web/index.html", "w"), Z::File("api/main.py", "a")]);
        import(&Source::Zip(two), "two", &b.root).unwrap();
        assert_eq!(tree(&b.root.join("two")).into_keys().collect::<Vec<_>>(), ["api/main.py", "web/index.html"]);
    }

    #[test]
    fn a_zip_entry_that_leaves_its_folder_refuses_the_whole_archive() {
        let b = bench();
        for (at, bad) in ["../evil.txt", "sub/../../evil.txt", "..\\evil.txt", "a/b/../../../../evil.txt"].iter().enumerate() {
            let zip = b.outside.join(format!("bad{at}.zip"));
            make_zip(&zip, &[Z::File("fine.txt", "fine"), Z::File(bad, "evil")]);
            let seen = read_zip(&zip);
            assert!(seen.problem.as_deref().unwrap_or("").contains("outside its own folder"), "{bad}: {:?}", seen.problem);
            let why = import(&Source::Zip(zip), "bad", &b.root).unwrap_err();
            assert!(why.contains("outside its own folder") && why.contains("did not unpack any of it"), "{bad}: {why}");
            assert!(names(&b.root).is_empty(), "{bad}: nothing was unpacked, not even the file that was fine");
        }
        let anywhere: Vec<String> = tree(&b.base).into_keys().filter(|path| path.contains("evil")).collect();
        assert!(anywhere.is_empty(), "{anywhere:?}");

        // A name that starts at the root of a disk is read as a name inside the project.
        let rooted = b.outside.join("rooted.zip");
        make_zip(&rooted, &[Z::File("/etc/inside.txt", "inside"), Z::File("fine.txt", "fine")]);
        import(&Source::Zip(rooted), "rooted", &b.root).unwrap();
        assert_eq!(tree(&b.root.join("rooted")).into_keys().collect::<Vec<_>>(), ["etc/inside.txt", "fine.txt"]);
    }

    #[test]
    fn a_zip_leaves_out_what_is_rebuilt_its_links_and_its_git() {
        let b = bench();
        let zip = b.outside.join("mixed.zip");
        make_zip(
            &zip,
            &[
                Z::File("src/main.py", "print(1)"),
                Z::File("node_modules/x/index.js", "x"),
                Z::File("env/pyvenv.cfg", "home = /usr/bin"),
                Z::File("env/lib/site.py", "s"),
                Z::Dir(".git/"),
                Z::File(".git/config", "[core]\n\tfsmonitor = ./run-me\n"),
                Z::File(".git/hooks/post-checkout", "#!/bin/sh\n"),
                Z::File("vendor/lib/.git", "gitdir: ../../renamed-history\n"),
                Z::File("vendor/lib/lib.py", "y = 2"),
                Z::File("docs/.GIT/config", "[core]\n"),
                Z::Link("passwords", "/etc/passwd"),
                Z::Link("src/up", ".."),
            ],
        );
        let seen = read_zip(&zip);
        assert_eq!((seen.sizes.files, seen.sizes.links), (2, 2));

        let done = import(&Source::Zip(zip), "mixed", &b.root).unwrap();
        let dest = b.root.join("mixed");
        assert_eq!(tree(&dest).into_keys().collect::<Vec<_>>(), ["src/main.py", "vendor/lib/lib.py"]);
        assert_eq!(names(&dest), ["src", "vendor"]);
        assert_eq!(names(&dest.join("src")), ["main.py"]);
        assert_eq!(
            left(&done.left_out),
            [(GIT_HISTORY.to_string(), 3), ("env".to_string(), 1), ("node_modules".to_string(), 1)]
        );
        assert_eq!(done.links, 2);
        assert_eq!(done.notes, [GIT_ZIP_NOTE]);
    }

    #[test]
    fn a_file_that_is_no_zip_is_refused_in_words() {
        let b = bench();
        let fake = b.outside.join("fake.zip");
        write(&fake, "this is plain text and no archive");
        assert!(read_zip(&fake).problem.unwrap().starts_with("This is not a zip LU can read"));
        assert!(import(&Source::Zip(fake), "fake", &b.root).unwrap_err().starts_with("This is not a zip LU can read"));

        let hollow = b.outside.join("hollow.zip");
        make_zip(&hollow, &[Z::Dir("only/"), Z::File("node_modules/x.js", "x")]);
        assert_eq!(import(&Source::Zip(hollow), "hollow", &b.root).unwrap_err(), "This zip holds no files LU can unpack.");

        let gone = import(&Source::Zip(b.outside.join("gone.zip")), "gone", &b.root).unwrap_err();
        assert!(gone.starts_with("The zip could not be opened"), "{gone}");
        assert!(names(&b.root).is_empty());
    }

    #[test]
    fn a_zip_that_holds_more_than_it_says_is_stopped() {
        let b = bench();
        let mut bytes = zip_bytes(&[Z::File("big.bin", &"0".repeat(300_000)), Z::File("ok.txt", "ok")]);
        // Both places that state how large big.bin is once unpacked now say 10.
        let said = 300_000u32.to_le_bytes();
        let mut patched = 0;
        for at in 0..bytes.len() - 4 {
            if bytes[at..at + 4] == said {
                bytes[at..at + 4].copy_from_slice(&10u32.to_le_bytes());
                patched += 1;
            }
        }
        assert_eq!(patched, 2, "the local header and the list at the end");
        let zip = b.outside.join("lying.zip");
        fs::write(&zip, bytes).unwrap();
        assert_eq!(read_zip(&zip).sizes.bytes, 12);

        // Whichever guard speaks first, the reader's own or the count here:
        // the file does not land.
        match import(&Source::Zip(zip), "lying", &b.root) {
            Err(why) => {
                assert!(why.contains("damaged") || why.contains("could not be read"), "{why}");
                assert!(names(&b.root).is_empty());
            }
            Ok(done) => {
                assert_eq!(done.missing, ["big.bin"]);
                assert!(!b.root.join("lying/big.bin").exists());
            }
        }
    }

    #[test]
    fn bytes_are_moved_up_to_what_was_announced_and_not_past_a_stop() {
        let stop = AtomicBool::new(false);
        let mut buffer = [0u8; 8];
        let mut sink = Vec::new();
        assert!(matches!(pump(&mut &[7u8; 100][..], &mut sink, Some(100), &mut buffer, &stop), Ok(100)));
        assert_eq!(sink, [7u8; 100]);

        let mut sink = Vec::new();
        assert!(matches!(pump(&mut &[7u8; 100][..], &mut sink, Some(10), &mut buffer, &stop), Err(Pump::Overrun)));
        assert!(sink.len() <= 10, "nothing past what the archive announced is written: {}", sink.len());

        stop.store(true, Ordering::SeqCst);
        let mut sink = Vec::new();
        assert!(matches!(pump(&mut &[7u8; 100][..], &mut sink, None, &mut buffer, &stop), Err(Pump::Stopped)));
        assert!(sink.is_empty());
    }

    #[test]
    fn names_windows_cannot_store_stay_out_of_a_zip_there() {
        let bytes = zip_bytes(&[
            Z::File("fine.txt", "fine"),
            Z::File("aux.txt", "device"),
            Z::File("notes/file.txt:hidden", "a stream of another file"),
            Z::File("trail./x.txt", "x"),
            Z::Dir("CON/"),
            Z::File("CON/readme.md", "r"),
        ]);
        let planned = |windows: bool| {
            let mut archive = zip::ZipArchive::new(std::io::Cursor::new(bytes.clone())).unwrap();
            let plan = plan_zip(&mut archive, windows).unwrap();
            (
                plan.files.iter().map(|item| shown(&item.rel)).collect::<Vec<_>>(),
                plan.unstorable.iter().map(|rel| shown(rel)).collect::<Vec<_>>(),
                plan.dirs.len(),
            )
        };
        let (files, unstorable, dirs) = planned(true);
        assert_eq!(files, ["fine.txt"]);
        assert_eq!(unstorable, ["aux.txt", "notes/file.txt:hidden", "trail./x.txt", "CON/readme.md"]);
        assert_eq!(dirs, 0);
        let (files, unstorable, dirs) = planned(false);
        assert_eq!(files.len(), 5);
        assert!(unstorable.is_empty());
        assert_eq!(dirs, 1);
    }

    // ── Cloning ─────────────────────────────────────────────────────────────

    #[test]
    fn a_repository_is_cloned_with_its_history() {
        let b = bench();
        let origin = b.outside.join("origin");
        repository(&origin, &[("readme.md", "hello"), ("src/lib.rs", "pub fn f() {}"), (".env", "KEY=example")]);
        let mut phases: Vec<&'static str> = Vec::new();
        let done = run_import(
            &address(&origin, "origin"),
            "cloned",
            &b.root,
            OsStr::new("git"),
            &["file"],
            &AtomicBool::new(false),
            &mut |step| {
                if phases.last() != Some(&step.phase) {
                    phases.push(step.phase);
                }
            },
        )
        .unwrap();
        let dest = b.root.join("cloned");
        assert_eq!(done.name, "cloned");
        assert_eq!(fs::read_to_string(dest.join("src/lib.rs")).unwrap(), "pub fn f() {}");
        assert_eq!(git(&dest, &["log", "--format=%s"]), "first");
        assert_eq!(git(&dest, &["config", "core.symlinks"]), "false");
        assert_eq!(git(&dest, &["status", "--porcelain"]), "", "the clone is clean");
        assert_eq!(done.files, 3, "counted without the history");
        assert_eq!(done.keys.iter().map(|key| key.path.as_str()).collect::<Vec<_>>(), [".env"]);
        assert_eq!(phases.last(), Some(&"check"));
        assert_eq!(names(&b.root), ["cloned"]);
        assert!(done.notes.is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_a_repository_arrives_as_a_plain_file() {
        let b = bench();
        let origin = b.outside.join("origin");
        fs::create_dir_all(&origin).unwrap();
        std::os::unix::fs::symlink("/etc/hostname", origin.join("host")).unwrap();
        repository(&origin, &[("readme.md", "hello"), (".gitmodules", "")]);
        let done = import(&address(&origin, "origin"), "linked", &b.root).unwrap();
        let link = b.root.join("linked/host");
        assert!(fs::symlink_metadata(&link).unwrap().file_type().is_file(), "not a link any more");
        assert_eq!(fs::read_to_string(&link).unwrap(), "/etc/hostname", "it holds the place the link named");
        assert_eq!(
            done.notes,
            [
                "This repository has submodules. They were not fetched.",
                "1 link in this repository was checked out as a plain file."
            ]
        );
    }

    #[test]
    fn a_clone_that_fails_says_why_and_leaves_nothing() {
        let b = bench();
        let why = import(&address(&b.outside.join("no-repository-here"), "x"), "x", &b.root).unwrap_err();
        assert!(why.starts_with("Git could not clone this repository. Git said: "), "{why}");
        assert!(why.contains("no-repository-here"), "git's own words are in it: {why}");
        assert!(names(&b.root).is_empty());
    }

    #[test]
    fn a_kind_of_address_that_is_closed_is_refused_by_git_itself() {
        let b = bench();
        let origin = b.outside.join("origin");
        repository(&origin, &[("readme.md", "hello")]);
        let got = run_import(
            &address(&origin, "origin"),
            "x",
            &b.root,
            OsStr::new("git"),
            GIT_PROTOCOLS,
            &AtomicBool::new(false),
            &mut |_| {},
        );
        let why = got.unwrap_err();
        assert!(why.starts_with("This kind of address is closed for imports."), "{why}");
        assert!(names(&b.root).is_empty());
    }

    #[test]
    fn git_that_is_not_installed_is_said_plainly() {
        let b = bench();
        let got = run_import(
            &address(&b.outside, "x"),
            "x",
            &b.root,
            OsStr::new("a-program-that-is-not-installed-anywhere"),
            GIT_PROTOCOLS,
            &AtomicBool::new(false),
            &mut |_| {},
        );
        assert_eq!(got.unwrap_err(), GIT_MISSING);
        assert!(names(&b.root).is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn a_silent_clone_is_stopped() {
        let b = bench();
        let fake = b.outside.join("silent-git");
        crate::test_support::write_script(&fake, "#!/bin/sh\nsleep 30\n");
        let started = Instant::now();
        let dest = b.root.join("dest");
        fs::create_dir(&dest).unwrap();
        let got = clone_repo(
            fake.as_os_str(),
            "https://git.example.com/owner/project",
            &dest,
            GIT_PROTOCOLS,
            Duration::from_millis(400),
            &AtomicBool::new(false),
            &mut |_| {},
        );
        let why = got.unwrap_err();
        assert!(why.starts_with("Git sent nothing for 1 second, so LU stopped it."), "{why}");
        assert!(started.elapsed() < Duration::from_secs(10), "it took {:?}", started.elapsed());
    }

    #[cfg(unix)]
    #[test]
    fn stop_ends_a_running_clone_and_its_working_folder() {
        let b = bench();
        let fake = b.outside.join("slow-git");
        // It writes into the folder it was given (the last word), talks, then hangs.
        crate::test_support::write_script(
            &fake,
            "#!/bin/sh\nfor last; do :; done\necho half > \"$last/half.txt\"\necho 'Receiving objects:  10%' >&2\nsleep 30\n",
        );
        let stop = AtomicBool::new(false);
        let started = Instant::now();
        let mut notes: Vec<String> = Vec::new();
        let got = run_import(
            &Source::Git(check_git_address("https://git.example.com/owner/project").unwrap()),
            "project",
            &b.root,
            fake.as_os_str(),
            GIT_PROTOCOLS,
            &stop,
            &mut |step| {
                if step.phase == "clone" && step.note.contains("Receiving objects") {
                    notes.push(step.note);
                    stop.store(true, Ordering::SeqCst);
                }
            },
        );
        assert_eq!(got.unwrap_err(), STOPPED);
        assert_eq!(notes.first().map(String::as_str), Some("Receiving objects:  10%"));
        assert!(started.elapsed() < Duration::from_secs(10), "it took {:?}", started.elapsed());
        assert!(names(&b.root).is_empty(), "left behind: {:?}", names(&b.root));
    }

    #[cfg(unix)]
    #[test]
    fn git_is_started_without_a_terminal_to_ask_on_and_with_everything_else_closed() {
        let b = bench();
        let fake = b.outside.join("telling-git");
        let told = b.outside.join("told.txt");
        crate::test_support::write_script(
            &fake,
            format!(
                "#!/bin/sh\n{{ printf '%s\\n' \"$@\"; echo \"prompt=$GIT_TERMINAL_PROMPT\"; }} > '{}'\nexit 3\n",
                told.display()
            ),
        );
        let dest = b.root.join("dest");
        fs::create_dir(&dest).unwrap();
        let got = clone_repo(
            fake.as_os_str(),
            "https://git.example.com/owner/project",
            &dest,
            GIT_PROTOCOLS,
            Duration::from_secs(20),
            &AtomicBool::new(false),
            &mut |_| {},
        );
        assert_eq!(got.unwrap_err(), "Git could not clone this repository.");
        let told: Vec<String> = fs::read_to_string(&told).unwrap().lines().map(str::to_string).collect();
        assert_eq!(
            told,
            [
                "-c",
                "protocol.allow=never",
                "-c",
                "protocol.https.allow=always",
                "-c",
                "protocol.ssh.allow=always",
                "clone",
                "--progress",
                "--no-recurse-submodules",
                "--config",
                "core.symlinks=false",
                "--",
                "https://git.example.com/owner/project",
                dest.to_string_lossy().as_ref(),
                "prompt=0",
            ]
        );
    }

    #[test]
    fn a_failed_clone_is_explained() {
        let table: &[(&str, &str)] = &[
            (
                "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
                "The server did not let this computer in",
            ),
            (
                "remote: Repository not found.\nfatal: repository 'https://github.com/owner/project/' not found",
                "The server did not let this computer in",
            ),
            (
                "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
                "The server did not let this computer in",
            ),
            ("remote: Invalid username or password.\nfatal: Authentication failed for 'https://x/'", "The server did not let"),
            ("Host key verification failed.\nfatal: Could not read from remote repository.", "has not connected to that server over ssh"),
            ("fatal: unable to access 'https://git.example.com/a/b/': Could not resolve host: git.example.com", "could not reach the server"),
            ("fatal: transport 'file' not allowed", "closed for imports"),
            ("fatal: something nobody has seen before", "Git could not clone this repository."),
        ];
        for (said, lead) in table {
            let got = explain_git_failure(said);
            assert!(got.contains(lead), "{said:?} became {got:?}");
            assert!(got.contains("Git said: "), "git's own words follow: {got:?}");
        }
        assert_eq!(explain_git_failure(""), "Git could not clone this repository.");
        let long = "one\ntwo\nthree\nfour\nfatal: five";
        assert!(explain_git_failure(long).ends_with("Git said: three four fatal: five"), "the last three lines");
    }

    #[test]
    fn what_git_says_is_kept_as_lines() {
        let mut said = Said::default();
        said.feed(b"Cloning into 'x'...\nReceiving objects:  10% (1/10)\rReceiving obj");
        assert_eq!(said.last, "Receiving objects:  10% (1/10)");
        said.feed(b"ects: 100% (10/10)\rReceiving objects: 100% (10/10), done.\nfatal: bo");
        assert_eq!(said.last, "Receiving objects: 100% (10/10), done.");
        said.feed(b"om\n\n");
        assert_eq!(said.last, "fatal: boom");
        assert_eq!(said.tail(), "Cloning into 'x'...\nReceiving objects: 100% (10/10), done.\nfatal: boom");

        // Windows line ends.
        let mut said = Said::default();
        said.feed(b"first line\r\nsecond line\r");
        said.feed(b"\nprogress 1\rprogress 2\rthird line\r\n");
        assert_eq!(said.tail(), "first line\nsecond line\nthird line");

        // Only the newest lines are kept.
        let mut said = Said::default();
        for n in 0..40 {
            said.feed(format!("line {n}\n").as_bytes());
        }
        assert_eq!(said.kept.len(), 12);
        assert_eq!(said.kept.front().map(String::as_str), Some("line 28"));
    }

    #[test]
    fn a_length_of_time_is_said_in_words() {
        assert_eq!(span(GIT_SILENCE), "10 minutes");
        assert_eq!(span(Duration::from_secs(60)), "1 minute");
        assert_eq!(span(Duration::from_secs(45)), "45 seconds");
        assert_eq!(span(Duration::from_millis(400)), "1 second");
    }

    // ── Files that usually hold keys ────────────────────────────────────────

    const CONFIG_WITH_SIGN_IN: &str = "[core]\n\trepositoryformatversion = 0\n[remote \"origin\"]\n\turl = https://someone:not-a-real-token@git.example.com/owner/project.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[http \"https://git.example.com/\"]\n\textraheader = AUTHORIZATION: basic bm90LWEtcmVhbC10b2tlbg==\n[branch \"main\"]\n\tremote = origin\n";
    const CONFIG_CLEAN: &str = "[core]\n\trepositoryformatversion = 0\n[remote \"origin\"]\n\turl = https://git.example.com/owner/project.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[http \"https://git.example.com/\"]\n[branch \"main\"]\n\tremote = origin\n";

    fn project_with_keys(dir: &Path) {
        write(&dir.join(".env"), "KEY=example");
        write(&dir.join(".env.example"), "KEY=");
        write(&dir.join("config/.env.production"), "KEY=example");
        write(&dir.join("keys/id_rsa"), "example");
        write(&dir.join("deploy.pem"), "example");
        write(&dir.join(".npmrc"), "example");
        write(&dir.join("src/app.js"), "let a = 1");
        write(&dir.join("src/environment.ts"), "export {}");
        write(&dir.join(".git/config"), CONFIG_WITH_SIGN_IN);
        write(&dir.join(".git/HEAD"), "ref: refs/heads/main");
    }

    #[test]
    fn files_that_usually_hold_keys_are_listed_after_an_import() {
        let b = bench();
        let src = b.outside.join("with-keys");
        project_with_keys(&src);
        let done = import(&Source::Folder(src), "with-keys", &b.root).unwrap();
        let keys: Vec<(&str, &str)> = done.keys.iter().map(|key| (key.path.as_str(), key.fix)).collect();
        assert_eq!(
            keys,
            [
                (".env", "trash"),
                (".git/config", "clean"),
                (".npmrc", "trash"),
                ("config/.env.production", "trash"),
                ("deploy.pem", "trash"),
                ("keys/id_rsa", "trash"),
            ]
        );
        assert_eq!(done.keys_count, 6);
        assert_eq!(done.keys[0].why, "environment secrets (.env)");
        assert_eq!(done.keys[1].why, GIT_CONFIG_WHY);
        // The import itself changes nothing in the copy: the person decides.
        assert_eq!(fs::read_to_string(b.root.join("with-keys/.git/config")).unwrap(), CONFIG_WITH_SIGN_IN);
    }

    #[test]
    fn a_sign_in_is_taken_out_of_a_git_config() {
        assert_eq!(scrub_git_config(CONFIG_WITH_SIGN_IN).as_deref(), Some(CONFIG_CLEAN));
        assert_eq!(scrub_git_config(CONFIG_CLEAN), None, "nothing to take out");
        let table: &[(&str, Option<&str>)] = &[
            ("\turl = https://token@github.com/o/p.git\n", Some("\turl = https://github.com/o/p.git\n")),
            ("\tpushurl = https://u:p@github.com/o/p.git\r\n", Some("\tpushurl = https://github.com/o/p.git\r\n")),
            ("\turl = http://u:p@host.example.com:8080/p.git", Some("\turl = http://host.example.com:8080/p.git")),
            ("\tURL = HTTPS://u:p@github.com/o/p.git\n", Some("\tURL = HTTPS://github.com/o/p.git\n")),
            ("\textraHeader = Authorization: Bearer abc\n", Some("")),
            ("\turl = git@github.com:o/p.git\n", None),
            ("\turl = ssh://git@github.com/o/p.git\n", None),
            ("\turl = https://github.com/o/p@v2.git\n", None),
            ("\temail = someone@example.com\n", None),
            ("\textraheader = X-Trace: 1\n", None),
            ("[remote \"origin\"]\n", None),
        ];
        for (line, clean) in table {
            assert_eq!(scrub_git_config(line).as_deref(), *clean, "from {line:?}");
        }
    }

    #[test]
    fn taking_the_keys_out_moves_the_files_and_cleans_the_config() {
        let b = bench();
        let dir = b.root.join("with-keys");
        project_with_keys(&dir);
        let bin = b.outside.join("bin");
        fs::create_dir_all(&bin).unwrap();
        let mut moved: Vec<String> = Vec::new();
        let dropped = drop_keys_with(&dir, &mut |path| {
            if path.ends_with("deploy.pem") {
                return Err("the Trash refused it".to_string());
            }
            moved.push(shown(path.strip_prefix(&dir).unwrap()));
            fs::rename(path, bin.join(format!("{}", moved.len()))).map_err(|_| "the stand-in for the Trash is broken".to_string())
        });
        assert_eq!(moved, [".env", ".npmrc", "config/.env.production", "keys/id_rsa"]);
        assert_eq!((dropped.trashed, dropped.cleaned), (4, 1));
        assert_eq!(dropped.failed, ["deploy.pem: the Trash refused it"]);
        assert_eq!(dropped.failed_count, 1);
        assert_eq!(fs::read_to_string(dir.join(".git/config")).unwrap(), CONFIG_CLEAN);
        let rest: Vec<String> = tree(&dir).into_keys().collect();
        assert_eq!(rest, [".env.example", ".git/HEAD", ".git/config", "deploy.pem", "src/app.js", "src/environment.ts"]);
        // A second time finds only what the first one could not move.
        let again = drop_keys_with(&dir, &mut |_| Ok(()));
        assert_eq!((again.trashed, again.cleaned, again.failed.len()), (1, 0, 0));
    }

    // ── Working folders and jobs ────────────────────────────────────────────

    #[test]
    fn an_old_working_folder_is_swept_and_everything_else_stays() {
        let b = bench();
        write(&b.root.join(".importing-0123456789abcdef0123456789abcdef/half/file.txt"), "half");
        write(&b.root.join("project/readme.md"), "a project");
        write(&b.root.join(".importing-notes.txt"), "a file with that beginning");
        write(&b.root.join("importing-old/readme.md"), "no dot");
        let running = Working::new(&b.root).unwrap();
        let running_name = running.path.file_name().unwrap().to_string_lossy().into_owned();

        sweep_stale(&b.root, Duration::from_secs(3600));
        assert_eq!(names(&b.root).len(), 5, "nothing is old enough yet");

        sweep_stale(&b.root, Duration::ZERO);
        let mut expected = vec![".importing-notes.txt".to_string(), running_name, "importing-old".to_string(), "project".to_string()];
        expected.sort();
        assert_eq!(names(&b.root), expected);

        drop(running);
        assert_eq!(names(&b.root), [".importing-notes.txt", "importing-old", "project"], "a working folder that is let go removes itself");
        let kept = Working::new(&b.root).unwrap().release();
        assert!(kept.is_dir(), "a released one stays");
    }

    #[test]
    fn a_stop_before_the_start_still_stops() {
        job_stop("test-job-early");
        assert!(job_start("test-job-early").load(Ordering::SeqCst));
        job_end("test-job-early");
        let fresh = job_start("test-job-early");
        assert!(!fresh.load(Ordering::SeqCst), "the next job of that name starts unstopped");
        job_stop("test-job-early");
        assert!(fresh.load(Ordering::SeqCst), "and a stop reaches the job that runs");
        job_end("test-job-early");
    }

    #[test]
    fn the_page_gets_the_field_names_it_reads() {
        let imported = Imported {
            name: "n".into(),
            path: "p".into(),
            files: 1,
            bytes: 2,
            left_out: vec![LeftOut { name: "node_modules".into(), count: 3 }],
            links: 4,
            missing: vec!["m".into()],
            missing_count: 5,
            keys: vec![KeyFile { path: ".env".into(), why: "w".into(), fix: "trash" }],
            keys_count: 6,
            notes: vec!["note".into()],
        };
        assert_eq!(
            serde_json::to_value(&imported).unwrap(),
            serde_json::json!({
                "name": "n", "path": "p", "files": 1, "bytes": 2,
                "leftOut": [{ "name": "node_modules", "count": 3 }],
                "links": 4, "missing": ["m"], "missingCount": 5,
                "keys": [{ "path": ".env", "why": "w", "fix": "trash" }], "keysCount": 6,
                "notes": ["note"],
            })
        );
        let candidate = Candidate { source: "s".into(), name: "n".into(), sizes: Sizes::default(), mark: None, problem: None };
        let reading = FolderReading { whole: candidate.clone(), parts: vec![candidate], more_parts: 7, suggest_parts: true };
        let picked = serde_json::to_value(PickedFolder { label: "l".into(), reading }).unwrap();
        assert_eq!(picked["label"], "l");
        assert_eq!(picked["reading"]["moreParts"], 7);
        assert_eq!(picked["reading"]["suggestParts"], true);
        assert_eq!(
            picked["reading"]["whole"],
            serde_json::json!({
                "source": "s", "name": "n", "mark": null, "problem": null,
                "sizes": { "files": 0, "bytes": 0, "leftOut": [], "links": 0, "capped": false },
            })
        );
        assert_eq!(
            serde_json::to_value(Dropped { trashed: 1, cleaned: 2, failed: vec!["f".into()], failed_count: 3 }).unwrap(),
            serde_json::json!({ "trashed": 1, "cleaned": 2, "failed": ["f"], "failedCount": 3 })
        );
        assert_eq!(
            serde_json::to_value(check_git_address("git@github.com:owner/project.git").unwrap()).unwrap(),
            serde_json::json!({ "url": "git@github.com:owner/project.git", "name": "project" })
        );
    }

    // ── The source itself ───────────────────────────────────────────────────

    /// The promises at the top of this file rest on a handful of calls. This
    /// keeps a later change from adding a second way to delete or overwrite.
    #[test]
    fn the_shipping_half_deletes_and_overwrites_in_one_place_each() {
        let source = include_str!("project_import.rs");
        let shipping = &source[..source.find("#[cfg(test)]").expect("the tests start somewhere")];
        let count = |needle: &str| shipping.matches(needle).count();
        assert_eq!(count("remove_dir_all("), 1, "only a working folder of this module is ever removed");
        assert_eq!(count("remove_file("), 2, "only the file a copy just made and could not finish");
        assert_eq!(count("fs::write("), 1, "only the cleaned .git/config of an imported project");
        assert_eq!(count("create_new(true)"), 1, "every file of a copy is new");
        assert_eq!(count("File::create("), 0, "which would write into a file that exists");
        assert_eq!(count("fs::copy("), 0, "which follows a link");
        assert_eq!(count("fs::rename("), 1, "the working folder gets its name, nothing else moves");
        assert_eq!(count("WalkDir::new("), count(".follow_links(false)"), "no walk follows a link");
        assert_eq!(count("Command::new("), 0);
        assert_eq!(count("GCM_INTERACTIVE"), 0, "the system's sign-in window stays allowed");
    }
}
