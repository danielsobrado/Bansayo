/**
 * Translucent "ghost" avatar (Quaternius UBC, CC0) posed from named body points, so the bones and
 * landmarks read as lines inside a figure. The mapped bone heads follow the displayed points,
 * while the skin profile and untracked twist are illustrative.
 */
import {
  Bone,
  Color,
  Group,
  Matrix4,
  Quaternion,
  ShaderMaterial,
  SkinnedMesh,
  Vector3,
  type Object3D,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import modelUrl from "./assets/ubc-male.glb?url";

/** Returns a body point (segment / landmark name) in world metres, or null when unknown. */
export type PointSource = (name: string) => Vector3 | null;

type Lateral = "hips" | "shoulders";
interface Row {
  bone: string;
  anchor: string;
  /** Our point names: the bone is aimed from the first to the second. */
  target: readonly [string, string];
  /** The rig's bone heads spanning the same direction at rest. */
  rest: readonly [string, string];
  lateral?: Lateral;
  /** Location of an intermediate rig bone along the same reconstructed segment. */
  fraction?: number;
}
const LATERAL: Record<Lateral, { target: readonly [string, string]; rest: readonly [string, string] }> = {
  hips: { target: ["right_thigh", "left_thigh"], rest: ["thigh_r", "thigh_l"] },
  shoulders: { target: ["right_upper_arm", "left_upper_arm"], rest: ["upperarm_r", "upperarm_l"] },
};
/** Parents before children, so each bone is set against its already-posed parent. */
const ROWS: Row[] = [
  { bone: "pelvis", anchor: "pelvis", target: ["pelvis", "spine"], rest: ["pelvis", "spine_01"], lateral: "hips" },
  { bone: "spine_01", anchor: "spine", target: ["spine", "chest"], rest: ["spine_01", "spine_03"], lateral: "hips" },
  { bone: "spine_02", anchor: "spine", target: ["spine", "chest"], rest: ["spine_01", "spine_03"], lateral: "shoulders", fraction: 0.45 },
  { bone: "spine_03", anchor: "chest", target: ["chest", "neck"], rest: ["spine_03", "neck_01"], lateral: "shoulders" },
  { bone: "neck_01", anchor: "neck", target: ["neck", "head"], rest: ["neck_01", "Head"], lateral: "shoulders" },
  { bone: "Head", anchor: "head", target: ["neck", "head"], rest: ["neck_01", "Head"], lateral: "shoulders" },
  ...(["l", "r"] as const).flatMap((s) => {
    const side = s === "l" ? "left" : "right";
    return [
      { bone: `clavicle_${s}`, anchor: `${side}_clavicle`, target: [`${side}_clavicle`, `${side}_upper_arm`], rest: [`clavicle_${s}`, `upperarm_${s}`] },
      { bone: `upperarm_${s}`, anchor: `${side}_upper_arm`, target: [`${side}_upper_arm`, `${side}_forearm`], rest: [`upperarm_${s}`, `lowerarm_${s}`] },
      { bone: `lowerarm_${s}`, anchor: `${side}_forearm`, target: [`${side}_forearm`, `${side}_hand`], rest: [`lowerarm_${s}`, `hand_${s}`] },
      { bone: `thigh_${s}`, anchor: `${side}_thigh`, target: [`${side}_thigh`, `${side}_shin`], rest: [`thigh_${s}`, `calf_${s}`] },
      { bone: `calf_${s}`, anchor: `${side}_shin`, target: [`${side}_shin`, `${side}_foot`], rest: [`calf_${s}`, `foot_${s}`] },
    ] satisfies Row[];
  }),
];

const VERTEX = /* glsl */ `
  #include <common>
  #include <skinning_pars_vertex>
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    #include <beginnormal_vertex>
    #include <skinbase_vertex>
    #include <skinnormal_vertex>
    #include <defaultnormal_vertex>
    #include <begin_vertex>
    #include <skinning_vertex>
    #include <project_vertex>
    vNormal = normalize(transformedNormal);
    vView = normalize(-mvPosition.xyz);
  }`;
const FRAGMENT = /* glsl */ `
  uniform vec3 color;
  uniform float opacity;
  varying vec3 vNormal;
  varying vec3 vView;
  void main() {
    // Fresnel rim: nearly clear in the middle, brighter at the silhouette.
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
    gl_FragColor = vec4(color, opacity * (0.08 + 0.92 * rim));
  }`;

/** Rotation taking the frame (primary, lateral) to the world axes' frame; lateral may be skewed. */
function frame(primary: Vector3, lateral: Vector3 | null, out: Quaternion, m = new Matrix4()): Quaternion {
  if (!lateral) return out.setFromUnitVectors(new Vector3(0, 1, 0), primary);
  const y = primary.clone().normalize();
  const x = lateral.clone().addScaledVector(y, -lateral.dot(y));
  if (x.lengthSq() < 1e-8) return out.setFromUnitVectors(new Vector3(0, 1, 0), y);
  x.normalize();
  const z = new Vector3().crossVectors(x, y);
  return out.setFromRotationMatrix(m.makeBasis(x, y, z));
}

interface Rest {
  bone: Object3D;
  row: Row;
  /** Bone world rotation at rest. */
  world: Quaternion;
  /** Inverse of the rest direction frame. */
  frameInv: Quaternion;
  /** Rest direction and bone orientation in the parent's frame. */
  localDir: Vector3;
  localRotation: Quaternion;
}

export class Avatar {
  readonly root = new Group();
  private readonly material: ShaderMaterial;
  private rest: Rest[] = [];
  private readonly ends: { bone: Object3D; name: string }[] = [];
  private restHeight = 1;
  private disposed = false;
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly lat = new Vector3();
  private readonly q = new Quaternion();
  private readonly parent = new Quaternion();

  constructor(color: Color) {
    this.material = new ShaderMaterial({
      uniforms: { color: { value: color.clone() }, opacity: { value: 0.3 } },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthWrite: false,
    });
    this.root.visible = false;
    new GLTFLoader().load(modelUrl, (gltf) => {
      if (this.disposed) return;
      this.setup(gltf.scene);
    }, undefined, () => {
      // Without the model the bones and landmarks still draw; the ghost is decoration only.
    });
  }

  setColor(color: Color): void {
    (this.material.uniforms.color!.value as Color).copy(color);
  }

  setOpacity(opacity: number): void {
    this.material.uniforms.opacity!.value = opacity;
  }

  /** The mesh needs both ends of every mapped body segment. */
  update(points: PointSource | null): void {
    const pelvisAt = points?.("pelvis");
    const head = points?.("head");
    this.root.visible = false;
    if (!points || !pelvisAt || !head || !this.rest.length || this.material.uniforms.opacity!.value === 0) return;
    const scale = head.distanceTo(pelvisAt) / this.restHeight;
    if (scale < 1e-4 || !Number.isFinite(scale)) return;
    this.root.scale.setScalar(scale);
    this.root.position.copy(pelvisAt);
    for (const r of this.rest) {
      const from = points(r.row.target[0]);
      const to = points(r.row.target[1]);
      const anchor = points(r.row.anchor);
      if (!from || !to || !anchor) return;
      this.a.subVectors(to, from);
      if (this.a.lengthSq() < 1e-8) return;
      this.b.copy(anchor);
      if (r.row.fraction !== undefined) this.b.lerp(to, r.row.fraction);
      const parent = r.bone.parent!;
      r.bone.position.copy(parent.worldToLocal(this.b));
      const lateral = r.row.lateral && LATERAL[r.row.lateral];
      const lFrom = lateral && points(lateral.target[0]);
      const lTo = lateral && points(lateral.target[1]);
      const hasFrame = lFrom && lTo && this.lat.subVectors(lTo, lFrom).cross(this.a).lengthSq() > 1e-8;
      parent.getWorldQuaternion(this.parent);
      if (hasFrame) {
        frame(this.a, this.lat.subVectors(lTo, lFrom), this.q).multiply(r.frameInv).multiply(r.world);
        r.bone.quaternion.copy(this.parent.invert().multiply(this.q));
      } else {
        // Two points give swing. Inherit the parent's twist where no lateral direction is available.
        this.a.applyQuaternion(this.parent.invert()).normalize();
        r.bone.quaternion.copy(this.q.setFromUnitVectors(r.localDir, this.a).multiply(r.localRotation));
      }
    }
    for (const { bone, name } of this.ends) {
      const point = points(name);
      if (!point) return;
      bone.position.copy(bone.parent!.worldToLocal(this.b.copy(point)));
    }
    this.root.visible = true;
  }

  dispose(): void {
    this.disposed = true;
    this.root.removeFromParent();
    this.root.traverse((o) => {
      if (o instanceof SkinnedMesh) o.geometry.dispose();
    });
    this.material.dispose();
  }

  private setup(scene: Group): void {
    scene.traverse((o) => {
      if (o instanceof SkinnedMesh) {
        o.material = this.material;
        o.frustumCulled = false; // posed every frame; the bind-pose bounds would go stale
      }
    });
    this.root.add(scene);
    this.root.updateMatrixWorld(true);
    const at = (name: string) => scene.getObjectByName(name)?.getWorldPosition(new Vector3()) ?? null;
    const pelvis = at("pelvis");
    const head = at("Head");
    if (pelvis && head) this.restHeight = pelvis.distanceTo(head);
    for (const row of ROWS) {
      const bone = scene.getObjectByName(row.bone);
      const from = at(row.rest[0]);
      const to = at(row.rest[1]);
      if (!(bone instanceof Bone) || !from || !to) continue;
      const dir = to.sub(from).normalize();
      const lateral = row.lateral && LATERAL[row.lateral];
      const lFrom = lateral && at(lateral.rest[0]);
      const lTo = lateral && at(lateral.rest[1]);
      const frameInv = frame(dir, lFrom && lTo ? lTo.sub(lFrom) : null, new Quaternion()).invert();
      const localDir = dir.applyQuaternion(bone.parent!.getWorldQuaternion(new Quaternion()).invert());
      this.rest.push({
        bone, row, world: bone.getWorldQuaternion(new Quaternion()), frameInv,
        localDir, localRotation: bone.quaternion.clone(),
      });
    }
    for (const [suffix, side] of [["l", "left"], ["r", "right"]] as const) {
      for (const part of ["hand", "foot"]) {
        const bone = scene.getObjectByName(`${part}_${suffix}`);
        if (bone) this.ends.push({ bone, name: `${side}_${part}` });
      }
    }
  }
}
