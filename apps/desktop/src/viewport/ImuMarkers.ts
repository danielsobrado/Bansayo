/**
 * IMU trackers drawn on the segment each one is assigned to: a small sensor box in the IMU colour
 * while the device is tracking, grey and translucent otherwise. With a valid mounting calibration
 * the box takes the sensor's own orientation (segment pose × mounting rotation). Without one it
 * can only follow the segment frame and is drawn with a dashed outline to say so.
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
  Quaternion,
  type Object3D,
} from "three";
import type { SystemState } from "@contracts";
import { RENDER, VIZ } from "../styles/tokens";
import type { Quat } from "../lib/quat";

export interface ImuSensor {
  id: string;
  /** Segment id the device is assigned to. */
  segment: string;
  tracking: boolean;
  /** `q_segment_from_sensor` from a valid mounting profile; null when not calibrated. */
  mounting: Quat | null;
}

/** `q_segment_from_sensor` of the valid mounting profile for this device on this segment, else null. */
export function segmentFromSensor(profiles: SystemState["calibration"], device: string, segment: string): Quat | null {
  const q = profiles.find((p) => p.kind === "mounting" && p.state === "valid" && p.device_id === device &&
    p.segment_id === segment)?.data?.q_sensor_from_segment;
  if (!Array.isArray(q) || q.length !== 4 || !q.every(Number.isFinite)) return null;
  const [x, y, z, w] = q as number[];
  return [-x!, -y!, -z!, w!]; // unit quaternion: the inverse is the conjugate
}

const SIZE_M: [number, number, number] = [0.05, 0.034, 0.014];

interface Marker { sensor: ImuSensor; mesh: Mesh; mounting: Quaternion | null }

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
      outline.visible = !sensor.mounting;
      mesh.add(outline);
      this.root.add(mesh);
      return { sensor, mesh, mounting: sensor.mounting && new Quaternion(...sensor.mounting) };
    });
  }

  /** Places each marker on its segment; `segment` returns null for hidden segments. Null hides all. */
  update(segment: ((id: string) => Object3D | null) | null): void {
    this.root.visible = !!segment && this.markers.length > 0;
    if (!segment) return;
    for (const { sensor, mesh, mounting } of this.markers) {
      const bone = segment(sensor.segment);
      mesh.visible = !!bone;
      if (bone) {
        mesh.position.copy(bone.position);
        mesh.quaternion.copy(bone.quaternion);
        if (mounting) mesh.quaternion.multiply(mounting);
      }
    }
  }

  dispose(): void {
    this.root.removeFromParent();
    this.root.clear();
    for (const d of [this.geometry, this.edges, this.live, this.idle, this.outline]) d.dispose();
  }
}
