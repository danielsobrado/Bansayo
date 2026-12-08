/**
 * IMU trackers drawn on the segment each one is assigned to: a small sensor box that follows the
 * segment's pose, in the IMU colour while the device is tracking and grey otherwise (with a dashed
 * outline, so the state is not told by colour alone). The box shows the segment frame, not the
 * sensor's mounting offset, which the frame does not carry.
 */
import {
  BoxGeometry,
  Color,
  EdgesGeometry,
  Group,
  LineDashedMaterial,
  LineSegments,
  Mesh,
  MeshStandardMaterial,
  type Object3D,
} from "three";
import { RENDER, VIZ } from "../styles/tokens";

export interface ImuSensor {
  id: string;
  /** Segment id the device is assigned to. */
  segment: string;
  tracking: boolean;
}

const SIZE_M: [number, number, number] = [0.05, 0.034, 0.014];

interface Marker { sensor: ImuSensor; mesh: Mesh; outline: LineSegments }

export class ImuMarkers {
  readonly root = new Group();
  private markers: Marker[] = [];
  private key = "";
  private readonly geometry = new BoxGeometry(...SIZE_M);
  private readonly edges = new EdgesGeometry(this.geometry);
  private readonly live = new MeshStandardMaterial({ color: new Color(VIZ.imu), roughness: RENDER.roughness, metalness: RENDER.metalness });
  private readonly idle = new MeshStandardMaterial({ color: new Color(VIZ.unavailable), roughness: 1, transparent: true, opacity: 0.6 });
  private readonly outline = new LineDashedMaterial({ color: new Color(VIZ.reference), dashSize: 0.008, gapSize: 0.006 });

  constructor() {
    this.root.name = "imu-markers";
    this.root.visible = false;
  }

  set(sensors: readonly ImuSensor[]): void {
    const key = JSON.stringify(sensors);
    if (key === this.key) return;
    this.key = key;
    this.root.clear();
    this.markers = sensors.map((sensor) => {
      const mesh = new Mesh(this.geometry, sensor.tracking ? this.live : this.idle);
      mesh.name = `imu:${sensor.id}`;
      const outline = new LineSegments(this.edges, this.outline);
      outline.computeLineDistances();
      outline.visible = !sensor.tracking;
      mesh.add(outline);
      this.root.add(mesh);
      return { sensor, mesh, outline };
    });
  }

  /** Places each marker on its segment; `segment` returns null for hidden segments. Null hides all. */
  update(segment: ((id: string) => Object3D | null) | null): void {
    this.root.visible = !!segment && this.markers.length > 0;
    if (!segment) return;
    for (const { sensor, mesh } of this.markers) {
      const bone = segment(sensor.segment);
      mesh.visible = !!bone;
      if (bone) {
        mesh.position.copy(bone.position);
        mesh.quaternion.copy(bone.quaternion);
      }
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.clear();
    for (const d of [this.geometry, this.edges, this.live, this.idle, this.outline]) d.dispose();
  }
}
