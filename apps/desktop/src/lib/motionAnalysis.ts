/**
 * Geometric analysis of the displayed pose: joint angles, kick height, centre of mass and
 * reference-pose deviation. Inputs are body points named like the skeleton segments
 * (`left_thigh` = hip joint, `left_shin` = knee, `left_foot` = ankle, `left_upper_arm` =
 * shoulder, `left_forearm` = elbow, `left_hand` = wrist); world metres, Y up, floor at y = 0.
 * Every result is derived from those points and is null when a point it needs is missing.
 */
import { Vector3 } from "three";

export type Points = (name: string) => Vector3 | null;
export type Side = "left" | "right";

export const ANALYSIS_OVERLAYS = {
  angles: "Joint angles",
  kickHeight: "Kick height",
  velocity: "Limb velocity",
  acceleration: "Acceleration",
  trajectories: "Trajectories",
  symmetry: "Left/right symmetry",
  reference: "Reference posture",
  centerOfMass: "Centre of mass",
} as const;
export type AnalysisOverlay = keyof typeof ANALYSIS_OVERLAYS;
export type OverlaySet = Readonly<Record<AnalysisOverlay, boolean>>;
export const NO_OVERLAYS: OverlaySet = Object.fromEntries(
  Object.keys(ANALYSIS_OVERLAYS).map((k) => [k, false]),
) as Record<AnalysisOverlay, boolean>;

/** Body lines, parent to child, for drawing a reference pose. */
export const BODY_EDGES: readonly (readonly [string, string])[] = [
  ["pelvis", "spine"], ["spine", "chest"], ["chest", "neck"], ["neck", "head"],
  ...(["left", "right"] as const).flatMap((s) => [
    ["chest", `${s}_clavicle`], [`${s}_clavicle`, `${s}_upper_arm`],
    [`${s}_upper_arm`, `${s}_forearm`], [`${s}_forearm`, `${s}_hand`],
    ["pelvis", `${s}_thigh`], [`${s}_thigh`, `${s}_shin`], [`${s}_shin`, `${s}_foot`],
  ] as const),
];
/** End points whose motion is tracked for velocity, acceleration and trajectories. */
export const EXTREMITIES = ["left_hand", "right_hand", "left_foot", "right_foot"] as const;

export type JointName = "hip" | "knee" | "shoulder" | "elbow";
/** For each joint: vertex point and the two points whose rays form the angle (trunk-relative for hip/shoulder). */
export function jointRays(joint: JointName, side: Side): readonly [string, string, string] {
  const s = side;
  switch (joint) {
    case "knee": return [`${s}_shin`, `${s}_thigh`, `${s}_foot`];
    case "elbow": return [`${s}_forearm`, `${s}_upper_arm`, `${s}_hand`];
    case "hip": return [`${s}_thigh`, "", `${s}_shin`];
    case "shoulder": return [`${s}_upper_arm`, "", `${s}_forearm`];
  }
}

/** Unit vector pointing down the trunk (chest/neck towards pelvis), or null. */
function trunkDown(p: Points): Vector3 | null {
  const pelvis = p("pelvis");
  const top = p("neck") ?? p("chest");
  if (!pelvis || !top) return null;
  const d = pelvis.clone().sub(top);
  return d.lengthSq() > 1e-8 ? d.normalize() : null;
}

/**
 * Knee and elbow: flexion, 0° straight. Hip and shoulder: angle between the limb and the trunk
 * axis, 0° hanging along the body, 90° raised level (direction-free: flexion, abduction or a mix).
 * Returns degrees plus the vertex and the two ray directions for drawing an arc.
 */
export function jointAngle(p: Points, joint: JointName, side: Side):
  { degrees: number; vertex: Vector3; a: Vector3; b: Vector3 } | null {
  const [v, from, to] = jointRays(joint, side);
  const vertex = p(v);
  const end = p(to);
  if (!vertex || !end) return null;
  const b = end.clone().sub(vertex);
  let a: Vector3;
  if (from) {
    const start = p(from);
    if (!start) return null;
    a = start.clone().sub(vertex);
  } else {
    const down = trunkDown(p);
    if (!down) return null;
    a = down;
  }
  if (a.lengthSq() < 1e-8 || b.lengthSq() < 1e-8) return null;
  a.normalize();
  b.normalize();
  const between = (Math.acos(Math.min(1, Math.max(-1, a.dot(b)))) * 180) / Math.PI;
  // Hinge joints report flexion from straight; trunk-relative joints report the raw angle.
  return { degrees: from ? 180 - between : between, vertex, a, b };
}

/** Ankle height above the floor for each side, metres. */
export function kickHeight(p: Points, side: Side): number | null {
  const ankle = p(`${side}_foot`);
  return ankle ? Math.max(0, ankle.y) : null;
}

/**
 * de Leva (1996) segment mass fractions and centre-of-mass positions along the segment (from the
 * proximal point). Hands, feet and head use their single point.
 * shortcut: adult male table and joint-centre points only; upgrade with subject sex/mass and
 * segment end points (toes, finger tips, head top) once the skeleton reports them.
 */
const SEGMENTS: readonly { from: string; to: string | null; mass: number; at: number }[] = [
  { from: "head", to: null, mass: 0.0694, at: 0 },
  { from: "pelvis", to: "neck", mass: 0.4346, at: 0.5 },
  ...(["left", "right"] as const).flatMap((s) => [
    { from: `${s}_upper_arm`, to: `${s}_forearm`, mass: 0.0271, at: 0.5772 },
    { from: `${s}_forearm`, to: `${s}_hand`, mass: 0.0162, at: 0.4574 },
    { from: `${s}_hand`, to: null, mass: 0.0061, at: 0 },
    { from: `${s}_thigh`, to: `${s}_shin`, mass: 0.1416, at: 0.4095 },
    { from: `${s}_shin`, to: `${s}_foot`, mass: 0.0433, at: 0.4459 },
    { from: `${s}_foot`, to: null, mass: 0.0137, at: 0 },
  ]),
];

/** Whole-body centre of mass; null unless every segment point is present (no partial guess). */
export function centerOfMass(p: Points, out = new Vector3()): Vector3 | null {
  out.set(0, 0, 0);
  let total = 0;
  const tmp = new Vector3();
  for (const s of SEGMENTS) {
    const from = p(s.from);
    const to = s.to ? p(s.to) : from;
    if (!from || !to) return null;
    tmp.copy(from).lerp(to, s.at);
    out.addScaledVector(tmp, s.mass);
    total += s.mass;
  }
  return out.divideScalar(total);
}

/** Heading of the hip line about the vertical axis, radians; null without both hips. */
export function hipHeading(p: Points): number | null {
  const l = p("left_thigh");
  const r = p("right_thigh");
  if (!l || !r) return null;
  return Math.atan2(l.z - r.z, l.x - r.x);
}

export interface ReferencePose {
  /** Points relative to the pelvis. */
  points: Map<string, Vector3>;
  heading: number;
}

export function captureReference(p: Points): ReferencePose | null {
  const pelvis = p("pelvis");
  const heading = hipHeading(p);
  if (!pelvis || heading === null) return null;
  const points = new Map<string, Vector3>();
  for (const name of new Set(BODY_EDGES.flat())) {
    const q = p(name);
    if (q) points.set(name, q.clone().sub(pelvis));
  }
  return { points, heading };
}

/** The reference posed at the current pelvis and turned to the current hip heading. */
export function alignReference(ref: ReferencePose, p: Points): Map<string, Vector3> | null {
  const pelvis = p("pelvis");
  const heading = hipHeading(p);
  if (!pelvis || heading === null) return null;
  const turn = ref.heading - heading; // rotation about +Y that takes the reference heading to the current
  const c = Math.cos(turn);
  const s = Math.sin(turn);
  const out = new Map<string, Vector3>();
  for (const [name, q] of ref.points)
    out.set(name, new Vector3(q.x * c + q.z * s, q.y, -q.x * s + q.z * c).add(pelvis));
  return out;
}

/** Mean and worst point distance from the aligned reference, metres. */
export function referenceDeviation(aligned: Map<string, Vector3>, p: Points):
  { mean: number; worst: string; worstDistance: number } | null {
  let sum = 0;
  let n = 0;
  let worst = "";
  let worstDistance = 0;
  for (const [name, q] of aligned) {
    if (name === "pelvis") continue;
    const now = p(name);
    if (!now) continue;
    const d = now.distanceTo(q);
    sum += d;
    n++;
    if (d > worstDistance) [worst, worstDistance] = [name, d];
  }
  return n ? { mean: sum / n, worst, worstDistance } : null;
}
