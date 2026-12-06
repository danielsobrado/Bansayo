export const MAX_FRAMES = 60000;
export const MAX_IMPORT_BYTES = 64 * 1024 * 1024;
export const GATES = ["support", "stance", "chamber", "extended", "retracted"] as const;
export const JOINTS: Record<number, string> = {
  0:"Nose", 11:"Left shoulder", 12:"Right shoulder", 13:"Left elbow", 14:"Right elbow",
  15:"Left wrist", 16:"Right wrist", 23:"Left hip", 24:"Right hip", 25:"Left knee",
  26:"Right knee", 27:"Left ankle", 28:"Right ankle",
};
export const EDGES = [[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],
  [23,24],[23,25],[25,27],[24,26],[26,28]] as const;
/** x, y, confidence and, in newer traces, ML Kit depth z. */
export type Point = [number, number, number, number?];
export interface LegTrace {
  before: string; after: string; reason: string; knee_drop: number; ankle_lift: number;
  support_drop: number; knee_angle_deg: number | null; elapsed_ms: number | null; stance_age_ms: number;
  support: boolean; stance: boolean; chamber: boolean; extended: boolean; retracted: boolean;
}
/** Per-attempt kinematics the phone attaches to a counted kick (ankle relative to hip, torso lengths). */
export interface Attempt {
  leg: string; duration_ms: number; peak_lift: number; peak_ankle_speed: number;
  peak_knee_extension_dps: number; straightness: number | null;
}
export const ATTEMPT_FEATURES = ["duration_ms","peak_lift","peak_ankle_speed","peak_knee_extension_dps","straightness"] as const;
export interface Frame {
  schema: string; source: string; timestamp_ms: number; width: number; height: number;
  session_id?: string | null; sequence?: number | null;
  landmarks: (Point | null)[]; left: number; right: number; left_phase: string; right_phase: string;
  tracking: boolean; completed: string | null;
  trace: null | {reason: string; delta_ms: number | null; gap_reset: boolean; unreliable: number[];
    left: LegTrace | null; right: LegTrace | null; thresholds?: Record<string, number> | null};
  attempt?: Attempt | null;
}
export interface Mark {index: number; label: string; timestamp_ms: number; source: string; session_id?: string | null; sequence?: number | null}
const object = (x: unknown): x is Record<string, unknown> => !!x && typeof x === "object" && !Array.isArray(x);
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
const nullable = (x: unknown) => x === null || finite(x);
const leg = (x: unknown) => x === null || (object(x) &&
  ["before","after","reason"].every(k => typeof x[k] === "string") &&
  ["knee_drop","ankle_lift","support_drop","stance_age_ms"].every(k => finite(x[k])) &&
  nullable(x.knee_angle_deg) && nullable(x.elapsed_ms) && GATES.every(k => typeof x[k] === "boolean"));
export function parseLine(line: string): Frame | null {
  const x: unknown = JSON.parse(line);
  if (!object(x)) throw Error("Invalid record");
  if (x.schema === "bansayo.solo.imu.v1" || x.schema === "bansayo.solo.truth.v1") return null;
  if (x.schema !== "bansayo.solo.pose.v1" || !finite(x.timestamp_ms) ||
      !finite(x.width) || x.width <= 0 || !finite(x.height) || x.height <= 0 ||
      typeof x.source !== "string" || !finite(x.left) || !finite(x.right) ||
      (x.session_id != null && (typeof x.session_id !== "string" || !x.session_id)) ||
      (x.sequence != null && (!finite(x.sequence) || !Number.isSafeInteger(x.sequence) || x.sequence < 0)) ||
      typeof x.left_phase !== "string" || typeof x.right_phase !== "string" ||
      typeof x.tracking !== "boolean" || !(x.completed === null || typeof x.completed === "string") ||
      !Array.isArray(x.landmarks) || x.landmarks.length !== 33 ||
      !x.landmarks.every(p => p === null || (Array.isArray(p) && (p.length === 3 || p.length === 4) && p.every(finite) && finite(p[2]) && p[2] >= 0 && p[2] <= 1)))
    throw Error("Invalid pose record");
  const t = x.trace ?? null;
  if (t !== null && (!object(t) || typeof t.reason !== "string" || !nullable(t.delta_ms) ||
      typeof t.gap_reset !== "boolean" || !Array.isArray(t.unreliable) || !t.unreliable.every(finite) ||
      !leg(t.left) || !leg(t.right) ||
      (t.thresholds != null && (!object(t.thresholds) || !Object.values(t.thresholds).every(finite)))))
    throw Error("Invalid decision trace");
  const a = x.attempt ?? null;
  if (a !== null && (!object(a) || typeof a.leg !== "string" ||
      !ATTEMPT_FEATURES.every(k => k === "straightness" ? nullable(a[k]) : finite(a[k]))))
    throw Error("Invalid attempt");
  return {...x, trace:t, attempt:a} as unknown as Frame;
}
export function decodeLines(lines: string[]) {
  const frames: Frame[] = []; let malformed = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    try { const frame = parseLine(line); if (frame) frames.push(frame); }
    catch { malformed++; }
  }
  return {frames, malformed};
}
export function segmentBreak(previous: Frame, frame: Frame): boolean {
  return previous.source !== frame.source || (previous.session_id ?? null) !== (frame.session_id ?? null) ||
    (previous.sequence != null && frame.sequence != null && frame.sequence !== previous.sequence + 1) ||
    frame.timestamp_ms <= previous.timestamp_ms ||
    frame.trace?.gap_reset === true ||
    (frame.trace?.delta_ms != null && frame.timestamp_ms - previous.timestamp_ms !== frame.trace.delta_ms);
}
export const number = (n: number | null | undefined, digits = 2) => n == null ? "—" : n.toFixed(digits);

/** Missing accepted poses within an identified phone session; not camera sensor frame loss. */
export function missingBetween(previous: Frame | undefined, frame: Frame): number {
  if (!previous || !frame.session_id || previous.session_id !== frame.session_id ||
      previous.source !== frame.source || previous.sequence == null || frame.sequence == null) return 0;
  return Math.max(0, frame.sequence - previous.sequence - 1);
}

/** Phase-1 vocabulary from the martial-arts recognition research; labels pair with sides. */
export const TECHNIQUES = ["Push kick (teep)","Front snap kick","Roundhouse kick","Side kick","Knee strike"] as const;
export const LABEL_WINDOW_MS = 1500;

/**
 * One row per counted attempt for classifier training (Random Forest / gradient boosting on small
 * labelled sets). Each attempt takes the closest manual label within LABEL_WINDOW_MS of its end,
 * in the same session and source; unlabelled attempts keep an empty label.
 */
export function attemptCsv(frames: Frame[], marks: Mark[]): string {
  const head = ["session_id","source","end_timestamp_ms","leg",...ATTEMPT_FEATURES,"label"];
  const rows = frames.filter(f => f.attempt).map(f => {
    const a = f.attempt!;
    const label = marks
      .filter(m => m.source === f.source && (m.session_id ?? null) === (f.session_id ?? null) &&
        Math.abs(m.timestamp_ms - f.timestamp_ms) <= LABEL_WINDOW_MS)
      .sort((x, y) => Math.abs(x.timestamp_ms - f.timestamp_ms) - Math.abs(y.timestamp_ms - f.timestamp_ms))[0]?.label ?? "";
    return [f.session_id ?? "", f.source, f.timestamp_ms, a.leg, ...ATTEMPT_FEATURES.map(k => a[k] ?? ""), label];
  });
  const cell = (v: unknown) => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v);
  return [head, ...rows].map(r => r.map(cell).join(",")).join("\n") + "\n";
}
