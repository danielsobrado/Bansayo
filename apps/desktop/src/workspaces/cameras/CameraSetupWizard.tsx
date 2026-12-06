import { useState } from "react";
import type { DeviceStatus, FeatureStatus } from "@contracts";
import { Dialog } from "../../ui/Dialog";
import { useSampled } from "../../engine/hooks";
import { freshLandmarks } from "../../engine/stores";
import { cameraReadiness } from "./cameraReadiness";
import { CameraLabPanel } from "./CameraLabPanel";
import styles from "./cameraSetup.module.css";

const steps = ["Connect and identify", "Calibrate lenses and floor", "Check timing and coverage", "Verify reconstruction"] as const;

export function CameraSetupWizard({ cameras, feature, onClose }: {
  cameras: DeviceStatus[]; feature: FeatureStatus | undefined; onClose: () => void;
}) {
  const [step, setStep] = useState(0);
  const [mounted, setMounted] = useState(false);
  const [floor, setFloor] = useState(false);
  const readout = useSampled(4, () => cameraReadiness(cameras, freshLandmarks(performance.now())));
  const rows = readout.rows;
  const connected = rows.length >= 2 && rows.every(r => r.live && r.identity);
  const calibrated = readout.compatible && rows.every(r => r.usable);
  const ready = [connected && mounted, calibrated && floor, calibrated && rows.every(r => r.detected > 0), false][step];
  return <Dialog open title="Multi-camera setup" description={`Step ${step + 1} of ${steps.length} · ${steps[step]}`}
    onClose={onClose} className={styles.dialog}
    actions={<>
      <button disabled={step === 0} onClick={() => setStep(s => s - 1)}>Back</button>
      {step < steps.length - 1 ? <button disabled={!ready} onClick={() => setStep(s => s + 1)}>Next</button>
        : <button onClick={onClose}>Finish review</button>}
    </>}>
    {step === 0 && <>
      <p>Connect at least two cameras. In Grid view, identify the physical front and side cameras, then mount them securely with overlapping full-body coverage.</p>
      <label><input type="checkbox" checked={mounted} onChange={e => setMounted(e.target.checked)} /> I have verified camera identities and mounting.</label>
    </>}
    {step === 1 && <>
      <p>Use the integrated lab below to capture, solve and review calibration without stopping the engine. For non-USB cameras or named rooms, use the external calibration procedure in the README.</p>
      <label><input type="checkbox" checked={floor} onChange={e => setFloor(e.target.checked)} /> I have verified the floor reference and camera placement.</label>
    </>}
    {step === 2 && <>
      <p>Stand in the common viewing area and move slowly through the expected training space. Compare the live landmark timestamps and per-camera capture rates.</p>
      <p><strong>Latest timestamp spread:</strong> {readout.skewMs === null ? "Waiting for two views" : `${readout.skewMs.toFixed(1)} ms`}</p>
      <p className="subtle">Timestamp spread is not measured exposure synchronisation or a latency correction. Run the optical timing check before fast motion testing.</p>
      <p>Common visible landmarks: <strong>{readout.common ?? "—"}</strong>. Move the cameras or training position if landmarks disappear or repeatedly approach the image edge.</p>
    </>}
    {step === 3 && <>
      <p>3D feature: <strong>{feature?.state ?? "Unavailable"}</strong>. Inspect the floor grid, joint positions, reprojection errors and both camera feeds while standing and moving.</p>
      <p className="subtle">Finishing this guide does not certify physical accuracy. Record a known-distance static target and slow movements before testing fast kicks.</p>
    </>}
    <CameraLabPanel cameras={cameras} step={step} />
    <div className={styles.tableWrap}><table className={styles.table}>
      <thead><tr><th>Camera</th><th>Connection / identity</th><th>Calibration / size</th><th>Capture / requested / inference</th><th>Landmarks / edge risk</th><th>Jitter / dropped / replaced</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.id}>
        <th>{r.id}{!r.physical && <small> · {r.live ? "non-live source" : "offline"}</small>}</th>
        <td>{r.live ? "Online" : "Waiting"} / {r.identity ? "OK" : "Check identity"}</td>
        <td>{r.calibrated ? "Valid" : "Needed"} / {r.sizeMatches ? "Match" : "Check"}</td>
        <td>{r.actual?.toFixed(1) ?? "—"} / {r.requested ?? "—"} / {r.inference?.toFixed(1) ?? "—"} Hz{r.rateRatio !== null && r.rateRatio < 0.8 && <small> · below 80% requested</small>}</td>
        <td>{r.detected}/{r.total} · {r.edge} near/outside edge · {r.timeQuality ?? "waiting"}</td>
        <td>{r.timing?.jitter_ms.toFixed(1) ?? "—"} ms / {r.dropped} / {r.replaced ?? "—"}</td>
      </tr>)}</tbody>
    </table></div>
    {rows.length < 2 && <p role="status">At least two configured cameras are required.</p>}
    {step < 3 && !ready && <p role="status">Complete this step before continuing.</p>}
  </Dialog>;
}
