import { useEffect, useState } from "react";
import {
  ANALYSIS_OVERLAYS, NO_OVERLAYS, type AnalysisOverlay, type OverlaySet,
} from "../lib/motionAnalysis";
import { OVERLAY_COLORS } from "./AnalysisOverlay";
import { TRAIL_SPEED } from "./MotionRibbon";

const KEY = "bansayo.analysisOverlays.v1";

/** Overlay toggles, remembered across sessions and shared by every 3D workspace. */
export function useAnalysisOverlays(): [OverlaySet, (next: OverlaySet) => void] {
  const [overlays, setOverlays] = useState<OverlaySet>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<Record<string, unknown>> | null;
      return Object.fromEntries(Object.keys(NO_OVERLAYS).map((k) => [k, saved?.[k] === true])) as OverlaySet;
    } catch {
      return NO_OVERLAYS;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem(KEY, JSON.stringify(overlays));
    } catch {
      // Toggles still work with storage disabled.
    }
  }, [overlays]);
  return [overlays, setOverlays];
}

const TITLES: Record<AnalysisOverlay, string> = {
  angles: "Hip, knee, shoulder and elbow angles (knee and elbow: flexion from straight; hip and shoulder: limb to trunk)",
  kickHeight: "Height of the higher ankle above the floor",
  velocity: "Hand and foot velocity arrows; the fastest limb is labelled",
  acceleration: "Hand and foot acceleration arrows",
  trajectories: "Hand and foot paths over the last 1.5 s, colored by pose-derived speed",
  symmetry: "Left versus right joint angles",
  reference: "Stored posture drawn at the subject, with distance from it",
  centerOfMass: "Whole-body estimate from segment mass tables, projected to the floor",
};

/** One checkbox per overlay so each can be shown alone; values are derived from the displayed pose. */
export function AnalysisControls({ value, onChange, onSetReference, disabled, anglesFromMode }: {
  value: OverlaySet;
  onChange: (next: OverlaySet) => void;
  onSetReference: () => void;
  disabled?: boolean;
  anglesFromMode?: boolean;
}) {
  return (
    <div className="dock-tool-section analysis-controls">
      <h3>Analysis <span className="subtle">derived</span></h3>
      {(Object.keys(ANALYSIS_OVERLAYS) as AnalysisOverlay[]).map((key) => {
        const color = (OVERLAY_COLORS as Partial<Record<AnalysisOverlay, string>>)[key];
        const modeShowsAngles = key === "angles" && anglesFromMode;
        return (
          <label key={key} title={modeShowsAngles ? "Biomechanics displays the engine's joint angles" : TITLES[key]}>
            <input type="checkbox" checked={!!modeShowsAngles || value[key]} disabled={disabled || modeShowsAngles}
              onChange={(e) => onChange({ ...value, [key]: e.target.checked })} />
            {ANALYSIS_OVERLAYS[key]}
            {color && <span className="analysis-swatch" style={{ background: color }} aria-hidden="true" />}
          </label>
        );
      })}
      {value.trajectories && !disabled && (
        <p className="trajectory-scale">
          <span>Trail speed</span>
          <span className="mono">0</span>
          <i aria-hidden="true" style={{ background: `linear-gradient(90deg in srgb-linear, ${TRAIL_SPEED.slow}, ${TRAIL_SPEED.fast})` }} />
          <span className="mono">{TRAIL_SPEED.maxMps}+ m/s</span>
        </p>
      )}
      <button type="button" className="tool-action" disabled={disabled}
        title="Store the pose shown now as the reference posture"
        onClick={() => {
          onSetReference();
          if (!value.reference) onChange({ ...value, reference: true });
        }}>Set reference from current pose</button>
    </div>
  );
}
