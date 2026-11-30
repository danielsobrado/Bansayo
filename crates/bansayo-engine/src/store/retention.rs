//! Opt-in expiration of closed training artifacts, serialized with analytics writes.
use crate::config::Retention;
use bansayo_contracts::SessionId;
use rusqlite::{Connection, params};
use std::path::Path;
use std::time::{Duration, SystemTime};

struct Artifact {
    file: &'static str,
    marker: &'static str,
    column: &'static str,
    days: u32,
}

pub(super) fn expire(
    conn: &mut Connection,
    data_dir: &Path,
    policy: &Retention,
    protected: Option<&SessionId>,
) -> Result<(), String> {
    if !policy.enabled {
        return Ok(());
    }
    let root = data_dir.join("sessions");
    if !root.is_dir() {
        return Ok(());
    }
    // Never follow a redirected sessions directory.
    if std::fs::symlink_metadata(&root)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("Retention refuses a symlinked sessions directory.".into());
    }
    for artifact in [
        Artifact {
            file: "recording.mcap",
            marker: "inputs.expired",
            column: "has_inputs",
            days: policy.inputs_days,
        },
        Artifact {
            file: "motion.mcap",
            marker: "motion.expired",
            column: "has_motion",
            days: policy.motion_days,
        },
    ] {
        // Zero disables expiration for that artifact. Only finalized training rows
        // with a trustworthy end date are candidates; manual recordings are untouched.
        if artifact.days == 0 {
            continue;
        }
        let sql = format!(
            "SELECT id FROM training_sessions WHERE status IN ('completed','aborted')
             AND {column} = 1 AND julianday(ended_utc) <= julianday('now', ?1)
             AND NOT EXISTS (SELECT 1 FROM training_sessions child
                WHERE child.reanalysis_of = training_sessions.id AND child.status = 'active')
             ORDER BY ended_utc, id",
            column = artifact.column,
        );
        let ids: Vec<String> = {
            let mut q = conn.prepare(&sql).map_err(|e| e.to_string())?;
            q.query_map([format!("-{} days", artifact.days)], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .collect::<Result<_, _>>()
                .map_err(|e| e.to_string())?
        };
        for raw in ids {
            let Ok(id) = SessionId::new(&raw) else {
                continue;
            };
            if protected == Some(&id) {
                continue;
            }
            let dir = root.join(id.as_str());
            match expire_file(&dir, &artifact) {
                Ok(true) => {
                    let sql = format!(
                        "UPDATE training_sessions SET {} = 0 WHERE id = ?1 AND status != 'active'",
                        artifact.column,
                    );
                    conn.execute(&sql, params![id.as_str()])
                        .map_err(|e| e.to_string())?;
                    tracing::info!(session=%id, artifact=artifact.file, "Training artifact expired");
                }
                Ok(false) => {}
                Err(error) => {
                    tracing::warn!(session=%id, artifact=artifact.file, %error, "Artifact expiration deferred");
                }
            }
        }
    }
    Ok(())
}

fn expire_file(dir: &Path, artifact: &Artifact) -> std::io::Result<bool> {
    let meta = match std::fs::symlink_metadata(dir) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(e),
    };
    if !meta.file_type().is_dir() {
        return Ok(false);
    }
    let file = dir.join(artifact.file);
    let marker = dir.join(artifact.marker);
    let marker_exists = std::fs::symlink_metadata(&marker)
        .is_ok_and(|m| m.file_type().is_file());
    let meta = match std::fs::symlink_metadata(&file) {
        Ok(meta) => meta,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(marker_exists),
        Err(e) => return Err(e),
    };
    if !meta.file_type().is_file()
        || SystemTime::now()
            .duration_since(meta.modified()?)
            .unwrap_or_default()
            < Duration::from_secs(u64::from(artifact.days) * 86_400)
    {
        return Ok(false);
    }
    // Record the intent before unlinking. A crash between unlink and DB update
    // is reconciled on the next sweep; a marker alone does not hide an existing file.
    if !marker_exists {
        let marker_file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&marker)?;
        marker_file.sync_all()?;
    }
    std::fs::remove_file(file)?;
    Ok(true)
}
