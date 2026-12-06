use bansayo_contracts::DeviceId;
use image::RgbImage;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    time::{Duration, Instant},
};

const MAX_DURATION: Duration = Duration::from_secs(60);
const MAX_SAMPLES: usize = 15_000;
const MIN_EDGES: usize = 5;
const MIN_CONTRAST: f64 = 25.0;

struct Track {
    opened: Instant,
    samples: Vec<(u64, f64)>,
}

pub(super) struct TimingRun {
    started: Instant,
    tracks: BTreeMap<DeviceId, Track>,
    invalid: bool,
}

#[derive(Serialize)]
pub struct TimingSummary {
    reference: DeviceId,
    comparisons: Vec<TimingComparison>,
}

#[derive(Serialize)]
struct TimingComparison {
    id: DeviceId,
    pulses: usize,
    relative_arrival_ms: f64,
    median_deviation_ms: f64,
    max_bracket_ms: f64,
}

impl TimingRun {
    pub(super) fn new(cameras: impl Iterator<Item = (DeviceId, Instant)>) -> Self {
        Self {
            started: Instant::now(),
            tracks: cameras
                .map(|(id, opened)| {
                    (
                        id,
                        Track {
                            opened,
                            samples: Vec::new(),
                        },
                    )
                })
                .collect(),
            invalid: false,
        }
    }

    pub(super) fn observe(&mut self, id: &DeviceId, image: &RgbImage, t_us: u64, opened: Instant) {
        if self.started.elapsed() >= MAX_DURATION {
            return;
        }
        let Some(track) = self.tracks.get_mut(id) else {
            return;
        };
        if track.opened != opened || track.samples.len() >= MAX_SAMPLES {
            self.invalid = true;
            return;
        }
        let (w, h) = image.dimensions();
        if w < 20 || h < 20 {
            self.invalid = true;
            return;
        }
        let mut sum = 0u64;
        for y in 0..16 {
            for x in 0..16 {
                let p = image.get_pixel(w * 2 / 5 + x * (w / 5) / 16, h * 2 / 5 + y * (h / 5) / 16);
                sum += 77 * u64::from(p[0]) + 150 * u64::from(p[1]) + 29 * u64::from(p[2]);
            }
        }
        track.samples.push((t_us, sum as f64 / (256.0 * 256.0)));
    }

    pub(super) fn finish(self) -> Result<TimingSummary, String> {
        if self.invalid {
            return Err("Camera reopened or sample limit exceeded; repeat timing.".into());
        }
        let mut events = self
            .tracks
            .into_iter()
            .map(|(id, track)| {
                let edges = rising_edges(&track.samples).map_err(|e| format!("{id}: {e}"))?;
                Ok((id, edges))
            })
            .collect::<Result<BTreeMap<_, _>, String>>()?;
        let (reference, first) = events.pop_first().ok_or("No timing samples.")?;
        let comparisons = events
            .into_iter()
            .map(|(id, other)| compare(id, &first, &other))
            .collect::<Result<Vec<_>, _>>()?;
        Ok(TimingSummary {
            reference,
            comparisons,
        })
    }
}

type Edge = (f64, f64);

fn rising_edges(samples: &[(u64, f64)]) -> Result<Vec<Edge>, String> {
    if samples.len() < 10 || samples.windows(2).any(|p| p[1].0 <= p[0].0) {
        return Err("Insufficient or unordered samples.".into());
    }
    let mut levels: Vec<_> = samples.iter().map(|s| s.1).collect();
    levels.sort_by(f64::total_cmp);
    let low = levels[levels.len() / 10];
    let high = levels[levels.len() * 9 / 10];
    if high - low < MIN_CONTRAST {
        return Err("Low light contrast. Aim the central region at a common light.".into());
    }
    let off = low + (high - low) * 0.35;
    let on = low + (high - low) * 0.65;
    if samples[0].1 > off {
        return Err("Start with the light off.".into());
    }
    let mut active = false;
    let mut edges: Vec<Edge> = Vec::new();
    for pair in samples.windows(2) {
        let (a, b) = (pair[0], pair[1]);
        if !active && b.1 >= on {
            let gap = (b.0 - a.0) as f64 / 1000.0;
            let edge = (a.0 as f64 / 1000.0 + gap / 2.0, gap / 2.0);
            if edges.last().is_some_and(|p| edge.0 - p.0 < 500.0) {
                return Err("Switch the light slowly at irregular intervals.".into());
            }
            edges.push(edge);
            active = true;
        } else if active && b.1 <= off {
            active = false;
        }
    }
    if active || edges.len() < MIN_EDGES {
        return Err("Need at least five complete pulses; finish with the light off.".into());
    }
    Ok(edges)
}

fn median(mut values: Vec<f64>) -> f64 {
    values.sort_by(f64::total_cmp);
    let n = values.len();
    (values[(n - 1) / 2] + values[n / 2]) / 2.0
}

fn compare(id: DeviceId, a: &[Edge], b: &[Edge]) -> Result<TimingComparison, String> {
    if a.len() != b.len()
        || a.windows(2)
            .zip(b.windows(2))
            .any(|(x, y)| ((x[1].0 - x[0].0) - (y[1].0 - y[0].0)).abs() > 250.0)
    {
        return Err(format!("{id}: pulse patterns disagree; repeat timing."));
    }
    let delays: Vec<_> = a.iter().zip(b).map(|(x, y)| y.0 - x.0).collect();
    let centre = median(delays.clone());
    Ok(TimingComparison {
        id,
        pulses: delays.len(),
        relative_arrival_ms: centre,
        median_deviation_ms: median(delays.iter().map(|d| (d - centre).abs()).collect()),
        max_bracket_ms: a.iter().zip(b).map(|(x, y)| x.1 + y.1).fold(0.0, f64::max),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_relative_delay_is_recovered() {
        let samples: Vec<_> = (0..1800)
            .map(|i| {
                let t = i * 10_000;
                let on = [1, 3, 6, 8, 12, 14]
                    .iter()
                    .any(|s| t >= s * 1_000_000 && t < s * 1_000_000 + 1_000_000);
                (t, if on { 150.0 } else { 20.0 })
            })
            .collect();
        let shifted: Vec<_> = samples.iter().map(|(t, v)| (t + 25_000, *v)).collect();
        let a = rising_edges(&samples).unwrap();
        let b = rising_edges(&shifted).unwrap();
        let result = compare(DeviceId::new("CAM2").unwrap(), &a, &b).unwrap();
        assert_eq!(result.pulses, 6);
        assert!((result.relative_arrival_ms - 25.0).abs() < 0.001);
        assert!(rising_edges(&samples[..100]).is_err());
        assert!(compare(DeviceId::new("CAM2").unwrap(), &a, &b[..5]).is_err());
    }
}
