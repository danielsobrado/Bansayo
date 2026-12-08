import { describe, expect, it } from "vitest";
import { Color, Mesh, type MeshStandardMaterial } from "three";
import type { SkeletonDefinition, SkeletonPose } from "@contracts";
import skeleton from "../../../../contracts/examples/skeleton.json";
import frame from "../../../../contracts/examples/frame.json";
import { RENDER } from "../styles/tokens";
import type { Palette } from "./palette";
import { SkeletonRig } from "./SkeletonRig";

const palette = Object.fromEntries(
  ["surface0", "line", "ink2", "ink3", "accent", "measured", "derived", "inferred", "degraded"].map((k) => [k, new Color()]),
) as unknown as Palette;

/** The solid material segment `i` is drawn with (internal, read for the test only). */
const solid = (rig: SkeletonRig, i: number) =>
  (rig as unknown as { fills: { solid: { normal: MeshStandardMaterial } }[] }).fills[i]!.solid.normal;

describe("SkeletonRig confidence shading", () => {
  const pose = (confidence: number | null): SkeletonPose => {
    const p = structuredClone(frame.pose) as unknown as SkeletonPose;
    p.segments[0]!.confidence = confidence;
    return p;
  };

  it("draws a low-confidence tracked segment translucent in Confidence mode only", () => {
    const rig = new SkeletonRig(skeleton.skeleton as SkeletonDefinition, palette);
    rig.update(pose(0.2), "confidence");
    expect(solid(rig, 0).transparent).toBe(true);
    expect(solid(rig, 0).opacity).toBeCloseTo(RENDER.confidenceMinOpacity + (1 - RENDER.confidenceMinOpacity) * 0.2, 2);
    rig.update(pose(0.2), "anatomical");
    expect(solid(rig, 0).opacity).toBe(1);
    expect(solid(rig, 0).transparent).toBe(false);
    rig.dispose();
  });

  it("keeps a segment with unknown confidence opaque instead of guessing", () => {
    const rig = new SkeletonRig(skeleton.skeleton as SkeletonDefinition, palette);
    rig.update(pose(null), "confidence");
    expect(solid(rig, 0).opacity).toBe(1);
    rig.dispose();
  });
});

it("keeps segment and joint highlights visible over the solid avatar and restores the skeleton when it disappears", () => {
  const rig = new SkeletonRig(skeleton.skeleton as SkeletonDefinition, palette);
  const segment = rig.pickables.find((mesh) =>
    mesh.userData.selection.kind === "segment" && mesh.children.some((child) => child instanceof Mesh),
  ) as Mesh;
  const outline = segment.children.find((child) => child instanceof Mesh) as Mesh;
  rig.setSelected(segment.userData.selection.index, 0);
  rig.setSolidAvatar(true);
  expect(segment.visible).toBe(true);
  expect((segment.material as MeshStandardMaterial).visible).toBe(false);
  expect(outline.visible).toBe(true);
  expect(rig.root.getObjectsByProperty("material", outline.material).filter((node) => node.visible)).toHaveLength(2);
  expect((outline.material as MeshStandardMaterial).depthTest).toBe(false);

  rig.setSolidAvatar(false);
  expect((segment.material as MeshStandardMaterial).visible).toBe(true);
  expect((outline.material as MeshStandardMaterial).depthTest).toBe(true);
  rig.dispose();
});
