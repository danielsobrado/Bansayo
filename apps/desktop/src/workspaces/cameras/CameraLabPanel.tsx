import { useEffect, useState } from "react";
import type { DeviceStatus, CalibrationProfile } from "@contracts";
import { request } from "../../engine/http";
import styles from "./cameraSetup.module.css";
import { CameraPreview } from "./CameraPreview";

interface CaptureStatus { directory: string; sets: number; floor: boolean; validation: number }
interface PayloadRate { id: string; mbps: number; capture_fps: number; frames: number }
interface TimingReport {
  reference: string;
  comparisons: { id: string; pulses: number; relative_arrival_ms: number; median_deviation_ms: number; max_bracket_ms: number }[];
}
type Action =
  | { action: "start_calibration" | "start_timing"; ids: string[] }
  | { action: "capture"; floor: boolean; validation: boolean }
  | { action: "solve"; square_m: number }
  | { action: "apply" | "finish_timing" };

export function CameraLabPanel({ cameras, step }: { cameras: DeviceStatus[]; step: number }) {
  const ids = cameras.filter(c => c.descriptor.transport === "usb").map(c => c.descriptor.id);
  const [capture, setCapture] = useState<CaptureStatus | null>(null);
  const [profiles, setProfiles] = useState<CalibrationProfile[] | null>(null);
  const [square, setSquare] = useState("40");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [approved, setApproved] = useState(false);
  const [timing, setTiming] = useState(false);
  const [report, setReport] = useState<TimingReport | null>(null);
  const [rates, setRates] = useState<PayloadRate[]>([]);
  useEffect(() => {
    if (step !== 2) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      const response = await request<PayloadRate[]>("POST", "/camera-lab", { action: "payload_rates" });
      if (!active) return;
      setRates(response.ok ? response.data : []);
      timer = setTimeout(poll, 1000);
    }
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [step]);

  async function perform<T>(action: Action, onSuccess: (data: T) => void) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await request<T>("POST", "/camera-lab", action);
      if (result.ok) onSuccess(result.data);
      else setMessage(result.error.message);
    } catch {
      setMessage("Camera lab request failed.");
    } finally {
      setBusy(false);
    }
  }

  function save(floor: boolean, validation = false) {
    void perform<CaptureStatus>({ action: "capture", floor, validation }, data => {
      setCapture(data);
      setProfiles(null);
      setApproved(false);
    });
  }
  const heldOut = profiles?.find(p => p.kind === "camera_extrinsics")?.quality.held_out;
  const metric = heldOut && typeof heldOut === "object" ? heldOut as Record<string, unknown> : null;
  const value = (key: string) => typeof metric?.[key] === "number" ? (metric[key] as number).toFixed(2) : "—";
  if (step !== 1 && step !== 2) return null;
  if (ids.length < 2) return <p className="subtle">Integrated capture and timing require at least two local USB cameras.</p>;
  return <section className={styles.lab} aria-label="Integrated camera lab">
    <div className={styles.previews}>{cameras.filter(c => ids.includes(c.descriptor.id)).map(c =>
      <div key={c.descriptor.id}><strong>{c.descriptor.id}</strong><CameraPreview device={c} /></div>
    )}</div>
    {step === 1 && <>
      <h3>Capture calibration in the engine</h3>
      <p>Keep the engine running. Use a rigid printed 7 × 5 ChArUco board (marker ratio 0.75). Capture 15–30 stationary views across each lens, including varied angles, then a shared floor view. Save at least one separate stationary validation view at another position in the common training area. Keep the mounts and zoom unchanged.</p>
      <label>Measured square edge (mm) <input type="number" min="5" max="500" value={square}
        disabled={busy} onChange={e => { setSquare(e.target.value); setProfiles(null); setApproved(false); }} /></label>
      <div className={styles.controls}>
        <button disabled={busy} onClick={() => void perform<CaptureStatus>({ action: "start_calibration", ids }, data => {
          setCapture(data); setProfiles(null); setApproved(false);
        })}>{capture ? "Start new capture" : "Start capture"}</button>
        <button disabled={busy || !capture || capture.sets >= 40} onClick={() => save(false)}>Save lens view</button>
        <button disabled={busy || !capture || capture.sets >= 40} onClick={() => save(true)}>Save floor view</button>
        <button disabled={busy || !capture || capture.sets >= 40} onClick={() => save(false, true)}>Save validation view</button>
        <button disabled={busy || !capture?.floor || capture.sets - capture.validation < 8 || !capture.validation || !Number.isFinite(Number(square)) || Number(square) < 5 || Number(square) > 500}
          onClick={() => void perform<CalibrationProfile[]>({ action: "solve", square_m: Number(square) / 1000 }, data => {
            setProfiles(data); setApproved(false);
          })}>Solve calibration</button>
      </div>
      {capture && <p>{capture.sets}/40 saved sets · floor {capture.floor ? "marked" : "not marked"} · {capture.validation} held-out. <span className="mono" title={capture.directory}>Dataset retained locally.</span></p>}
      {profiles && <>
        <h4>Solver quality · review before applying</h4>
        <ul>{profiles.map(p => <li key={p.id}>{p.subject.device_id}: {p.kind === "camera_intrinsics" ? "Lens" : "Floor pose"} · RMS {typeof p.quality.rms_px === "number" ? p.quality.rms_px.toFixed(3) : "—"} px</li>)}</ul>
        {metric && <p>Held-out distance RMS <strong>{value("distance_rms_mm")} mm</strong> · maximum {value("distance_max_mm")} mm · reprojection {value("reprojection_rms_px")} px · minimum ray angle {value("min_ray_angle_deg")}°.</p>}
        <label><input type="checkbox" checked={approved} onChange={e => setApproved(e.target.checked)} /> Apply these profiles to the default room, replacing previous calibration for these cameras.</label>
        <button disabled={busy || !approved} onClick={() => void perform<unknown>({ action: "apply" }, () => {
          setMessage("Profiles imported. Check live calibration status."); setProfiles(null); setApproved(false);
        })}>Apply calibration</button>
      </>}
      <p className="subtle">The solver needs Python 3.11+, OpenCV and NumPy on the engine computer. The held-out board verifies static relative distances, not absolute world position or dynamic accuracy.</p>
    </>}
    {step === 2 && <>
      <h3>USB capture load</h3>
      {rates.length ? <ul>{rates.filter(r => ids.includes(r.id)).map(r =>
        <li key={r.id}>{r.id}: {r.mbps.toFixed(1)} Mbit/s · {r.capture_fps.toFixed(1)} capture FPS</li>
      )}</ul> : <p className="subtle">Waiting for measured camera buffers.</p>}
      <p className="subtle">Camera-buffer payload excludes USB protocol overhead. Compare rate shortfalls and dropped frames; try separate USB ports/controllers if both degrade. This does not measure bus utilisation.</p>
      <h3>Optical timing · engine capture path</h3>
      <p>Aim the central fifth of each view at the same light source. Begin with it off, switch on and off slowly at least five times with irregular intervals, then finish off within 60 seconds.</p>
      <div className={styles.controls}>
        <button disabled={busy || timing} onClick={() => void perform<null>({ action: "start_timing", ids }, () => {
          setTiming(true); setReport(null);
        })}>Start timing</button>
        <button disabled={busy || !timing} onClick={() => {
          setTiming(false);
          void perform<TimingReport>({ action: "finish_timing" }, setReport);
        }}>Finish and analyse</button>
      </div>
      {timing && <p role="status">Sampling brightness from actual USB capture frames.</p>}
      {report && <>
        <p>Reference: {report.reference}</p>
        <ul>{report.comparisons.map(r => <li key={r.id}>{r.id}: {r.relative_arrival_ms.toFixed(1)} ms relative delay · median deviation {r.median_deviation_ms.toFixed(1)} ms · sample bracket ±{r.max_bracket_ms.toFixed(1)} ms · {r.pulses} pulses</li>)}</ul>
      </>}
      <p className="subtle">Measures relative arrival delay in the Rust engine, not absolute exposure latency. No latency settings are changed automatically.</p>
    </>}
    {busy && <p role="status">Processing…</p>}
    {message && <p role="status">{message}</p>}
  </section>;
}
