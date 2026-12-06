use super::{
    lab_rate::{PayloadRate, RateWindow},
    lab_timing::{TimingRun, TimingSummary},
};
use bansayo_contracts::{CalibrationProfile, DeviceId};
use image::RgbImage;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

const MAX_SETS: usize = 40;
const MIN_SETS: usize = 8;
const MAX_AGE: Duration = Duration::from_millis(500);
const MAX_SPREAD_US: u64 = 200_000;

#[derive(Clone)]
struct Snapshot {
    image: Arc<RgbImage>,
    arrival_us: u64,
    seen: Instant,
    opened: Instant,
    rate: RateWindow,
}

#[derive(Clone, Default)]
pub struct CameraLab {
    latest: Arc<Mutex<BTreeMap<DeviceId, Snapshot>>>,
    calibration: Arc<Mutex<Option<CalibrationRun>>>,
    timing: Arc<Mutex<Option<TimingRun>>>,
}

struct CalibrationRun {
    directory: PathBuf,
    ids: Vec<DeviceId>,
    opened: Vec<Instant>,
    last: Vec<u64>,
    sets: usize,
    floor: bool,
    validation: Vec<String>,
    profiles: Option<Vec<CalibrationProfile>>,
}

#[derive(Serialize)]
pub struct CaptureStatus {
    directory: PathBuf,
    sets: usize,
    floor: bool,
    validation: usize,
}

impl CalibrationRun {
    fn status(&self) -> CaptureStatus {
        CaptureStatus {
            directory: self.directory.clone(),
            sets: self.sets,
            floor: self.floor,
            validation: self.validation.len(),
        }
    }
}

impl CameraLab {
    pub fn observe(
        &self,
        id: &DeviceId,
        image: &Arc<RgbImage>,
        arrival_us: u64,
        opened: Instant,
        payload_bytes: Option<usize>,
    ) {
        if let Ok(mut latest) = self.latest.lock() {
            let mut rate = latest
                .get(id)
                .filter(|s| s.opened == opened)
                .map(|s| s.rate.clone())
                .unwrap_or_default();
            rate.observe(id, arrival_us, payload_bytes);
            latest.insert(
                id.clone(),
                Snapshot {
                    image: image.clone(),
                    arrival_us,
                    seen: Instant::now(),
                    opened,
                    rate,
                },
            );
        }
        if let Ok(mut timing) = self.timing.try_lock()
            && let Some(run) = timing.as_mut()
        {
            run.observe(id, image, arrival_us, opened);
        }
    }

    pub fn payload_rates(&self) -> Result<Vec<PayloadRate>, String> {
        let latest = self.latest.lock().map_err(|e| e.to_string())?;
        Ok(latest
            .values()
            .filter(|s| s.seen.elapsed() <= MAX_AGE)
            .filter_map(|s| s.rate.latest.clone())
            .collect())
    }

    pub fn forget(&self, id: &DeviceId) {
        if let Ok(mut latest) = self.latest.lock() {
            latest.remove(id);
        }
    }

    fn snapshots(&self, ids: &[DeviceId]) -> Result<Vec<Snapshot>, String> {
        if !(2..=8).contains(&ids.len())
            || ids.iter().any(|id| {
                let name = id.to_string();
                name.is_empty()
                    || !name.as_bytes()[0].is_ascii_alphanumeric()
                    || !name
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })
            || ids.iter().collect::<std::collections::BTreeSet<_>>().len() != ids.len()
        {
            return Err("Select 2–8 distinct USB cameras with safe identifiers.".into());
        }
        let latest = self.latest.lock().map_err(|e| e.to_string())?;
        ids.iter()
            .map(|id| {
                latest
                    .get(id)
                    .filter(|s| s.seen.elapsed() <= MAX_AGE)
                    .cloned()
                    .ok_or_else(|| format!("{id}: no fresh USB frame."))
            })
            .collect()
    }

    pub fn start_calibration(
        &self,
        data_dir: &Path,
        ids: Vec<DeviceId>,
    ) -> Result<CaptureStatus, String> {
        let mut run = self
            .calibration
            .try_lock()
            .map_err(|_| "Calibration is busy.")?;
        let frames = self.snapshots(&ids)?;
        let mut random = [0u8; 12];
        getrandom::fill(&mut random).map_err(|e| e.to_string())?;
        let name: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let root = data_dir.join("camera-lab");
        fs::create_dir_all(&root).map_err(|e| e.to_string())?;
        let directory = root.join(name);
        fs::create_dir(&directory).map_err(|e| e.to_string())?;
        let directory = directory.canonicalize().map_err(|e| e.to_string())?;
        for id in &ids {
            fs::create_dir(directory.join(id.to_string())).map_err(|e| e.to_string())?;
        }
        let session = CalibrationRun {
            directory,
            ids,
            opened: frames.iter().map(|f| f.opened).collect(),
            last: vec![0; frames.len()],
            sets: 0,
            floor: false,
            validation: Vec::new(),
            profiles: None,
        };
        let status = session.status();
        *run = Some(session);
        Ok(status)
    }

    fn check_rig(&self, run: &CalibrationRun) -> Result<Vec<Snapshot>, String> {
        let frames = self.snapshots(&run.ids)?;
        if frames
            .iter()
            .map(|f| f.opened)
            .ne(run.opened.iter().copied())
        {
            return Err(
                "A camera reopened. Start a fresh calibration and verify its mount.".into(),
            );
        }
        Ok(frames)
    }

    pub fn capture(&self, floor: bool, validation: bool) -> Result<CaptureStatus, String> {
        if floor && validation {
            return Err("A held-out view cannot be the floor reference.".into());
        }
        let mut guard = self
            .calibration
            .try_lock()
            .map_err(|_| "Calibration is busy.")?;
        let run = guard.as_mut().ok_or("Start a calibration first.")?;
        if run.sets >= MAX_SETS {
            return Err("Capture limit reached. Solve or start a new calibration.".into());
        }
        let frames = self.check_rig(run)?;
        let times: Vec<_> = frames.iter().map(|f| f.arrival_us).collect();
        let spread = times.iter().max().unwrap() - times.iter().min().unwrap();
        if spread > MAX_SPREAD_US || times.iter().zip(&run.last).any(|(a, b)| a <= b) {
            return Err("Wait for fresh frames in every camera; keep the board still.".into());
        }
        let stem = format!("{:04}", run.sets);
        let mut written = Vec::new();
        let result = (|| -> Result<(), String> {
            for (id, frame) in run.ids.iter().zip(&frames) {
                let path = run
                    .directory
                    .join(id.to_string())
                    .join(format!("{stem}.png"));
                written.push(path.clone());
                frame.image.save(&path).map_err(|e| e.to_string())?;
            }
            if validation {
                let mut sets = run.validation.clone();
                sets.push(stem.clone());
                let temp = run.directory.join("validation-sets.tmp");
                let json = serde_json::to_string(&sets).map_err(|e| e.to_string())?;
                fs::write(&temp, json).map_err(|e| e.to_string())?;
                fs::rename(temp, run.directory.join("validation-sets.json"))
                    .map_err(|e| e.to_string())?;
            }
            if floor {
                let temp = run.directory.join("floor-origin.tmp");
                fs::write(&temp, serde_json::json!({"origin_set": stem}).to_string())
                    .map_err(|e| e.to_string())?;
                fs::rename(temp, run.directory.join("floor-origin.json"))
                    .map_err(|e| e.to_string())?;
            }
            Ok(())
        })();
        if let Err(error) = result {
            for path in written {
                let _ = fs::remove_file(path);
            }
            return Err(error);
        }
        run.last = times;
        run.sets += 1;
        run.floor |= floor;
        if validation {
            run.validation.push(stem);
        }
        run.profiles = None;
        Ok(run.status())
    }

    pub fn solve(&self, square_m: f64) -> Result<Vec<CalibrationProfile>, String> {
        if !square_m.is_finite() || !(0.005..=0.5).contains(&square_m) {
            return Err("Enter a measured square edge between 5 and 500 mm.".into());
        }
        let mut guard = self
            .calibration
            .try_lock()
            .map_err(|_| "Calibration is busy.")?;
        let run = guard.as_mut().ok_or("Start a calibration first.")?;
        if run.sets - run.validation.len() < MIN_SETS || !run.floor || run.validation.is_empty() {
            return Err(
                "Capture eight fitting views, a floor reference and a separate validation view."
                    .into(),
            );
        }
        self.check_rig(run)?;
        run.profiles = None;
        let profiles = super::lab_solver::solve(&run.directory, square_m)?;
        self.check_rig(run)?;
        if profiles.len() != run.ids.len() * 2
            || run.ids.iter().any(|id| {
                profiles
                    .iter()
                    .filter(|p| p.subject.device_id.as_ref() == Some(id))
                    .count()
                    != 2
            })
        {
            return Err("Solver did not return two profiles for every selected camera.".into());
        }
        run.profiles = Some(profiles.clone());
        Ok(profiles)
    }

    pub fn solved_profiles(&self) -> Result<Vec<CalibrationProfile>, String> {
        let guard = self
            .calibration
            .try_lock()
            .map_err(|_| "Calibration is busy.")?;
        let run = guard.as_ref().ok_or("Start a calibration first.")?;
        self.check_rig(run)?;
        run.profiles
            .clone()
            .ok_or_else(|| "Solve before applying profiles.".into())
    }

    pub fn start_timing(&self, ids: Vec<DeviceId>) -> Result<(), String> {
        let mut guard = self.timing.lock().map_err(|e| e.to_string())?;
        let frames = self.snapshots(&ids)?;
        *guard = Some(TimingRun::new(
            ids.into_iter().zip(frames.iter().map(|f| f.opened)),
        ));
        Ok(())
    }

    pub fn finish_timing(&self) -> Result<TimingSummary, String> {
        let run = self
            .timing
            .lock()
            .map_err(|e| e.to_string())?
            .take()
            .ok_or("Start timing first.")?;
        run.finish()
    }
}
