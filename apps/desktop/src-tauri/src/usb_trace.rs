use std::{
    io::{BufRead, BufReader},
    process::{Child, Command, Stdio},
    sync::{Mutex, atomic::{AtomicUsize, Ordering}, Arc, mpsc::{self, Receiver}},
};
use serde_json::{Value, json};
use tauri::State;

const QUEUE_LIMIT: usize = 4096;
const BATCH_LIMIT: usize = 256;

#[derive(Default)]
pub struct UsbTrace(Mutex<Option<Capture>>);

struct Capture {
    child: Child,
    lines: Receiver<String>,
    dropped: Arc<AtomicUsize>,
    reader: Option<std::thread::JoinHandle<()>>,
}

impl Drop for Capture {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        if let Some(reader) = self.reader.take() { let _ = reader.join(); }
    }
}

#[tauri::command]
pub fn usb_trace_start(state: State<'_, UsbTrace>, serial: Option<String>) -> Result<(), String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    if guard.is_some() { return Err("USB capture already running".into()); }
    let mut command = Command::new("adb");
    if let Some(serial) = serial.filter(|s| !s.trim().is_empty()) {
        command.args(["-s", &serial]);
    }
    command.args(["logcat", "-T", "1", "-v", "raw", "-s", "BansayoKick:D", "*:S"]);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command.stdout(Stdio::piped()).stderr(Stdio::null())
        .spawn().map_err(|e| format!("Cannot start adb (check platform-tools on PATH): {e}"))?;
    let stdout = child.stdout.take().expect("piped stdout");
    let (sender, lines) = mpsc::sync_channel(QUEUE_LIMIT);
    let dropped = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&dropped);
    let reader = std::thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if !line.trim_start().starts_with('{') { continue; }
            match sender.try_send(line) {
                Ok(()) => (),
                Err(mpsc::TrySendError::Full(_)) => { counter.fetch_add(1, Ordering::Relaxed); }
                Err(mpsc::TrySendError::Disconnected(_)) => break,
            }
        }
    });
    *guard = Some(Capture { child, lines, dropped, reader: Some(reader) });
    Ok(())
}

#[tauri::command]
pub fn usb_trace_poll(state: State<'_, UsbTrace>) -> Result<Value, String> {
    let mut guard = state.0.lock().map_err(|e| e.to_string())?;
    let capture = guard.as_mut().ok_or("USB capture not started")?;
    let lines: Vec<_> = capture.lines.try_iter().take(BATCH_LIMIT).collect();
    let dropped = capture.dropped.load(Ordering::Relaxed);
    let exited = capture.child.try_wait().map_err(|e| e.to_string())?;
    // Drain the bounded channel before reporting completion to the frontend.
    let drained = lines.len() < BATCH_LIMIT && capture.reader.as_ref().is_none_or(|r| r.is_finished());
    Ok(json!({"lines": lines, "dropped": dropped, "exited": if drained { exited.map(|s| s.to_string()) } else { None }}))
}

#[tauri::command]
pub fn usb_trace_stop(state: State<'_, UsbTrace>) -> Result<Value, String> {
    let mut capture = match state.0.lock().map_err(|e| e.to_string())?.take() {
        Some(capture) => capture,
        None => return Ok(json!({"lines": [], "dropped": 0, "exited": null})),
    };
    let _ = capture.child.kill();
    let _ = capture.child.wait();
    if let Some(reader) = capture.reader.take() {
        reader.join().map_err(|_| "ADB reader failed")?;
    }
    let lines: Vec<_> = capture.lines.try_iter().collect();
    Ok(json!({"lines": lines, "dropped": capture.dropped.load(Ordering::Relaxed), "exited": null}))
}
