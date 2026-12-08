import { Color, DoubleSide, Mesh, PlaneGeometry, ShaderMaterial, Vector2 } from "three";
import { RENDER, VIZ } from "../styles/tokens";

/** Minor and major line spacing, metres (the engine's world unit). */
export const GRID_MINOR_M = 0.25;
export const GRID_MAJOR_M = 1;

const vertexShader = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}`;

// Screen-space anti-aliased lines (fwidth), so they stay one pixel wide at any distance; minor
// lines fade out before they crowd together, and everything fades with distance from the camera.
const fragmentShader = /* glsl */ `
uniform vec3 uLine;
uniform vec3 uAxisX;
uniform vec3 uAxisZ;
uniform float uMinorOpacity;
uniform float uMajorOpacity;
uniform vec2 uFade;
uniform float uMinor;
uniform float uMajor;
varying vec3 vWorld;

float lines(vec2 p, float spacing, float width) {
  vec2 c = p / spacing;
  vec2 g = abs(fract(c - 0.5) - 0.5) / fwidth(c);
  return 1.0 - min(min(g.x, g.y) / width, 1.0);
}
float axis(float v, float width) {
  return 1.0 - min(abs(v) / (fwidth(v) * width), 1.0);
}
void main() {
  vec2 p = vWorld.xz;
  vec2 density = fwidth(p / uMinor);
  float minor = lines(p, uMinor, 1.0) * uMinorOpacity * (1.0 - smoothstep(0.25, 0.5, max(density.x, density.y)));
  float major = lines(p, uMajor, 1.4) * uMajorOpacity;
  float ax = axis(vWorld.z, 1.6);
  float az = axis(vWorld.x, 1.6);
  vec3 color = uLine;
  float alpha = max(minor, major);
  color = mix(color, uAxisX, ax);
  alpha = max(alpha, ax * 0.85);
  color = mix(color, uAxisZ, az * (1.0 - ax));
  alpha = max(alpha, az * 0.85);
  alpha *= 1.0 - smoothstep(uFade.x, uFade.y, distance(cameraPosition.xz, p));
  if (alpha < 0.004) discard;
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
}`;

/**
 * Procedural floor grid in metres: minor 25 cm and major 1 m lines, red X and green depth axes,
 * faded with distance. One quad and one shader, replacing the line-geometry GridHelper.
 */
export class FloorGrid {
  readonly root: Mesh<PlaneGeometry, ShaderMaterial>;

  constructor(line: Color) {
    const size = RENDER.gridFadeEnd * 2;
    const geometry = new PlaneGeometry(size, size).rotateX(-Math.PI / 2);
    const material = new ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      side: DoubleSide,
      uniforms: {
        uLine: { value: line.clone() },
        uAxisX: { value: new Color(VIZ.axisX) },
        uAxisZ: { value: new Color(VIZ.axisY) },
        uMinorOpacity: { value: RENDER.gridMinorOpacity },
        uMajorOpacity: { value: RENDER.gridMajorOpacity },
        uFade: { value: new Vector2(RENDER.gridFadeStart, RENDER.gridFadeEnd) },
        uMinor: { value: GRID_MINOR_M },
        uMajor: { value: GRID_MAJOR_M },
      },
    });
    this.root = new Mesh(geometry, material);
    this.root.renderOrder = -1;
    this.root.name = "floor-grid";
  }

  setColor(line: Color): void {
    (this.root.material.uniforms.uLine!.value as Color).copy(line);
  }

  dispose(): void {
    this.root.geometry.dispose();
    this.root.material.dispose();
  }
}
