import { HIGH_REPROJECTION_PX } from "../engine/readouts";
import { LEGENDS, REPROJECTION_GRADIENT, REPROJECTION_MAX_PX, type VisualizationMode } from "./visualization";

export function VisualizationLegend({ mode, meshOpacity }: { mode: VisualizationMode; meshOpacity: number }) {
  return (
    <aside className="visualization-legend" aria-label="Visualization legend">
      {mode === "reprojection" ? (
        <div className="reprojection-scale">
          <span>Reprojection RMS</span>
          <div className="reprojection-gradient" style={{ backgroundImage: REPROJECTION_GRADIENT }} />
          <div className="mono"><span>0</span><span>{HIGH_REPROJECTION_PX}</span><span>{REPROJECTION_MAX_PX}+ px</span></div>
        </div>
      ) : (
        <ul>
          {LEGENDS[mode].map(([color, label]) => (
            <li key={label}><i aria-hidden="true" style={{ background: color }} />{label}</li>
          ))}
        </ul>
      )}
      {mode === "fusion" && <small>Colors show orientation inputs. Wire markers show display-only predictions.</small>}
      {mode === "biomechanics" && <small>Axes follow the model plane. Set joint ranges in Properties.</small>}
      {meshOpacity > 0 && <small>Illustrative mesh</small>}
    </aside>
  );
}
