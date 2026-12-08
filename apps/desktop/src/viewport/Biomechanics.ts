import { BufferGeometry, Group, Line, LineBasicMaterial, Quaternion, Vector3 } from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import type { JointMeasurement, SkeletonDefinition, SkeletonPose } from "@contracts";
import { BIOMECHANICS, type JointRanges } from "./visualization";

/** Draws the engine angle and its model-plane normal at the distal segment's origin. */
export class Biomechanics {
  readonly root = new Group();
  private readonly geometry = new BufferGeometry().setFromPoints([new Vector3(-0.09, 0, 0), new Vector3(0.09, 0, 0)]);
  private readonly material = new LineBasicMaterial({ color: BIOMECHANICS.axis, depthTest: false });
  private readonly joints;
  private readonly a = new Vector3();
  private readonly b = new Vector3();
  private readonly axis = new Vector3();
  private readonly x = new Vector3(1, 0, 0);
  private readonly rotation = new Quaternion();

  constructor(definition: SkeletonDefinition) {
    const index = new Map(definition.segments.map((segment, i) => [segment.id, i]));
    this.joints = definition.joints.map((joint) => {
      const parent = index.get(joint.segments[0]) ?? -1;
      const child = index.get(joint.segments[1]) ?? -1;
      const start = joint.id.endsWith("_shoulder_elevation")
        ? new Vector3(0, -1, 0) : new Vector3(...(definition.segments[parent]?.tail_m ?? [0, 0, 0]));
      const end = new Vector3(...(definition.segments[child]?.tail_m ?? [0, 0, 0]));
      const node = new Group();
      const line = new Line(this.geometry, this.material);
      line.renderOrder = 1;
      const element = document.createElement("span");
      element.className = "analysis-label biomechanics-angle";
      element.title = joint.label;
      const label = new CSS2DObject(element);
      label.position.set(0, 0.07, 0);
      node.add(line, label);
      this.root.add(node);
      return { joint, parent, child, start, end, node, line, element };
    });
    this.root.visible = false;
  }

  update(pose: SkeletonPose | null, values: readonly JointMeasurement[], ranges: JointRanges): void {
    this.root.visible = pose !== null;
    if (!pose) return;
    this.joints.forEach(({ joint, parent, child, start, end, node, line, element }, i) => {
      const measurement = values[i];
      const value = measurement?.provenance === "measured" || measurement?.provenance === "derived"
        ? measurement.value : null;
      const a = pose.segments[parent], b = pose.segments[child];
      node.visible = value != null && !!a && !!b;
      if (value == null || !a || !b) return;
      const degrees = value * 180 / Math.PI;
      const range = ranges[joint.id];
      const outside = !!range && (degrees < range.min || degrees > range.max);
      const text = `${Math.round(degrees)}°${range ? ` [${range.min}° to ${range.max}°]` : ""}`;
      if (element.textContent !== text) element.textContent = text;
      element.style.color = outside ? BIOMECHANICS.outside : BIOMECHANICS.angle;
      node.position.set(...b.position_m);
      if (joint.method === "planar_angle") {
        // The built-in signed hip and trunk angles use the pelvis sagittal plane.
        this.axis.copy(this.x).applyQuaternion(this.rotation.fromArray(a.rotation));
      } else {
        this.a.copy(start).normalize().applyQuaternion(this.rotation.fromArray(a.rotation));
        this.b.copy(end).normalize().applyQuaternion(this.rotation.fromArray(b.rotation));
        this.axis.crossVectors(this.a, this.b);
      }
      line.visible = this.axis.lengthSq() > 1e-6;
      if (line.visible) line.quaternion.setFromUnitVectors(this.x, this.axis.normalize());
    });
  }

  dispose(): void {
    this.root.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
