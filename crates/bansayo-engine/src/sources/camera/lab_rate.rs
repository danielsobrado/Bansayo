use bansayo_contracts::DeviceId;
use serde::Serialize;

const WINDOW_US: u64 = 1_000_000;

#[derive(Clone, Debug, Serialize)]
pub struct PayloadRate {
    pub id: DeviceId,
    pub mbps: f64,
    pub capture_fps: f64,
    pub frames: u64,
}

#[derive(Clone, Default)]
pub(super) struct RateWindow {
    start: Option<u64>,
    last: u64,
    frames: u64,
    bytes: u64,
    pub latest: Option<PayloadRate>,
}

impl RateWindow {
    pub(super) fn observe(&mut self, id: &DeviceId, t_us: u64, bytes: Option<usize>) {
        let Some(bytes) = bytes else {
            *self = Self::default();
            return;
        };
        if self.start.is_none() || t_us <= self.last {
            *self = Self {
                start: Some(t_us),
                last: t_us,
                ..Self::default()
            };
            return;
        }
        self.last = t_us;
        self.frames += 1;
        self.bytes = self.bytes.saturating_add(bytes as u64);
        let elapsed = t_us - self.start.unwrap_or(t_us);
        if elapsed >= WINDOW_US {
            self.latest = Some(PayloadRate {
                id: id.clone(),
                mbps: self.bytes as f64 * 8.0 / elapsed as f64,
                capture_fps: self.frames as f64 * 1_000_000.0 / elapsed as f64,
                frames: self.frames,
            });
            self.start = Some(t_us);
            self.frames = 0;
            self.bytes = 0;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_buffer_payload_not_raw_rgb_size() {
        let id = DeviceId::new("CAM1").unwrap();
        let mut rate = RateWindow::default();
        for i in 0..=50 {
            rate.observe(&id, i * 20_000, Some(50_000));
        }
        let result = rate.latest.as_ref().unwrap();
        assert_eq!(result.frames, 50);
        assert_eq!(result.capture_fps, 50.0);
        assert_eq!(result.mbps, 20.0);
        rate.observe(&id, 1, Some(50_000));
        assert!(rate.latest.is_none());
    }
}
