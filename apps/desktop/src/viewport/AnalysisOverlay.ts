/**
 * Movement-analysis overlays drawn over the pose: joint-angle arcs, kick height, limb velocity
 * and acceleration arrows, extremity trajectories, left/right symmetry, reference-posture
 * deviation and a centre-of-mass estimate. Each is toggled on its own. All values are derived
 * from the displayed body points (see lib/motionAnalysis) and are skipped when a point is missing.
 */
import {
  ArrowHelper,
  BufferGeometry,
  Color,
  Float32BufferAttribute,
  Group,
  Line,
  LineBasicMaterial,
  LineDashedMaterial,
  Mesh,
  MeshBasicMaterial,
  RingGeometry,
  SphereGeometry,
  Vector3,
  type Camera,
  type InterleavedBufferAttribute,
  type Scene,
  type Material,
} from "three";
import { CSS2DObject, CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { LineMaterial } from "three/addons/lines/LineMaterial.js";
import { LineSegments2 } from "three/addons/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/addons/lines/LineSegmentsGeometry.js";

import { RENDER, VIZ } from "../styles/tokens";
import { MotionRibbon } from "./MotionRibbon";
import { appendTrailSample, type TrailSample } from "./visualization";
import {
  alignReference, BODY_EDGES, captureReference, centerOfMass, EXTREMITIES, jointAngle,
  kickHeight, NO_OVERLAYS, referenceDeviation,
  type JointName, type OverlaySet, type Points, type ReferencePose, type Side,
} from "../lib/motionAnalysis";

/** Overlay hues, also shown as legend swatches next to the toggles. */
export const OVERLAY_COLORS = {
  angles: VIZ.annotation,
  kickHeight: VIZ.annotation,
  centerOfMass: VIZ.annotation,
  velocity: VIZ.velocity,
  acceleration: VIZ.acceleration,
  reference: VIZ.reference,
} as const;

const JOINTS: readonly JointName[] = ["hip", "knee", "shoulder", "elbow"];
const SIDES: readonly Side[] = ["left", "right"];
const ARC_STEPS = 16;
const ARC_RADIUS = 0.09;
const TRAIL_SECONDS = RENDER.trailSeconds;
/** Buffer size: the High profile's sample count, plus the newest sample. */
const TRAIL_CAPACITY = 241;
const STALE_SECONDS = 0.25;
const MAX_TRACK_JUMP_M = 0.35;
const MAX_TRACK_JUMP_SPEED = 25;
const MIN_SPEED = 0.15; // m/s; below this the arrow is noise
const MIN_ACCEL = 2; // m/s²
const HUD_INTERVAL_MS = 150;

const label = (cls = "") => {
  const el = document.createElement("span");
  el.className = `analysis-label ${cls}`;
  return new CSS2DObject(el);
};
const setText = (o: CSS2DObject, text: string) => {
  if (o.element.textContent !== text) o.element.textContent = text;
};
const human = (name: string) => name.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

interface Arc { line: Line; text: CSS2DObject }
interface Track {
  name: string;
  last: Vector3 | null;
  lastAt: number;
  vel: Vector3;
  acc: Vector3;
  history: TrailSample[];
  trail: MotionRibbon;
  velArrow: ArrowHelper;
  accArrow: ArrowHelper;
}

export class AnalysisOverlay {
  readonly root = new Group();
  private overlays: OverlaySet = NO_OVERLAYS;
  private overAvatar = false;
  private readonly labels = new CSS2DRenderer();
  private readonly hud = document.createElement("div");
  private hudAt = 0;
  private readonly groups: Record<keyof OverlaySet, Group>;
  private readonly arcs = new Map<string, Arc>();
  private readonly arcMaterial = new LineBasicMaterial({ color: OVERLAY_COLORS.angles });
  private readonly dashed = new LineDashedMaterial({ color: OVERLAY_COLORS.kickHeight, dashSize: 0.04, gapSize: 0.03 });
  private readonly kickLine: Line;
  private readonly kickText = label("analysis-label-strong");
  private readonly com: Group;
  private readonly comLine: Line;
  private readonly comText = label();
  private readonly speedText = label();
  private readonly tracks: Track[];
  private sampleTime: number | null = null;
  private refreshTracks = true;
  /** Ghost of the reference posture: screen-width lines at the ghost opacity. */
  private readonly referenceLines: LineSegments2;
  private readonly referencePositions = new Float32Array(BODY_EDGES.length * 6);
  private reference: ReferencePose | null = null;
  /** Minimum time between stored trail samples, from the quality profile's trail-samples. */
  private trailSpacing = TRAIL_SECONDS / 120;
  private readonly owned: { geometry: BufferGeometry; material?: Material }[] = [];

  constructor(private readonly host: HTMLElement, referenceColor: Color) {
    const make = () => {
      const g = new Group();
      g.visible = false;
      this.root.add(g);
      return g;
    };
    this.groups = Object.fromEntries(Object.keys(NO_OVERLAYS).map((k) => [k, make()])) as Record<keyof OverlaySet, Group>;

    for (const joint of JOINTS)
      for (const side of SIDES) {
        const geometry = new BufferGeometry();
        geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array((ARC_STEPS + 3) * 3), 3));
        const line = new Line(geometry, this.arcMaterial);
        const text = label();
        this.groups.angles.add(line, text);
        this.arcs.set(`${side}_${joint}`, { line, text });
        this.owned.push({ geometry });
      }

    this.kickLine = this.segment(this.dashed);
    this.groups.kickHeight.add(this.kickLine, this.kickText);

    this.com = new Group();
    const dot = new Mesh(new SphereGeometry(0.022, 16, 12), new MeshBasicMaterial({ color: OVERLAY_COLORS.centerOfMass }));
    const ring = new Mesh(new RingGeometry(0.035, 0.05, 32), new MeshBasicMaterial({ color: OVERLAY_COLORS.centerOfMass, transparent: true, opacity: 0.8 }));
    ring.rotation.x = -Math.PI / 2;
    ring.name = "floor";
    this.owned.push({ geometry: dot.geometry, material: dot.material }, { geometry: ring.geometry, material: ring.material });
    this.com.add(dot, ring);
    this.comLine = this.segment(this.dashed);
    setText(this.comText, "CoM");
    this.groups.centerOfMass.add(this.com, this.comLine, this.comText);

    this.tracks = EXTREMITIES.map((name) => {
      const trail = new MotionRibbon(TRAIL_CAPACITY);
      trail.name = name;
      this.owned.push({ geometry: trail.geometry, material: trail.material });
      const velArrow = new ArrowHelper(new Vector3(0, 1, 0), new Vector3(), 0.1, OVERLAY_COLORS.velocity, 0.05, 0.03);
      const accArrow = new ArrowHelper(new Vector3(0, 1, 0), new Vector3(), 0.1, OVERLAY_COLORS.acceleration, 0.05, 0.03);
      this.groups.trajectories.add(trail);
      this.groups.velocity.add(velArrow);
      this.groups.acceleration.add(accArrow);
      return { name, last: null, lastAt: 0, vel: new Vector3(), acc: new Vector3(), history: [], trail, velArrow, accArrow };
    });
    this.groups.velocity.add(this.speedText);

    const refGeometry = new LineSegmentsGeometry().setPositions(this.referencePositions);
    const refMaterial = new LineMaterial({
      color: referenceColor, linewidth: 3, transparent: true, opacity: RENDER.ghostOpacity, depthWrite: false,
    });
    this.referenceLines = new LineSegments2(refGeometry, refMaterial);
    this.referenceLines.frustumCulled = false;
    this.owned.push({ geometry: refGeometry, material: refMaterial });
    this.groups.reference.add(this.referenceLines);

    this.labels.domElement.className = "analysis-labels";
    this.hud.className = "analysis-hud";
    this.hud.hidden = true;
    host.append(this.labels.domElement, this.hud);
  }

  set(overlays: OverlaySet): void {
    this.overlays = overlays;
    this.refreshTracks = true;
    for (const [k, g] of Object.entries(this.groups)) g.visible = overlays[k as keyof OverlaySet];
    // Labels of hidden groups are display:none already (CSS2DRenderer); the HUD refreshes next frame.
    this.hudAt = 0;
  }

  /** Stores the current pose as the reference; false when the pose lacks a pelvis and hips. */
  captureReference(points: Points | null): boolean {
    this.reference = points && captureReference(points);
    return this.reference !== null;
  }

  /** Samples kept across the trail window (quality profile); faster input is thinned, not cut short. */
  setTrailSamples(samples: number): void {
    this.trailSpacing = TRAIL_SECONDS / Math.max(1, Math.min(samples, TRAIL_CAPACITY - 1));
  }

  setSize(width: number, height: number): void {
    this.labels.setSize(width, height);
    for (const track of this.tracks) track.trail.setSize(width, height);
  }

  setReferenceColor(color: Color): void {
    this.referenceLines.material.color.copy(color);
  }

  resetMotion(): void {
    for (const track of this.tracks) this.track(track, null, 0);
    this.sampleTime = null;
    this.refreshTracks = true;
  }

  setOverAvatar(visible: boolean): void {
    if (visible === this.overAvatar) return;
    this.overAvatar = visible;
    // Arcs and markers originate at joint centers inside the body.
    this.root.traverse((node) => {
      if (node instanceof Line || node instanceof Mesh) {
        (node.material as Material).depthTest = !visible;
        node.renderOrder = visible ? 1 : 0;
      }
    });
  }

  /** Updates every enabled overlay from `points` (null hides them all). Call before rendering. */
  update(points: Points | null, now: number, sampleTime: number | null, motionPoints = points): void {
    this.root.visible = points !== null;
    const o = this.overlays;
    const time = motionPoints ? sampleTime : null;
    // Integrate at the pose cadence, including while hidden, so playback rate and render FPS
    // do not change the speed estimate or create duplicate points in the ribbon.
    if (time !== this.sampleTime) {
      for (const track of this.tracks) {
        this.track(track, time === null ? null : motionPoints?.(track.name) ?? null, time ?? 0);
      }
      this.sampleTime = time;
      this.refreshTracks = true;
    }
    if (!points) {
      this.hud.hidden = true;
      return;
    }
    if (o.angles) this.updateAngles(points);
    if (o.kickHeight) this.updateKick(points);
    if (o.centerOfMass) this.updateCom(points);
    if (this.refreshTracks && (o.velocity || o.acceleration || o.trajectories)) {
      this.updateTracks(time ?? 0);
      this.refreshTracks = false;
    }
    let deviation: string | null = null;
    if (o.reference) deviation = this.updateReference(points);
    if (now - this.hudAt >= HUD_INTERVAL_MS) {
      this.hudAt = now;
      this.updateHud(points, deviation);
    }
  }

  render(scene: Scene, camera: Camera): void {
    this.labels.render(scene, camera);
  }

  dispose(): void {
    for (const { geometry, material } of this.owned) {
      geometry.dispose();
      material?.dispose();
    }
    for (const track of this.tracks) {
      track.velArrow.dispose();
      track.accArrow.dispose();
    }
    this.arcMaterial.dispose();
    this.dashed.dispose();
    this.root.removeFromParent();
    this.labels.domElement.remove();
    this.hud.remove();
  }

  private segment(material: Material): Line {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(new Float32Array(6), 3));
    this.owned.push({ geometry });
    const line = new Line(geometry, material);
    line.frustumCulled = false;
    return line;
  }

  private setSegment(line: Line, a: Vector3, b: Vector3): void {
    const pos = line.geometry.getAttribute("position") as Float32BufferAttribute;
    pos.setXYZ(0, a.x, a.y, a.z);
    pos.setXYZ(1, b.x, b.y, b.z);
    pos.needsUpdate = true;
    line.computeLineDistances();
  }

  private updateAngles(points: Points): void {
    for (const joint of JOINTS)
      for (const side of SIDES) {
        const arc = this.arcs.get(`${side}_${joint}`)!;
        const angle = jointAngle(points, joint, side);
        const theta = angle && Math.acos(Math.min(1, Math.max(-1, angle.a.dot(angle.b))));
        const visible = !!angle && theta !== null && Math.sin(theta) > 1e-3;
        arc.line.visible = arc.text.visible = visible;
        if (!visible) continue;
        // Arc from ray a to ray b around the vertex, closed back to the vertex at both ends.
        const pos = arc.line.geometry.getAttribute("position") as Float32BufferAttribute;
        const { vertex, a, b } = angle;
        const s = Math.sin(theta);
        const d = new Vector3();
        pos.setXYZ(0, vertex.x, vertex.y, vertex.z);
        for (let i = 0; i <= ARC_STEPS; i++) {
          const f = i / ARC_STEPS;
          d.copy(a).multiplyScalar(Math.sin((1 - f) * theta) / s).addScaledVector(b, Math.sin(f * theta) / s);
          pos.setXYZ(i + 1, vertex.x + d.x * ARC_RADIUS, vertex.y + d.y * ARC_RADIUS, vertex.z + d.z * ARC_RADIUS);
        }
        pos.setXYZ(ARC_STEPS + 2, vertex.x, vertex.y, vertex.z);
        pos.needsUpdate = true;
        const mid = a.clone().add(b);
        if (mid.lengthSq() < 1e-6) mid.copy(a);
        arc.text.position.copy(vertex).addScaledVector(mid.normalize(), ARC_RADIUS + 0.06);
        setText(arc.text, `${Math.round(angle.degrees)}°`);
      }
  }

  private updateKick(points: Points): void {
    // Only the higher ankle: the kicking (or lifted) leg; the standing foot adds clutter.
    const heights = SIDES.map((side) => ({ side, h: kickHeight(points, side) }))
      .filter((x): x is { side: Side; h: number } => x.h !== null);
    const top = heights.sort((x, y) => y.h - x.h)[0];
    const ankle = top && points(`${top.side}_foot`);
    this.kickLine.visible = this.kickText.visible = !!ankle;
    if (!top || !ankle) return;
    const floor = new Vector3(ankle.x, 0, ankle.z);
    this.setSegment(this.kickLine, ankle, floor);
    this.kickText.position.copy(ankle).lerp(floor, 0.5);
    setText(this.kickText, `${top.side === "left" ? "L" : "R"} kick ${top.h.toFixed(2)} m`);
  }

  private updateCom(points: Points): void {
    const com = centerOfMass(points);
    this.com.visible = this.comLine.visible = this.comText.visible = !!com;
    if (!com) return;
    this.com.children[0]!.position.copy(com);
    this.com.getObjectByName("floor")!.position.set(com.x, 0.002, com.z);
    this.setSegment(this.comLine, com, new Vector3(com.x, 0, com.z));
    this.comText.position.copy(com).add(new Vector3(0, 0.07, 0));
  }

  private track(track: Track, p: Vector3 | null, t: number): void {
    if (!p) {
      track.last = null;
      track.history.length = 0;
      return;
    }
    const dt = t - track.lastAt;
    const distance = track.last?.distanceTo(p) ?? 0;
    // A source reset can snap a limb to its rest position within one frame.
    const jumped = distance > MAX_TRACK_JUMP_M && distance > MAX_TRACK_JUMP_SPEED * dt;
    let speed = 0;
    if (track.last && dt > 1e-3 && dt < STALE_SECONDS && !jumped) {
      const prev = track.vel.clone();
      const raw = p.clone().sub(track.last).divideScalar(dt);
      speed = raw.length();
      track.vel.lerp(raw, 0.35);
      track.acc.lerp(track.vel.clone().sub(prev).divideScalar(dt), 0.25);
    } else {
      track.vel.set(0, 0, 0);
      track.acc.set(0, 0, 0);
      track.history.length = 0;
    }
    track.last = (track.last ?? new Vector3()).copy(p);
    track.lastAt = t;
    while (track.history.length && t - track.history[0]!.t > TRAIL_SECONDS) track.history.shift();
    const head = track.history.at(-1);
    if (!head || head.p.distanceToSquared(p) > 1e-10) {
      appendTrailSample(track.history, p, t, speed, this.trailSpacing, TRAIL_CAPACITY);
    }
  }

  private updateTracks(t: number): void {
    let fastest: Track | null = null;
    for (const track of this.tracks) {
      if (this.overlays.trajectories) track.trail.update(track.history, t);

      const at = track.last;
      const speed = track.vel.length();
      track.velArrow.visible = !!at && speed >= MIN_SPEED;
      if (at && track.velArrow.visible) {
        track.velArrow.position.copy(at);
        track.velArrow.setDirection(track.vel.clone().normalize());
        track.velArrow.setLength(Math.min(0.8, speed * 0.12), 0.05, 0.03);
        if (!fastest || speed > fastest.vel.length()) fastest = track;
      }
      const accel = track.acc.length();
      track.accArrow.visible = !!at && accel >= MIN_ACCEL;
      if (at && track.accArrow.visible) {
        track.accArrow.position.copy(at);
        track.accArrow.setDirection(track.acc.clone().normalize());
        track.accArrow.setLength(Math.min(0.6, accel * 0.01), 0.05, 0.03);
      }
    }
    this.speedText.visible = !!fastest;
    if (fastest?.last) {
      this.speedText.position.copy(fastest.last).addScaledVector(fastest.vel.clone().normalize(), Math.min(0.8, fastest.vel.length() * 0.12) + 0.06);
      setText(this.speedText, `${fastest.vel.length().toFixed(1)} m/s`);
    }
  }

  private updateReference(points: Points): string | null {
    const aligned = this.reference && alignReference(this.reference, points);
    this.referenceLines.visible = !!aligned;
    if (!aligned) return this.reference ? null : "No reference — use Set reference";
    const pos = this.referencePositions;
    let n = 0;
    for (const [a, b] of BODY_EDGES) {
      const pa = aligned.get(a);
      const pb = aligned.get(b);
      if (!pa || !pb) continue;
      pos.set([pa.x, pa.y, pa.z, pb.x, pb.y, pb.z], n * 6);
      n++;
    }
    const geometry = this.referenceLines.geometry;
    geometry.instanceCount = n;
    (geometry.getAttribute("instanceStart") as InterleavedBufferAttribute).data.needsUpdate = true;
    const dev = referenceDeviation(aligned, points);
    return dev
      ? `Reference Δ ${(dev.mean * 100).toFixed(0)} cm mean · ${human(dev.worst)} ${(dev.worstDistance * 100).toFixed(0)} cm`
      : null;
  }

  private updateHud(points: Points, deviation: string | null): void {
    const rows: string[] = [];
    if (this.overlays.symmetry)
      for (const joint of JOINTS) {
        const l = jointAngle(points, joint, "left")?.degrees;
        const r = jointAngle(points, joint, "right")?.degrees;
        if (l === undefined || r === undefined) continue;
        rows.push(`${human(joint)}  L ${Math.round(l)}° · R ${Math.round(r)}° · Δ ${Math.round(Math.abs(l - r))}°`);
      }
    if (deviation) rows.push(deviation);
    this.hud.hidden = rows.length === 0;
    const text = rows.join("\n");
    if (this.hud.textContent !== text) this.hud.textContent = text;
  }
}
