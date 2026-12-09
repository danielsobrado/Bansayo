import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Color, Vector3, type ShaderMaterial, type SkinnedMesh } from "three";
import { GLTFLoader, type GLTF } from "three/addons/loaders/GLTFLoader.js";
import { expect, it, vi } from "vitest";
import { Avatar } from "./Avatar";

function loadAsset(): Promise<GLTF> {
  const bytes = readFileSync(resolve(import.meta.dirname, "assets/ubc-male.glb"));
  return new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, "");
}

it("anchors the mesh to reconstructed joint origins and hides it when a required endpoint is missing", async () => {
  const asset = await loadAsset();
  const load = vi.spyOn(GLTFLoader.prototype, "load").mockImplementation((_url, onLoad) => onLoad(asset));
  const avatar = new Avatar(new Color());
  try {
    const points = new Map<string, Vector3>([
      ["pelvis", new Vector3(0.1, 1.1, 0.2)],
      ["spine", new Vector3(0.12, 1.27, 0.23)],
      ["chest", new Vector3(0.13, 1.52, 0.23)],
      ["neck", new Vector3(0.14, 1.65, 0.23)],
      ["head", new Vector3(0.11, 1.77, 0.24)],
    ]);
    for (const [side, x] of [["left", 1], ["right", -1]] as const) {
      for (const [name, position] of Object.entries({
        clavicle: new Vector3(x * 0.14, 1.59, 0.25),
        upper_arm: new Vector3(x * 0.26, 1.55, 0.25),
        forearm: new Vector3(x * 0.34, 1.29, 0.29),
        hand: new Vector3(x * 0.37, 1.32, 0.52),
        thigh: new Vector3(x * 0.17, 1.05, 0.2),
        shin: new Vector3(x * 0.17, 0.74, 0.43),
        foot: new Vector3(x * 0.21, 0.37, 0.58),
      })) points.set(`${side}_${name}`, position);
    }
    const source = vi.fn((name: string) => points.get(name) ?? null);
    let sample = {};
    const draw = () => avatar.update(source, sample);
    const check = () => {
      expect(avatar.root.visible).toBe(true);
      for (const [bone, point] of Object.entries({
        pelvis: "pelvis", Head: "head", upperarm_l: "left_upper_arm", lowerarm_l: "left_forearm",
        hand_l: "left_hand", thigh_r: "right_thigh", calf_r: "right_shin", foot_r: "right_foot",
      })) {
        const at = avatar.root.getObjectByName(bone)!.getWorldPosition(new Vector3());
        expect(at.distanceTo(points.get(point)!)).toBeLessThan(1e-6);
      }
    };
    draw();
    check();
    source.mockClear();
    draw();
    expect(source).not.toHaveBeenCalled();
    avatar.update(null);
    expect(avatar.root.visible).toBe(false);
    draw();
    check();
    const mesh = avatar.root.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
    const material = mesh.material as ShaderMaterial;
    expect(avatar.solid).toBe(true);
    expect(material.transparent).toBe(false);
    expect(material.depthWrite).toBe(true);
    points.get("right_shin")!.set(-0.16, 0.92, 0.55);
    points.get("right_foot")!.set(-0.18, 0.70, 0.15);
    sample = {};
    draw();
    check();
    avatar.setOpacity(0);
    draw();
    expect(avatar.root.visible).toBe(false);
    avatar.setOpacity(0.3);
    draw();
    expect(avatar.root.visible).toBe(true);
    expect(avatar.solid).toBe(false);
    expect(material.transparent).toBe(true);
    expect(material.depthWrite).toBe(false);
    expect(material.uniforms.opacity!.value).toBe(0.3);
    avatar.setOpacity(1);
    expect(material.depthWrite).toBe(true);
    points.delete("right_foot");
    draw();
    expect(avatar.root.visible).toBe(false);
    expect(avatar.solid).toBe(false);
  } finally {
    avatar.dispose();
    load.mockRestore();
  }
});

it("disposes a skinned mesh that finishes loading after the viewport closes", async () => {
  const asset = await loadAsset();
  const mesh = asset.scene.getObjectByProperty("isSkinnedMesh", true) as SkinnedMesh;
  const geometry = vi.spyOn(mesh.geometry, "dispose");
  const skeleton = vi.spyOn(mesh.skeleton, "dispose");
  let finishLoading!: (asset: GLTF) => void;
  const load = vi.spyOn(GLTFLoader.prototype, "load").mockImplementation((_url, onLoad) => {
    finishLoading = onLoad;
  });
  try {
    const avatar = new Avatar(new Color());
    avatar.dispose();
    finishLoading(asset);
    expect(avatar.root.children).toHaveLength(0);
    expect(geometry).toHaveBeenCalledOnce();
    expect(skeleton).toHaveBeenCalledOnce();
  } finally {
    load.mockRestore();
  }
});
