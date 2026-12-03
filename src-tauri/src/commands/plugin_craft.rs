//! Craft Anything (github.com/storytold/craft-anything, MIT OR Apache-2.0) as
//! a plugin of the agents: its own MCP server over stdio. Fork addition.
//!
//! LU brings none of it along and fetches none of it. The person installs
//! Craft Anything; this module finds its command line program where its
//! installers put it, starts `craft-anything-cli mcp`, and carries the lines
//! between that process and the WebView.
//!
//! Every other MCP server is started by the WebView through the shell plugin,
//! whose scope names exactly two programs, npx and uvx
//! (capabilities/default.json, held by nur-zwei-starter.test.ts). A native
//! program that sits wherever its installer put it fits no fixed scope entry,
//! and a wider scope would let the WebView start programs by path. So the
//! Rust process starts this one, and what starts is decided here alone: the
//! program `find_program` found, with the arguments of one of three levels
//! (`mcp_args`). The WebView names the level and nothing else; it never
//! passes a path or an argument.
//!
//! The server reads the person's own Craft Anything settings, so Clean room
//! or Deep mode is the one set there.

use once_cell::sync::Lazy;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::VecDeque;
use std::io::{BufRead, BufReader, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

/// One stdout line of the server, as the WebView gets it.
pub const LINE_EVENT: &str = "plugin-craft-line";
/// The server ended without being asked to.
pub const EXIT_EVENT: &str = "plugin-craft-exit";

/// What the row says when the program is on none of the places looked at.
pub const NOT_FOUND: &str = "Craft Anything was not found on this computer. Install it from its releases page, then switch it on again.";
const NOT_RUNNING: &str = "Craft Anything is not running.";

/// One response may be this long, in bytes of its JSON-RPC line. Craft
/// Anything hands back the summary of a larger result and keeps the whole
/// record, which a model then pages through with core_evidence_browse. A
/// result carries its JSON twice (as text and as structuredContent), so
/// 80 KB is about 40,000 characters for the model, where LU cuts a tool
/// result anyway. Without it a screenshot comes back as megabytes of base64.
const RESPONSE_BUDGET_BYTES: &str = "81920";
/// Longest stdout line passed on. The tool list of every toolset together is
/// under half a megabyte; a line past this is no answer LU could use.
const MAX_LINE_BYTES: usize = 8 * 1024 * 1024;
/// Longest request line taken from the WebView.
const MAX_REQUEST_BYTES: usize = 4 * 1024 * 1024;
/// Requests waiting for the process to read them. The server reads its input
/// while it works, so this only fills when it hangs.
const SEND_QUEUE: usize = 64;
/// What is kept of the server's stderr for an error message.
const TAIL_LINES: usize = 12;
const TAIL_LINE_CHARS: usize = 400;
const MAX_STDERR_LINE: usize = 64 * 1024;
/// How often the process is asked whether it still runs.
const WATCH_EVERY: Duration = Duration::from_millis(200);
/// After the process ended, how long its last lines get to arrive.
const DRAIN: Duration = Duration::from_millis(500);
/// A stopped server gets this long to finish on its own (its input is
/// closed, which is how it is told to) before its process tree is ended.
const STOP_GRACE: Duration = Duration::from_secs(2);

/// Variables of LU's own environment that would change what the server
/// offers. The level chosen in LU decides that, not a variable somebody set
/// for another program.
const ENV_NOT_INHERITED: [&str; 4] = [
    "CRAFT_ANYTHING_MCP_ALL_TOOLS",
    "CRAFT_ANYTHING_MCP_RESTRICTED",
    "CRAFT_ANYTHING_MCP_ALLOW_WEB",
    "CRAFT_ANYTHING_MCP_ALLOW_CAPTURE",
];

/// The arguments of one access level, or None for a level LU does not know:
/// an unknown word starts nothing, it never falls back to a wider level.
///
/// Craft Anything asks before a tool runs code or changes a device, and a
/// server started on its own has no window to ask in: such a call answers
/// `consent_required`. `--allow-run` is its switch for "the person said yes
/// already". The levels:
///
/// - `none`: no such tool runs.
/// - `websites`: its restricted mode with websites and captures allowed.
///   Pages open in a fresh browser without the person's sign-ins, and every
///   other tool that acts on the computer is off inside Craft Anything
///   itself, whatever a model asks for.
/// - `everything`: every tool runs when it is called.
///
/// In all three the call still passes LU's own approval for MCP tools first.
pub fn mcp_args(access: &str) -> Option<&'static [&'static str]> {
    match access {
        "none" => Some(&["mcp"]),
        "websites" => Some(&["mcp", "--restricted", "--allow-web", "--allow-capture", "--allow-run"]),
        "everything" => Some(&["mcp", "--allow-run"]),
        _ => None,
    }
}

/// The folder the server works in: a relative path a model passes lands here
/// and not beside LU's own files.
pub fn work_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("plugins").join("craft-anything").join("work")
}

// ── Where the program is ────────────────────────────────────────────────────

/// The systems Craft Anything publishes for, so the lists below can be
/// checked on any of them.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Os {
    Windows,
    Mac,
    Linux,
}

impl Os {
    pub fn current() -> Os {
        if cfg!(windows) {
            Os::Windows
        } else if cfg!(target_os = "macos") {
            Os::Mac
        } else {
            Os::Linux
        }
    }
}

/// The program's file name.
pub fn cli_name(os: Os) -> &'static str {
    if os == Os::Windows {
        "craft-anything-cli.exe"
    } else {
        "craft-anything-cli"
    }
}

/// The folders Craft Anything's installers, and a build of one's own, put
/// the program in, likeliest first. `var` reads an environment variable.
pub fn candidate_dirs(os: Os, home: &Path, var: &dyn Fn(&str) -> Option<PathBuf>) -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = Vec::new();
    match os {
        Os::Windows => {
            // A per-user install, then the installer's default for everyone.
            if let Some(local) = var("LOCALAPPDATA") {
                dirs.push(local.join("Programs").join("CraftAnything"));
                dirs.push(local.join("Programs").join("Craft Anything"));
            }
            for name in ["ProgramFiles", "ProgramW6432", "ProgramFiles(x86)"] {
                if let Some(programs) = var(name) {
                    dirs.push(programs.join("Craft Anything"));
                    dirs.push(programs.join("CraftAnything"));
                }
            }
        }
        Os::Mac => {
            dirs.push(PathBuf::from("/Applications/Craft Anything.app/Contents/MacOS"));
            dirs.push(home.join("Applications").join("Craft Anything.app").join("Contents").join("MacOS"));
            dirs.push(PathBuf::from("/opt/homebrew/bin"));
            dirs.push(PathBuf::from("/usr/local/bin"));
        }
        Os::Linux => {
            dirs.push(PathBuf::from("/usr/bin"));
            dirs.push(PathBuf::from("/usr/local/bin"));
        }
    }
    dirs.push(home.join(".local").join("bin"));
    dirs.push(home.join(".cargo").join("bin"));
    let mut seen: Vec<PathBuf> = Vec::new();
    for dir in dirs {
        if !seen.contains(&dir) {
            seen.push(dir);
        }
    }
    seen
}

/// The program and how it was found: in one of `dirs` first (an installed
/// Craft Anything wins), then on the PATH, then where Windows has it on
/// record. The last two are only asked when the step before found nothing.
pub fn find_program_in(
    name: &str,
    dirs: &[PathBuf],
    on_path: impl FnOnce() -> Option<PathBuf>,
    on_record: impl FnOnce() -> Option<PathBuf>,
) -> Option<(PathBuf, &'static str)> {
    if let Some(found) = dirs.iter().map(|d| d.join(name)).find(|p| p.is_file()) {
        return Some((found, "folder"));
    }
    if let Some(found) = on_path() {
        return Some((found, "path"));
    }
    on_record().filter(|p| p.is_file()).map(|p| (p, "record"))
}

/// The value of one `reg query <key> /ve` answer: the text after `REG_SZ`.
/// The name of the default value is in the system's language, the type is not.
#[cfg(any(windows, test))]
pub fn app_path_from_reg(answer: &str) -> Option<PathBuf> {
    answer
        .lines()
        .find_map(|line| line.split_once("REG_SZ"))
        .map(|(_, value)| value.trim().trim_matches('"').to_string())
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// Where the Windows installer recorded the program (its App Paths entry),
/// for an install into a folder the person picked.
#[cfg(windows)]
fn recorded_program() -> Option<PathBuf> {
    for root in ["HKLM", "HKCU"] {
        let key = format!(r"{root}\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\craft-anything-cli.exe");
        let mut cmd = crate::process_util::foreign_system_command("reg");
        cmd.args(["query", &key, "/ve"]);
        let Ok(out) = cmd.output() else { continue };
        if !out.status.success() {
            continue;
        }
        if let Some(path) = app_path_from_reg(&String::from_utf8_lossy(&out.stdout)) {
            return Some(path);
        }
    }
    None
}

#[cfg(not(windows))]
fn recorded_program() -> Option<PathBuf> {
    None
}

/// The PATH the server gets, and the one it is looked for on: the person's
/// own on a Mac, where an app started from the Finder has only launchd's.
/// None elsewhere, which leaves the app's PATH as it is.
fn child_path() -> Option<std::ffi::OsString> {
    #[cfg(target_os = "macos")]
    {
        Some(crate::finder_path::child_path().to_os_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        None
    }
}

fn program_on_path(name: &str) -> Option<PathBuf> {
    match child_path() {
        Some(path) => {
            let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."));
            which::which_in(name, Some(path), cwd).ok()
        }
        None => which::which(name).ok(),
    }
}

/// The installed program, or None. Nothing is started to find it, apart from
/// Windows's own `reg` when the folders and the PATH came up empty.
pub fn find_program() -> Option<(PathBuf, &'static str)> {
    let os = Os::current();
    let name = cli_name(os);
    let dirs = candidate_dirs(os, &crate::os_paths::home(), &|v| std::env::var_os(v).map(PathBuf::from));
    find_program_in(name, &dirs, || program_on_path(name), recorded_program)
}

/// The command that starts the server. Program and arguments come from this
/// module; the folder is the plugin's own.
fn server_command(program: &Path, args: &[&str], work: &Path, path: Option<std::ffi::OsString>) -> Command {
    // A foreign program: in a Linux AppImage it must not inherit the
    // bundle's libraries (process_util::foreign_system_command).
    let mut cmd = crate::process_util::foreign_system_command(program);
    cmd.args(args).current_dir(work);
    for name in ENV_NOT_INHERITED {
        cmd.env_remove(name);
    }
    cmd.env("CRAFT_ANYTHING_MCP_MAX_RESPONSE_BYTES", RESPONSE_BUDGET_BYTES);
    if let Some(path) = path {
        cmd.env("PATH", path);
    }
    cmd
}

// ── Lines in and out ────────────────────────────────────────────────────────

/// What `read_line_capped` found.
#[derive(Debug, PartialEq, Eq)]
pub enum Line {
    /// One line without its line end.
    Text(String),
    /// A line longer than the limit, read to its end and dropped; its length.
    TooLong(usize),
    /// The stream is over.
    End,
}

/// The next line of `reader`, holding at most `max` bytes of it in memory. A
/// third-party process writes these lines, and `read_line` would take one of
/// any length whole.
pub fn read_line_capped<R: BufRead>(reader: &mut R, max: usize, buf: &mut Vec<u8>) -> std::io::Result<Line> {
    buf.clear();
    let mut dropped = 0usize;
    loop {
        let (used, found) = {
            let available = match reader.fill_buf() {
                Ok(bytes) => bytes,
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            };
            if available.is_empty() {
                return Ok(if dropped > 0 {
                    Line::TooLong(dropped)
                } else if buf.is_empty() {
                    Line::End
                } else {
                    Line::Text(String::from_utf8_lossy(buf).into_owned())
                });
            }
            let (len, found) = match available.iter().position(|b| *b == b'\n') {
                Some(at) => (at, true),
                None => (available.len(), false),
            };
            if dropped == 0 && buf.len() + len <= max {
                buf.extend_from_slice(&available[..len]);
            } else {
                dropped += buf.len() + len;
                buf.clear();
            }
            (len + usize::from(found), found)
        };
        reader.consume(used);
        if found {
            return Ok(if dropped > 0 { Line::TooLong(dropped) } else { Line::Text(String::from_utf8_lossy(buf).into_owned()) });
        }
    }
}

type Tail = Arc<Mutex<VecDeque<String>>>;

fn push_tail(tail: &Tail, line: &str) {
    let mut lines = tail.lock().unwrap_or_else(PoisonError::into_inner);
    if lines.len() >= TAIL_LINES {
        lines.pop_front();
    }
    lines.push_back(line.chars().take(TAIL_LINE_CHARS).collect());
}

fn tail_text(tail: &Tail) -> String {
    let lines = tail.lock().unwrap_or_else(PoisonError::into_inner);
    lines.iter().cloned().collect::<Vec<_>>().join("\n")
}

// ── The one running server ──────────────────────────────────────────────────

/// Who hears what the process says. The app emits events to the WebView; a
/// test collects them.
pub trait Sink: Send + Sync + 'static {
    /// One line of the server's stdout, of run `run`.
    fn line(&self, run: u64, line: String);
    /// Run `run` ended on its own, with its exit code and the end of its stderr.
    fn exit(&self, run: u64, code: Option<i32>, stderr: String);
}

struct Run {
    id: u64,
    child: Child,
    /// Lines for the process's stdin. Dropping it closes that stdin.
    tx: SyncSender<String>,
    tail: Tail,
}

/// The process of the plugin: one at a time. Each start gets a new run
/// number, and everything a run says carries it, so the WebView can tell the
/// lines of a server it replaced from those of the one it talks to.
pub struct Bridge {
    slot: Mutex<Option<Run>>,
    next: AtomicU64,
    stop_grace: Duration,
}

impl Bridge {
    pub fn new(stop_grace: Duration) -> Arc<Self> {
        Arc::new(Bridge { slot: Mutex::new(None), next: AtomicU64::new(1), stop_grace })
    }

    fn slot(&self) -> MutexGuard<'_, Option<Run>> {
        self.slot.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Start `cmd` as the plugin's process and return its run number. A
    /// process from an earlier start is ended.
    pub fn start(self: &Arc<Self>, mut cmd: Command, sink: Arc<dyn Sink>) -> Result<u64, String> {
        cmd.stdin(Stdio::piped());
        let mut child = crate::process_util::spawn_piped(cmd).map_err(|e| crate::os_error::english(&e))?;
        let (Some(mut stdin), Some(stdout), Some(stderr)) = (child.stdin.take(), child.stdout.take(), child.stderr.take()) else {
            let _ = crate::process_util::kill_tree(&mut child);
            return Err("The process came up without its pipes.".to_string());
        };
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let (tx, rx) = mpsc::sync_channel::<String>(SEND_QUEUE);
        let tail: Tail = Arc::new(Mutex::new(VecDeque::new()));
        let (out_done_tx, out_done) = mpsc::channel::<()>();
        let (err_done_tx, err_done) = mpsc::channel::<()>();

        // stdin: one writer, so a request never blocks the caller and lines
        // go out in the order they came. When the last sender is dropped the
        // loop ends and stdin closes with it.
        std::thread::spawn(move || {
            for line in rx {
                let sent = stdin.write_all(line.as_bytes()).and_then(|()| stdin.write_all(b"\n")).and_then(|()| stdin.flush());
                if sent.is_err() {
                    break;
                }
            }
        });

        // stdout: the protocol, one JSON-RPC message per line.
        let out_sink = sink.clone();
        let out_tail = tail.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut buf = Vec::new();
            loop {
                match read_line_capped(&mut reader, MAX_LINE_BYTES, &mut buf) {
                    Ok(Line::Text(line)) => {
                        let line = line.trim();
                        if !line.is_empty() {
                            out_sink.line(id, line.to_string());
                        }
                    }
                    Ok(Line::TooLong(len)) => {
                        push_tail(&out_tail, &format!("LU dropped one answer of {len} bytes; the longest it takes is {MAX_LINE_BYTES}."));
                    }
                    Ok(Line::End) | Err(_) => break,
                }
            }
            let _ = out_done_tx.send(());
        });

        // stderr: the server's log. Its end is kept for an error message.
        let err_tail = tail.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stderr);
            let mut buf = Vec::new();
            loop {
                match read_line_capped(&mut reader, MAX_STDERR_LINE, &mut buf) {
                    Ok(Line::Text(line)) => {
                        let line = line.trim();
                        if !line.is_empty() {
                            push_tail(&err_tail, line);
                        }
                    }
                    Ok(Line::TooLong(_)) => {}
                    Ok(Line::End) | Err(_) => break,
                }
            }
            let _ = err_done_tx.send(());
        });

        let before = self.slot().replace(Run { id, child, tx, tail: tail.clone() });
        if let Some(old) = before {
            end_run(old, self.stop_grace);
        }

        let bridge = self.clone();
        std::thread::spawn(move || bridge.watch(id, sink, tail, out_done, err_done));
        Ok(id)
    }

    /// Wait for run `id` to end on its own and say so. Silent when the run
    /// was stopped or replaced: whoever did that knows.
    ///
    /// Asked on a timer and not read off the end of stdout: a program the
    /// server started can hold that pipe open long after the server is gone.
    fn watch(&self, id: u64, sink: Arc<dyn Sink>, tail: Tail, out_done: Receiver<()>, err_done: Receiver<()>) {
        let code = loop {
            std::thread::sleep(WATCH_EVERY);
            let mut slot = self.slot();
            let ended = match slot.as_mut() {
                Some(run) if run.id == id => match run.child.try_wait() {
                    Ok(None) => None,
                    Ok(Some(status)) => Some(status.code()),
                    Err(_) => Some(None),
                },
                _ => return,
            };
            if let Some(code) = ended {
                *slot = None;
                break code;
            }
        };
        // The lines it wrote last come first, the news that it ended after.
        let _ = out_done.recv_timeout(DRAIN);
        let _ = err_done.recv_timeout(DRAIN);
        sink.exit(id, code, tail_text(&tail));
    }

    /// Hand one request line to run `id`.
    pub fn send(&self, id: u64, line: String) -> Result<(), String> {
        if line.len() > MAX_REQUEST_BYTES {
            return Err(format!("The request is {} bytes; the longest LU passes on is {MAX_REQUEST_BYTES}.", line.len()));
        }
        // One message is one line: a line end inside would be a second message.
        if line.contains('\n') || line.contains('\r') {
            return Err("A request must be one line.".to_string());
        }
        let tx = match self.slot().as_ref() {
            Some(run) if run.id == id => run.tx.clone(),
            _ => return Err(NOT_RUNNING.to_string()),
        };
        tx.try_send(line).map_err(|e| match e {
            TrySendError::Full(_) => "Craft Anything is not reading its requests right now. Switch it off and on.".to_string(),
            TrySendError::Disconnected(_) => NOT_RUNNING.to_string(),
        })
    }

    /// End the running server, if any. With `only`, just when it is that run:
    /// a caller a newer start overtook ends its own server and no other.
    /// Says nothing to the sink.
    pub fn stop(&self, only: Option<u64>) {
        let run = {
            let mut slot = self.slot();
            match (slot.as_ref(), only) {
                (Some(run), Some(id)) if run.id != id => None,
                _ => slot.take(),
            }
        };
        if let Some(run) = run {
            end_run(run, self.stop_grace);
        }
    }

    /// The app is closing: no time for manners, the process tree goes now.
    pub fn shutdown(&self) {
        let run = self.slot().take();
        if let Some(Run { mut child, tx, .. }) = run {
            drop(tx);
            let _ = crate::process_util::kill_tree(&mut child);
        }
    }

    /// The end of the running server's stderr, or None when none runs.
    pub fn live_output(&self) -> Option<String> {
        self.slot().as_ref().map(|run| tail_text(&run.tail))
    }

    #[cfg(test)]
    fn live_pid(&self) -> Option<u32> {
        self.slot().as_ref().map(|run| run.child.id())
    }
}

/// End a run the way an MCP server is meant to end: close its input, which
/// lets it finish what it is working on, and take its whole process tree down
/// if it is still there after `grace`. Off the caller's thread.
fn end_run(run: Run, grace: Duration) {
    let Run { mut child, tx, .. } = run;
    drop(tx);
    std::thread::spawn(move || {
        let until = Instant::now() + grace;
        loop {
            match child.try_wait() {
                Ok(Some(_)) => return,
                Ok(None) if Instant::now() < until => std::thread::sleep(Duration::from_millis(50)),
                _ => break,
            }
        }
        // Not reaped by the loop above, as kill_tree needs it; it reaps.
        let _ = crate::process_util::kill_tree(&mut child);
    });
}

static BRIDGE: Lazy<Arc<Bridge>> = Lazy::new(|| Bridge::new(STOP_GRACE));

/// Called where the app ends (lib.rs, RunEvent::Exit).
pub fn shutdown() {
    BRIDGE.shutdown();
}

// ── Commands ────────────────────────────────────────────────────────────────

#[derive(Clone, Serialize)]
struct LinePayload {
    run: u64,
    line: String,
}

#[derive(Clone, Serialize)]
struct ExitPayload {
    run: u64,
    code: Option<i32>,
    stderr: String,
}

struct Events(tauri::AppHandle);

impl Sink for Events {
    fn line(&self, run: u64, line: String) {
        use tauri::Emitter;
        let _ = self.0.emit(LINE_EVENT, LinePayload { run, line });
    }

    fn exit(&self, run: u64, code: Option<i32>, stderr: String) {
        use tauri::Emitter;
        let _ = self.0.emit(EXIT_EVENT, ExitPayload { run, code, stderr });
    }
}

/// What the row and the MCP Servers tab show before anything is started.
pub fn status_value(found: Option<(PathBuf, &'static str)>, live_output: Option<String>) -> Value {
    json!({
        "found": found.is_some(),
        "program": found.as_ref().map(|(path, _)| path.to_string_lossy().into_owned()),
        "foundBy": found.as_ref().map(|(_, how)| *how),
        "running": live_output.is_some(),
        "lastOutput": live_output,
    })
}

#[tauri::command]
pub async fn plugin_craft_status() -> Result<Value, String> {
    tokio::task::spawn_blocking(|| status_value(find_program(), BRIDGE.live_output()))
        .await
        .map_err(|e| e.to_string())
}

/// Start the server at one access level. Answers with the run number every
/// later line and request carries.
#[tauri::command]
pub async fn plugin_craft_start(app: tauri::AppHandle, access: String) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || {
        let args = mcp_args(&access).ok_or_else(|| format!("LU knows no access level {access:?} for Craft Anything."))?;
        let (program, _) = find_program().ok_or_else(|| NOT_FOUND.to_string())?;
        let work = work_dir(&crate::os_paths::data_dir());
        std::fs::create_dir_all(&work)
            .map_err(|e| format!("Could not create the plugin folder: {}", crate::os_error::english(&e)))?;
        let cmd = server_command(&program, args, &work, child_path());
        let run = BRIDGE
            .start(cmd, Arc::new(Events(app)))
            .map_err(|e| format!("Could not start {}: {e}", program.display()))?;
        Ok(json!({ "run": run, "program": program.to_string_lossy(), "access": access }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn plugin_craft_send(run: u64, line: String) -> Result<(), String> {
    BRIDGE.send(run, line)
}

/// Stop the server, or with `run` only that run. Emits no exit event: the
/// WebView that asked knows.
#[tauri::command]
pub async fn plugin_craft_stop(run: Option<u64>) -> Result<(), String> {
    BRIDGE.stop(run);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn each_level_starts_the_server_with_its_own_arguments_and_an_unknown_one_starts_nothing() {
        assert_eq!(mcp_args("none"), Some(&["mcp"][..]));
        let websites = mcp_args("websites").unwrap();
        // Restricted mode is what keeps "websites" from being "everything":
        // with --allow-run alone every tool that runs code would be allowed.
        assert!(websites.contains(&"--restricted") && websites.contains(&"--allow-run"));
        assert!(websites.contains(&"--allow-web") && websites.contains(&"--allow-capture"));
        let everything = mcp_args("everything").unwrap();
        assert!(everything.contains(&"--allow-run") && !everything.contains(&"--restricted"));
        for level in [websites, everything] {
            assert_eq!(level[0], "mcp");
            // Every tool listed at once is 320 schemas; the server hands them out by toolset.
            assert!(!level.contains(&"--all-tools"));
        }
        for unknown in ["", "all", "Everything", "none --allow-run", "websites\n--allow-run"] {
            assert_eq!(mcp_args(unknown), None, "{unknown:?}");
        }
    }

    #[test]
    fn the_program_is_looked_for_where_each_systems_installer_puts_it() {
        let home = Path::new("/h");
        let var = |name: &str| match name {
            "LOCALAPPDATA" => Some(PathBuf::from("L")),
            "ProgramFiles" => Some(PathBuf::from("P")),
            _ => None,
        };
        let windows = candidate_dirs(Os::Windows, home, &var);
        assert_eq!(windows[0], PathBuf::from("L").join("Programs").join("CraftAnything"));
        assert!(windows.contains(&PathBuf::from("P").join("Craft Anything")));
        let mac = candidate_dirs(Os::Mac, home, &var);
        assert_eq!(mac[0], PathBuf::from("/Applications/Craft Anything.app/Contents/MacOS"));
        let linux = candidate_dirs(Os::Linux, home, &var);
        assert_eq!(linux[0], PathBuf::from("/usr/bin"));
        for dirs in [&windows, &mac, &linux] {
            assert!(dirs.contains(&home.join(".cargo").join("bin")), "a build of one's own");
            let mut unique = dirs.to_vec();
            unique.dedup();
            assert_eq!(&unique, dirs);
        }
        assert_eq!(cli_name(Os::Windows), "craft-anything-cli.exe");
        assert_eq!(cli_name(Os::Linux), "craft-anything-cli");
    }

    #[test]
    fn an_installed_program_wins_over_the_path_and_the_record_is_asked_last() {
        let dir = std::env::temp_dir().join(format!("lu-craft-find-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let name = "craft-anything-cli";
        let installed = dir.join(name);
        let elsewhere = dir.join("elsewhere");
        std::fs::write(&elsewhere, b"").unwrap();
        let dirs = [dir.join("missing"), dir.clone()];

        let none = find_program_in(name, &dirs, || None, || None);
        assert_eq!(none, None);
        let by_path = find_program_in(name, &dirs, || Some(elsewhere.clone()), || panic!("the record is not asked once the PATH answered"));
        assert_eq!(by_path, Some((elsewhere.clone(), "path")));
        let by_record = find_program_in(name, &dirs, || None, || Some(elsewhere.clone()));
        assert_eq!(by_record, Some((elsewhere.clone(), "record")));
        // A record that points at a file that is gone is no program.
        assert_eq!(find_program_in(name, &dirs, || None, || Some(dir.join("gone.exe"))), None);

        std::fs::write(&installed, b"").unwrap();
        let by_folder = find_program_in(name, &dirs, || panic!("the PATH is not asked once a folder held it"), || None);
        assert_eq!(by_folder, Some((installed, "folder")));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_recorded_path_is_read_whatever_language_names_the_default_value() {
        let english = "\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\craft-anything-cli.exe\r\n    (Default)    REG_SZ    C:\\Program Files\\Craft Anything\\craft-anything-cli.exe\r\n\r\n";
        assert_eq!(app_path_from_reg(english), Some(PathBuf::from("C:\\Program Files\\Craft Anything\\craft-anything-cli.exe")));
        let german = "    (Standard)    REG_SZ    \"D:\\Tools\\craft-anything-cli.exe\"\r\n";
        assert_eq!(app_path_from_reg(german), Some(PathBuf::from("D:\\Tools\\craft-anything-cli.exe")));
        assert_eq!(app_path_from_reg("ERROR: The system was unable to find the specified registry key or value.\r\n"), None);
        assert_eq!(app_path_from_reg("    (Default)    REG_SZ    \r\n"), None);
    }

    #[test]
    fn a_line_past_the_limit_is_dropped_whole_and_the_next_one_is_read() {
        let long = "x".repeat(50);
        let text = format!("one\r\n{long}\ntwo\n\nlast");
        // A reader that hands out four bytes at a time, so a line spans many fills.
        let mut reader = BufReader::with_capacity(4, Cursor::new(text.into_bytes()));
        let mut buf = Vec::new();
        let mut next = || read_line_capped(&mut reader, 10, &mut buf).unwrap();
        assert_eq!(next(), Line::Text("one\r".into()));
        assert_eq!(next(), Line::TooLong(50));
        assert_eq!(next(), Line::Text("two".into()));
        assert_eq!(next(), Line::Text(String::new()));
        assert_eq!(next(), Line::Text("last".into()), "a last line without a line end still counts");
        assert_eq!(next(), Line::End);
        assert!(buf.capacity() < 50, "the dropped line was never held whole");
    }

    #[test]
    fn the_end_of_stderr_is_what_is_kept() {
        let tail: Tail = Arc::new(Mutex::new(VecDeque::new()));
        for i in 0..(TAIL_LINES + 5) {
            push_tail(&tail, &format!("line {i}"));
        }
        push_tail(&tail, &"y".repeat(TAIL_LINE_CHARS + 100));
        let text = tail_text(&tail);
        assert_eq!(text.lines().count(), TAIL_LINES);
        assert!(!text.contains("line 0\n") && text.contains(&format!("line {}", TAIL_LINES + 4)));
        assert_eq!(text.lines().last().unwrap().len(), TAIL_LINE_CHARS);
    }

    #[test]
    fn the_status_names_the_program_only_when_one_was_found() {
        let none = status_value(None, None);
        assert_eq!(none["found"], false);
        assert!(none["program"].is_null() && none["running"] == false);
        let found = status_value(Some((PathBuf::from("/usr/bin/craft-anything-cli"), "folder")), Some("warming up".into()));
        assert_eq!(found["program"], "/usr/bin/craft-anything-cli");
        assert_eq!(found["foundBy"], "folder");
        assert_eq!(found["running"], true);
        assert_eq!(found["lastOutput"], "warming up");
    }
}

/// The bridge against real processes. Unix only: the stand-ins are `cat` and
/// `sh`, and nothing in the bridge itself differs between the systems apart
/// from how a process tree is ended (process_util::kill_tree, tested there).
#[cfg(all(test, unix))]
mod process_tests {
    use super::*;

    #[derive(Debug, PartialEq)]
    enum Said {
        Line(u64, String),
        Exit(u64, Option<i32>, String),
    }

    struct Collect(Mutex<mpsc::Sender<Said>>);

    impl Sink for Collect {
        fn line(&self, run: u64, line: String) {
            let _ = self.0.lock().unwrap().send(Said::Line(run, line));
        }
        fn exit(&self, run: u64, code: Option<i32>, stderr: String) {
            let _ = self.0.lock().unwrap().send(Said::Exit(run, code, stderr));
        }
    }

    fn collector() -> (Arc<dyn Sink>, Receiver<Said>) {
        let (tx, rx) = mpsc::channel();
        (Arc::new(Collect(Mutex::new(tx))), rx)
    }

    fn shell(script: &str) -> Command {
        let mut cmd = crate::process_util::foreign_system_command("sh");
        cmd.args(["-c", script]);
        cmd
    }

    const WAIT: Duration = Duration::from_secs(10);

    fn gone(pid: u32) -> bool {
        use sysinfo::{Pid, ProcessesToUpdate, System};
        let until = Instant::now() + WAIT;
        loop {
            let mut sys = System::new();
            sys.refresh_processes(ProcessesToUpdate::All, true);
            // A process that ended and is not reaped yet is still listed, as a zombie.
            let alive = sys.process(Pid::from_u32(pid)).is_some_and(|p| p.status() != sysinfo::ProcessStatus::Zombie);
            if !alive {
                return true;
            }
            if Instant::now() > until {
                return false;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    #[test]
    fn a_request_reaches_the_process_and_its_answer_comes_back_under_the_run_number() {
        let bridge = Bridge::new(Duration::from_millis(300));
        let (sink, said) = collector();
        let run = bridge.start(crate::process_util::foreign_system_command("cat"), sink).unwrap();
        bridge.send(run, r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#.into()).unwrap();
        bridge.send(run, "second".into()).unwrap();
        assert_eq!(said.recv_timeout(WAIT).unwrap(), Said::Line(run, r#"{"jsonrpc":"2.0","id":1,"method":"ping"}"#.into()));
        assert_eq!(said.recv_timeout(WAIT).unwrap(), Said::Line(run, "second".into()));

        // What is not one line, or not for this run, never reaches the process.
        assert!(bridge.send(run, "two\nlines".into()).is_err());
        assert!(bridge.send(run, "a\rb".into()).is_err());
        assert!(bridge.send(run + 1, "for nobody".into()).is_err());
        assert!(bridge.send(run, "x".repeat(MAX_REQUEST_BYTES + 1)).is_err());

        let pid = bridge.live_pid().unwrap();
        bridge.stop(Some(run));
        assert!(gone(pid), "closing its input ends a server that reads it");
        assert!(bridge.send(run, "late".into()).is_err());
        // A stop the WebView asked for is not reported back to it.
        assert!(said.recv_timeout(Duration::from_millis(600)).is_err());
    }

    #[test]
    fn a_server_that_ends_on_its_own_is_reported_after_its_last_line_with_code_and_stderr() {
        let bridge = Bridge::new(Duration::from_millis(300));
        let (sink, said) = collector();
        let run = bridge.start(shell("read line; echo \"got $line\"; echo 'the reason' >&2; exit 3"), sink).unwrap();
        bridge.send(run, "hello".into()).unwrap();
        assert_eq!(said.recv_timeout(WAIT).unwrap(), Said::Line(run, "got hello".into()));
        assert_eq!(said.recv_timeout(WAIT).unwrap(), Said::Exit(run, Some(3), "the reason".into()));
        assert_eq!(bridge.live_output(), None);
        assert!(bridge.send(run, "anyone?".into()).is_err());
    }

    #[test]
    fn a_stopped_server_that_does_not_end_on_its_own_is_ended() {
        let bridge = Bridge::new(Duration::from_millis(200));
        let (sink, said) = collector();
        // Reads nothing and so never notices that its input closed.
        let run = bridge.start(shell("echo up; exec sleep 600"), sink).unwrap();
        assert_eq!(said.recv_timeout(WAIT).unwrap(), Said::Line(run, "up".into()));
        let pid = bridge.live_pid().unwrap();
        bridge.stop(None);
        assert!(gone(pid));
        assert!(said.recv_timeout(Duration::from_millis(600)).is_err());
    }

    #[test]
    fn a_new_start_replaces_the_running_server_without_a_word_from_the_old_one() {
        let bridge = Bridge::new(Duration::from_millis(200));
        let (sink, said) = collector();
        let first = bridge.start(crate::process_util::foreign_system_command("cat"), sink.clone()).unwrap();
        let first_pid = bridge.live_pid().unwrap();
        let second = bridge.start(crate::process_util::foreign_system_command("cat"), sink).unwrap();
        assert_ne!(first, second);
        assert!(gone(first_pid));
        assert!(bridge.send(first, "to the old one".into()).is_err());
        // Whoever held the first run and stops it late ends nothing of the second.
        bridge.stop(Some(first));
        bridge.send(second, "to the new one".into()).unwrap();
        assert_eq!(said.recv_timeout(WAIT).unwrap(), Said::Line(second, "to the new one".into()));
        let pid = bridge.live_pid().unwrap();
        bridge.shutdown();
        assert!(gone(pid));
        assert!(said.recv_timeout(Duration::from_millis(600)).is_err(), "neither the replaced run nor the shut down one is reported");
    }

    #[test]
    fn a_program_that_is_not_there_is_an_error_and_leaves_nothing_running() {
        let bridge = Bridge::new(Duration::from_millis(200));
        let (sink, _said) = collector();
        let missing = crate::process_util::foreign_system_command("/nonexistent/craft-anything-cli");
        assert!(bridge.start(missing, sink).is_err());
        assert_eq!(bridge.live_output(), None);
    }

    /// Against the real program, where LU_TEST_CRAFT_CLI names one: the
    /// command LU builds, the handshake, the tool list, a call, a clean stop.
    #[test]
    fn the_real_server_answers_the_handshake_and_lists_its_tools() {
        let Some(program) = std::env::var_os("LU_TEST_CRAFT_CLI").map(PathBuf::from) else {
            eprintln!("LU_TEST_CRAFT_CLI is not set: the real server was not started");
            return;
        };
        let work = std::env::temp_dir().join(format!("lu-craft-real-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        let bridge = Bridge::new(Duration::from_secs(2));
        let (sink, said) = collector();
        let mut cmd = server_command(&program, mcp_args("none").unwrap(), &work, None);
        // Its own settings folder, so the test reads and writes nobody's settings.
        cmd.env("CRAFT_ANYTHING_CONFIG_DIR", work.join("config"));
        let run = bridge.start(cmd, sink).unwrap();
        let answer = |id: u64| loop {
            match said.recv_timeout(Duration::from_secs(60)).expect("an answer") {
                Said::Line(r, line) if r == run => {
                    let v: Value = serde_json::from_str(&line).expect("JSON");
                    if v["id"] == id {
                        break v;
                    }
                }
                other => panic!("unexpected: {other:?}"),
            }
        };
        bridge
            .send(run, json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": {"name": "lu-test", "version": "0"}}}).to_string())
            .unwrap();
        let init = answer(1);
        assert_eq!(init["result"]["serverInfo"]["name"], "craft-anything");
        bridge.send(run, json!({"jsonrpc": "2.0", "method": "notifications/initialized"}).to_string()).unwrap();
        bridge.send(run, json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}).to_string()).unwrap();
        let tools = answer(2);
        let names: Vec<&str> = tools["result"]["tools"].as_array().unwrap().iter().filter_map(|t| t["name"].as_str()).collect();
        assert!(names.contains(&"list_toolsets") && names.contains(&"enable_toolset"), "{names:?}");
        assert!(names.len() < 80, "the toolsets are handed out one by one, not all {} at once", names.len());
        bridge.send(run, json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "core_session_show", "arguments": {}}}).to_string()).unwrap();
        let session = answer(3);
        assert_eq!(session["result"]["isError"], false, "{session}");
        let pid = bridge.live_pid().unwrap();
        bridge.stop(Some(run));
        assert!(gone(pid), "the server ends when its input closes");
        let _ = std::fs::remove_dir_all(&work);
    }
}
