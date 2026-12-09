import {
  BufferAttribute, BufferGeometry, Color, DoubleSide, DynamicDrawUsage, Mesh, ShaderMaterial, Vector2,
} from "three";
import { VIZ } from "../styles/tokens";
import { trailAlpha, type TrailSample } from "./visualization";

export const TRAIL_SPEED = { slow: VIZ.velocity, fast: VIZ.trailFast, maxMps: 4 } as const;

const vertexShader = /* glsl */ `
  attribute vec3 previousPoint;
  attribute vec3 nextPoint;
  attribute float edge;
  attribute vec2 trailStyle;
  uniform vec2 resolution;
  varying float across;
  varying vec2 style;

  vec2 pixelDelta(vec4 neighbor, vec2 center) {
    if (neighbor.w <= 0.0) return vec2(0.0);
    return (neighbor.xy / max(neighbor.w, 0.001) - center) * resolution;
  }

  void main() {
    mat4 project = projectionMatrix * modelViewMatrix;
    vec4 clip = project * vec4(position, 1.0);
    vec2 center = clip.xy / max(clip.w, 0.001);
    vec2 incoming = -pixelDelta(project * vec4(previousPoint, 1.0), center);
    vec2 outgoing = pixelDelta(project * vec4(nextPoint, 1.0), center);
    vec2 tangent = incoming + outgoing;
    // At a reversal, the incoming and outgoing directions can cancel.
    if (dot(tangent, tangent) < 0.01) tangent = dot(incoming, incoming) > dot(outgoing, outgoing) ? incoming : outgoing;
    vec2 normal = vec2(-tangent.y, tangent.x) * inversesqrt(max(dot(tangent, tangent), 0.0001));
    clip.xy += edge * normal * 6.0 / resolution * clip.w;
    gl_Position = clip;
    across = edge;
    style = trailStyle;
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 slowColor;
  uniform vec3 fastColor;
  varying float across;
  varying vec2 style;

  void main() {
    float edgeFade = 1.0 - smoothstep(1.0 - clamp(fwidth(across), 0.001, 0.8), 1.0, abs(across));
    gl_FragColor = vec4(mix(slowColor, fastColor, style.x), style.y * edgeFade);
    #include <colorspace_fragment>
  }
`;

/** A continuous strip with two vertices per sample and a constant CSS pixel width. */
export class MotionRibbon extends Mesh<BufferGeometry, ShaderMaterial> {
  private readonly positions: BufferAttribute;
  private readonly previous: BufferAttribute;
  private readonly next: BufferAttribute;
  private readonly styles: BufferAttribute;

  constructor(capacity: number) {
    const geometry = new BufferGeometry();
    const material = new ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: {
        resolution: { value: new Vector2(1, 1) },
        slowColor: { value: new Color(TRAIL_SPEED.slow) },
        fastColor: { value: new Color(TRAIL_SPEED.fast) },
      },
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      forceSinglePass: true,
    });
    super(geometry, material);
    const attribute = (name: string, width: number) => {
      const buffer = new BufferAttribute(new Float32Array(capacity * 2 * width), width).setUsage(DynamicDrawUsage);
      geometry.setAttribute(name, buffer);
      return buffer;
    };
    this.positions = attribute("position", 3);
    this.previous = attribute("previousPoint", 3);
    this.next = attribute("nextPoint", 3);
    this.styles = attribute("trailStyle", 2);
    const edges = new Float32Array(capacity * 2);
    const indices: number[] = [];
    for (let i = 0; i < edges.length; i += 2) {
      edges[i] = -1;
      edges[i + 1] = 1;
      if (i + 2 < edges.length) indices.push(i, i + 1, i + 2, i + 1, i + 3, i + 2);
    }
    geometry.setAttribute("edge", new BufferAttribute(edges, 1));
    geometry.setIndex(indices);
    geometry.setDrawRange(0, 0);
    this.visible = false;
    this.frustumCulled = false;
  }

  setSize(width: number, height: number): void {
    (this.material.uniforms.resolution!.value as Vector2).set(width, height);
  }

  update(history: readonly TrailSample[], time: number): void {
    const count = history.length;
    this.visible = count >= 2;
    if (!this.visible) return;
    for (let i = 0; i < count; i++) {
      const { p, speed, t } = history[i]!;
      const previous = history[i - 1]?.p ?? p;
      const next = history[i + 1]?.p ?? p;
      const fraction = Math.min(speed / TRAIL_SPEED.maxMps, 1);
      const alpha = trailAlpha(time - t);
      for (let vertex = i * 2; vertex < i * 2 + 2; vertex++) {
        this.positions.setXYZ(vertex, p.x, p.y, p.z);
        this.previous.setXYZ(vertex, previous.x, previous.y, previous.z);
        this.next.setXYZ(vertex, next.x, next.y, next.z);
        this.styles.setXY(vertex, fraction, alpha);
      }
    }
    for (const buffer of [this.positions, this.previous, this.next, this.styles]) {
      buffer.clearUpdateRanges();
      buffer.addUpdateRange(0, count * 2 * buffer.itemSize);
      buffer.needsUpdate = true;
    }
    this.geometry.setDrawRange(0, (count - 1) * 6);
  }
}
