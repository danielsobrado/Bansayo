use bansayo_contracts::CalibrationProfile;
use std::{
    fs,
    path::Path,
    process::{Command, Stdio},
    time::{Duration, Instant},
};

const SOLVER: &str = include_str!("../../../../../scripts/calibrate_cameras.py");
const TIMEOUT: Duration = Duration::from_secs(120);

pub fn solve(directory: &Path, square_m: f64) -> Result<Vec<CalibrationProfile>, String> {
    let script = directory.join("solver.py");
    let output = directory.join("solved-profiles.json");
    let log = directory.join("solver.log");
    fs::write(&script, SOLVER).map_err(|e| e.to_string())?;
    if output.exists() {
        fs::remove_file(&output).map_err(|e| e.to_string())?;
    }
    let stderr = fs::File::create(&log).map_err(|e| e.to_string())?;
    let python = if cfg!(windows) { "python" } else { "python3" };
    let mut command = Command::new(python);
    command
        .arg("-E")
        .arg("-P")
        .arg(&script)
        .arg("solve")
        .arg("--dir")
        .arg(directory)
        .arg("--square-m")
        .arg(square_m.to_string())
        .arg("--out")
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(stderr));
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("Cannot start Python 3.11+ with OpenCV and NumPy installed: {e}"))?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => {
                let message = fs::read_to_string(&log).unwrap_or_default();
                return Err(format!(
                    "Calibration solver failed: {}",
                    message.trim().chars().take(1000).collect::<String>()
                ));
            }
            Ok(None) if start.elapsed() < TIMEOUT => {
                std::thread::sleep(Duration::from_millis(100));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(
                    "Calibration solver timed out or failed to report its exit status.".into(),
                );
            }
        }
    }
    let bytes = fs::read(&output).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}
