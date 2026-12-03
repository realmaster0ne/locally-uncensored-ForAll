//! Memory snapshots (fork addition): dated copies of the agent memory on disk.
//!
//! The app already keeps one rolling `store_backup.json` that is overwritten
//! every few seconds, so a memory the agent wrongly overwrote or deleted is
//! gone from it within moments. This keeps a history instead: one JSON file
//! per snapshot in `<data>/memory-snapshots/`, the newest `KEEP` kept, each
//! one restorable from Settings. Names are made here, never taken from the
//! caller for a write, and a read only accepts a name this module made.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// How many snapshots stay on disk; older ones are removed after a write.
pub const KEEP: usize = 30;
/// A memory store far past this is not one; refuse instead of filling the disk.
const MAX_BYTES: usize = 64 * 1024 * 1024;

pub fn snapshot_dir(data_dir: &Path) -> PathBuf {
    data_dir.join("memory-snapshots")
}

/// `memory-YYYYMMDD-HHMMSS-mmm.json`, and nothing else.
pub fn is_snapshot_name(name: &str) -> bool {
    let Some(stem) = name.strip_prefix("memory-").and_then(|s| s.strip_suffix(".json")) else { return false };
    let parts: Vec<&str> = stem.split('-').collect();
    parts.len() == 3
        && parts[0].len() == 8
        && parts[1].len() == 6
        && parts[2].len() == 3
        && parts.iter().all(|p| p.bytes().all(|b| b.is_ascii_digit()))
}

fn name_for(now: chrono::DateTime<chrono::Local>) -> String {
    format!("memory-{}.json", now.format("%Y%m%d-%H%M%S-%3f"))
}

/// Write one snapshot and prune to `KEEP`. Returns the name written.
pub fn write_in(dir: &Path, data: &str, now: chrono::DateTime<chrono::Local>) -> Result<String, String> {
    if data.len() > MAX_BYTES {
        return Err("memory snapshot too large".into());
    }
    serde_json::from_str::<Value>(data).map_err(|e| format!("not JSON: {e}"))?;
    std::fs::create_dir_all(dir).map_err(|e| crate::os_error::english(&e))?;
    let name = name_for(now);
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, data).map_err(|e| crate::os_error::english(&e))?;
    std::fs::rename(&tmp, dir.join(&name)).map_err(|e| crate::os_error::english(&e))?;
    let mut names = list_names(dir);
    names.sort();
    if names.len() > KEEP {
        for old in &names[..names.len() - KEEP] {
            let _ = std::fs::remove_file(dir.join(old));
        }
    }
    Ok(name)
}

fn list_names(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir)
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter_map(|e| e.file_name().into_string().ok())
                .filter(|n| is_snapshot_name(n))
                .collect()
        })
        .unwrap_or_default()
}

/// Newest first: `[{name, bytes}]`.
pub fn list_in(dir: &Path) -> Value {
    let mut names = list_names(dir);
    names.sort();
    names.reverse();
    Value::Array(
        names
            .into_iter()
            .map(|n| {
                let bytes = std::fs::metadata(dir.join(&n)).map(|m| m.len()).unwrap_or(0);
                json!({ "name": n, "bytes": bytes })
            })
            .collect(),
    )
}

pub fn read_in(dir: &Path, name: &str) -> Result<String, String> {
    if !is_snapshot_name(name) {
        return Err("not a memory snapshot".into());
    }
    std::fs::read_to_string(dir.join(name)).map_err(|e| crate::os_error::english(&e))
}

#[tauri::command]
pub async fn memory_snapshot_write(data: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || write_in(&snapshot_dir(&crate::os_paths::data_dir()), &data, chrono::Local::now()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn memory_snapshot_list() -> Result<Value, String> {
    tokio::task::spawn_blocking(|| list_in(&snapshot_dir(&crate::os_paths::data_dir())))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn memory_snapshot_read(name: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || read_in(&snapshot_dir(&crate::os_paths::data_dir()), &name))
        .await
        .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn tmp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("lu-memsnap-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn names_are_strict() {
        assert!(is_snapshot_name("memory-20261201-061500-123.json"));
        assert!(!is_snapshot_name("../store_backup.json"));
        assert!(!is_snapshot_name("memory-20261201-061500-123.json.tmp"));
        assert!(!is_snapshot_name("memory-2026-061500-123.json"));
        let d = tmp("read");
        assert!(read_in(&d, "../../etc/passwd").is_err());
    }

    #[test]
    fn writes_lists_newest_first_reads_and_keeps_only_the_newest() {
        let d = tmp("keep");
        assert!(write_in(&d, "not json", chrono::Local::now()).is_err());
        let mut written = Vec::new();
        for i in 0..(KEEP + 3) {
            let at = chrono::Local.with_ymd_and_hms(2026, 12, 1, 6, 0, 0).unwrap() + chrono::Duration::seconds(i as i64);
            written.push(write_in(&d, &format!("{{\"n\":{i}}}"), at).unwrap());
        }
        let list = list_in(&d);
        let names: Vec<&str> = list.as_array().unwrap().iter().map(|v| v["name"].as_str().unwrap()).collect();
        assert_eq!(names.len(), KEEP);
        assert_eq!(names[0], written.last().unwrap());
        assert!(!names.contains(&written[0].as_str()), "the oldest went");
        assert_eq!(read_in(&d, names[0]).unwrap(), format!("{{\"n\":{}}}", KEEP + 2));
        let _ = std::fs::remove_dir_all(&d);
    }
}
