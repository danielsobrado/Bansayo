import {
  AmbientLight,
  Box3,
  DirectionalLight,
  MathUtils,
  PerspectiveCamera,
  Raycaster,
  Scene,
  Sphere,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { ViewHelper } from "three/addons/helpers/ViewHelper.js";
import type {
  LandmarkSchema,
  SkeletonDefinition,
  SkeletonPose,
} from "@contracts";
import type { CameraPose } from "../engine/cameraCalibration";
import type { SceneSelection } from "../lib/sceneSelection";
import { frameStore, freshLandmarks, landmarks3dStore, STALE_FRAME_MS, systemStateStore } from "../engine/stores";
import { CameraFrustums } from "./CameraFrustums";
import { Avatar } from "./Avatar";
import { Biomechanics } from "./Biomechanics";
import { AnalysisOverlay } from "./AnalysisOverlay";
import type { OverlaySet } from "../lib/motionAnalysis";
import { LandmarkRig } from "./LandmarkRig";
import { readPalette, type Palette } from "./palette";
import { SkeletonRig } from "./SkeletonRig";
import { FloorGrid } from "./FloorGrid";
import { ImuMarkers, type ImuSensor } from "./ImuMarkers";
import { allRays, TriangulationRays } from "./TriangulationRays";
import { rayContext } from "../engine/viewRays";
import { FrameTimer, GpuTimer, pixelRatio, qualityProfile, viewportStats, type QualityProfile } from "./renderQuality";
import { QUALITY, RENDER } from "../styles/tokens";
import { NO_JOINT_RANGES, predictionFactor, type JointRanges, type VisualizationMode } from "./visualization";

export type ViewPreset = "Front" | "Side" | "Top" | "3D";
export type PoseSource = (now: number) => SkeletonPose | null;
/** Height the views centre on when there is no skeleton, metres. */
const DEFAULT_HEIGHT_M = 1.8;

/**
 * Shows the skeleton from `frameStore`, or (with a `landmarkSchema`) the triangulated landmarks
 * from `landmarks3dStore`. Picking reports the same scene targets used by the explorer.
 */
export class MotionViewport {
  // Transparent: the backdrop is CSS on the host, so it follows the theme. Antialiasing is fixed
  // when the context is created, so a quality change applies it the next time a viewport opens.
  private profile: QualityProfile = qualityProfile(document.documentElement.dataset.quality);
  private readonly renderer = new WebGLRenderer({ antialias: QUALITY[this.profile].antialias, alpha: true });
  private readonly timer = new FrameTimer();
  private readonly gpuTimer = new GpuTimer(this.renderer.getContext() as WebGL2RenderingContext);
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(38, 1, 0.01, 100);
  private readonly controls: OrbitControls;
  private readonly rig: SkeletonRig | null;
  private landmarks: LandmarkRig | null = null;
  private readonly biomechanics: Biomechanics | null;
  private ranges: JointRanges = NO_JOINT_RANGES;
  private mode: VisualizationMode = "anatomical";
  private lastRigPose: SkeletonPose | null = null;
  private timelineRevision = frameStore.timelineRevision;
  private readonly frustums: CameraFrustums;
  private readonly avatar: Avatar;
  private readonly analysis: AnalysisOverlay;
  private readonly rays = new TriangulationRays();
  private readonly imu = new ImuMarkers();
  private readonly grid: FloorGrid;
  private readonly gizmo: ViewHelper;
  private lastDraw = 0;
  private readonly resize: ResizeObserver;
  private readonly theme: MutationObserver;
  private readonly quality: MutationObserver;
  private readonly raycaster = new Raycaster();
  private readonly pointer = new Vector2();
  private animation = 0;
  private skeletonVisible = true;
  private camerasShown = false;
  private floorVisible = true;
  private pointerX = 0;
  private pointerY = 0;
  private active = true;
  private disposed = false;
  /** False until the subject has been framed since the last view change. */
  private framed = false;

  constructor(
    private readonly host: HTMLElement,
    private readonly definition: SkeletonDefinition | null,
    private readonly select: (target: SceneSelection) => void,
    /** Replaces the live `frameStore` pose, e.g. a stored clip; called once per animation frame. */
    private readonly poseSource: PoseSource | null = null,
  ) {
    const palette = readPalette();
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    this.renderer.setPixelRatio(pixelRatio(this.profile, window.devicePixelRatio));
    this.renderer.domElement.setAttribute(
      "aria-label",
      definition
        ? "Motion skeleton. Use the Scene Explorer to select segments and joints with a keyboard."
        : "Triangulated 3D landmarks and calibrated camera frustums. Use the landmark list to select landmarks with a keyboard.",
    );
    this.renderer.domElement.setAttribute("role", "img");
    host.append(this.renderer.domElement);
    this.scene.add(new AmbientLight(0xffffff, RENDER.ambientIntensity));
    const key = new DirectionalLight(0xffffff, RENDER.keyIntensity);
    key.position.set(3, 4, 5);
    // Fill from behind the other shoulder keeps the far side of limbs readable.
    const fill = new DirectionalLight(0xffffff, RENDER.fillIntensity);
    fill.position.set(-4, 2, -3);
    this.scene.add(key, fill);
    this.grid = new FloorGrid(palette.line);
    this.scene.add(this.grid.root);
    this.rig = definition && new SkeletonRig(definition, palette);
    if (this.rig) {
      this.rig.root.visible = false;
      this.scene.add(this.rig.root);
    }
    this.biomechanics = definition && new Biomechanics(definition);
    if (this.biomechanics) this.scene.add(this.biomechanics.root);
    this.frustums = new CameraFrustums(palette);
    this.scene.add(this.frustums.root);
    this.avatar = new Avatar(palette.ink2);
    this.scene.add(this.avatar.root);
    this.analysis = new AnalysisOverlay(host, palette.ink3);
    this.scene.add(this.analysis.root);
    this.analysis.setTrailSamples(QUALITY[this.profile].trailSamples);
    this.scene.add(this.rays.root, this.imu.root);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.minDistance = 0.5;
    this.controls.maxDistance = 12;
    this.gizmo = new ViewHelper(this.camera, this.renderer.domElement);
    this.gizmo.location.top = 8;
    this.gizmo.location.right = 8;
    this.gizmo.location.bottom = null as unknown as number;
    this.setView("3D");
    this.resize = new ResizeObserver(() => this.measure());
    this.resize.observe(host);
    this.theme = new MutationObserver(() => {
      const colors = readPalette();
      this.grid.setColor(colors.line);
      this.rig?.setPalette(colors);
      this.landmarks?.setPalette(colors);
      this.frustums.setPalette(colors);
      this.avatar.setColor(colors.ink2);
      this.analysis.setReferenceColor(colors.ink3);
    });
    this.theme.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    this.quality = new MutationObserver(() => {
      this.profile = qualityProfile(document.documentElement.dataset.quality);
      this.renderer.setPixelRatio(pixelRatio(this.profile, window.devicePixelRatio));
      this.analysis.setTrailSamples(QUALITY[this.profile].trailSamples);
      this.measure();
    });
    this.quality.observe(document.documentElement, { attributeFilter: ["data-quality"] });
    this.raycaster.params.Line = { threshold: 0.04 };
    this.measure();
    this.renderer.domElement.addEventListener("pointerdown", this.down);
    this.renderer.domElement.addEventListener("pointerup", this.pick);
    this.renderer.domElement.addEventListener("dblclick", this.refit);
    document.addEventListener("visibilitychange", this.syncAnimation);
    this.syncAnimation();
  }

  setView(view: ViewPreset): void {
    const centre = (this.definition?.height_m ?? DEFAULT_HEIGHT_M) / 2;
    // Without a skeleton the subject is the capture volume, cameras included: stand further back.
    const r = this.definition ? 1 : 1.9;
    this.controls.target.set(0, centre, 0);
    if (view === "Front") this.camera.position.set(0, centre, 4.2 * r);
    if (view === "Side") this.camera.position.set(4.2 * r, centre, 0);
    if (view === "Top") this.camera.position.set(0, 5.5 * r, 0.001);
    if (view === "3D") this.camera.position.set(2.5 * r, 1.8 * r, 4.1 * r);
    this.controls.update();
    this.framed = false;
  }
  /** Frames the visible subject from the current viewing direction; false while nothing is visible. */
  fit(): boolean {
    const box = new Box3();
    for (const rig of [this.rig, this.landmarks])
      if (rig?.root.visible)
        for (const o of rig.pickables) if (o.visible && o.parent?.visible !== false) box.expandByObject(o);
    if (box.isEmpty()) return false;
    const sphere = box.getBoundingSphere(new Sphere());
    const half = MathUtils.degToRad(this.camera.fov / 2);
    const angle = Math.min(half, Math.atan(Math.tan(half) * this.camera.aspect));
    const distance = MathUtils.clamp(
      (sphere.radius * 1.15) / Math.sin(angle),
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    const direction = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(sphere.center);
    this.camera.position.copy(sphere.center).addScaledVector(direction, distance);
    this.controls.update();
    this.framed = true;
    return true;
  }
  setLayers(skeleton: boolean, floor: boolean): void {
    this.skeletonVisible = skeleton;
    this.floorVisible = floor;
  }
  setLandmarkSchema(schema: LandmarkSchema | null): void {
    this.landmarks?.dispose();
    this.avatar.update(null);
    this.analysis.resetMotion();
    this.landmarks = schema && new LandmarkRig(schema, readPalette());
    if (this.landmarks) this.scene.add(this.landmarks.root);
  }
  setVisualization(mode: VisualizationMode, meshOpacity: number, ranges: JointRanges): void {
    if ((mode === "reprojection") !== (this.mode === "reprojection")) this.framed = false;
    if (mode !== this.mode) this.lastRigPose = null;
    this.mode = mode;
    this.ranges = ranges;
    this.avatar.setOpacity(MathUtils.clamp(meshOpacity / 100, 0, 1));
  }
  setOverlays(overlays: OverlaySet): void {
    this.analysis.set(overlays);
  }
  /** Stores the displayed pose as the analysis reference; false when no pose is shown. */
  captureReference(): boolean {
    const source = this.pointSource();
    return this.analysis.captureReference(source);
  }
  setSelection(selection: SceneSelection | null): void {
    this.rig?.setSelected(
      selection?.kind === "segment" ? selection.index : -1,
      selection?.kind === "joint" ? selection.index : -1,
    );
    this.landmarks?.setSelected(selection?.kind === "landmark" ? selection.index : -1);
  }
  setActive(active: boolean): void {
    this.active = active;
    this.syncAnimation();
  }
  /** Frustums for these cameras; `selected` is highlighted. Rays are drawn while cameras are shown. */
  setCameras(cameras: readonly CameraPose[], selected: string | null): void {
    this.frustums.set(cameras, selected);
    this.camerasShown = cameras.length > 0;
  }
  /** IMU trackers to mark on their assigned segments (Sensor fusion mode). */
  setSensors(sensors: readonly ImuSensor[]): void {
    this.imu.set(sensors);
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gpuTimer.dispose();
    this.syncAnimation();
    document.removeEventListener("visibilitychange", this.syncAnimation);
    this.resize.disconnect();
    this.theme.disconnect();
    this.quality.disconnect();
    this.controls.dispose();
    this.renderer.domElement.removeEventListener("pointerdown", this.down);
    this.renderer.domElement.removeEventListener("pointerup", this.pick);
    this.renderer.domElement.removeEventListener("dblclick", this.refit);
    this.rig?.dispose();
    this.landmarks?.dispose();
    this.biomechanics?.dispose();
    this.frustums.dispose();
    this.avatar.dispose();
    this.analysis.dispose();
    this.rays.dispose();
    this.imu.dispose();
    this.grid.dispose();
    this.gizmo.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
    this.renderer.domElement.remove();
  }
  private measure(): void {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (w === 0 || h === 0) return;
    this.renderer.setSize(w, h);
    this.analysis.setSize(w, h);
    this.camera.aspect = w / Math.max(h, 1);
    this.camera.updateProjectionMatrix();
  }
  private syncAnimation = (): void => {
    const shouldRun = !this.disposed && this.active && !document.hidden;
    if (shouldRun && !this.animation) this.animation = requestAnimationFrame(this.draw);
    if (!shouldRun && this.animation) {
      cancelAnimationFrame(this.animation);
      this.animation = 0;
      this.lastDraw = 0; // a pause is not a slow frame
    }
  };
  private draw = (): void => {
    this.animation = 0;
    if (this.disposed || document.hidden || !this.active) return;
    this.animation = requestAnimationFrame(this.draw);
    const now = performance.now();
    const frame = frameStore.frame;
    const pose = this.poseSource ? this.poseSource(now) : frame?.pose;
    const fresh =
      this.poseSource !== null ||
      (frame !== null && now - frameStore.receivedAt <= STALE_FRAME_MS);
    const heatmap = this.mode === "reprojection";
    if (this.rig) {
      if (!heatmap && pose && pose.skeleton_rev === this.definition?.rev) {
        if (this.poseSource || this.lastRigPose !== pose) {
          this.rig.update(pose, this.mode);
          this.lastRigPose = pose;
        }
        this.rig.setDimmed(!fresh);
        this.rig.root.visible = this.skeletonVisible;
        const previous = frameStore.previous;
        const state = systemStateStore.get();
        const predict = this.mode === "fusion" && fresh && !this.poseSource && frame &&
          !state?.playback && state?.engine.mode !== "replay";
        this.rig.setPrediction(pose, previous?.pose ?? null, predict ? predictionFactor(frame, previous) : 0);
      } else this.rig.root.visible = false;
    }
    if (heatmap ? this.skeletonVisible : !this.rig) this.landmarks?.update(now, heatmap);
    else if (this.landmarks) this.landmarks.root.visible = false;
    const landmarksShown = !!this.landmarks?.root.visible;
    const fresh3d = now - landmarks3dStore.receivedAt <= STALE_FRAME_MS ? landmarks3dStore.landmarks : null;
    this.rays.update(landmarksShown && this.camerasShown && fresh3d
      ? allRays(fresh3d, freshLandmarks(now), rayContext(systemStateStore.get(), fresh3d)) : []);
    const points = this.pointSource();
    const rig = this.rig;
    this.imu.update(rig?.root.visible && this.mode === "fusion" ? (name) => rig.bone(name) : null);
    const landmarks = this.landmarks;
    if (rig?.root.visible && fresh) {
      this.avatar.update((name) => rig.point(name, false), this.poseSource ? undefined : pose ?? undefined);
    } else if (landmarks?.root.visible && fresh3d) {
      this.avatar.update((name) => landmarks.avatarPoint(name), fresh3d);
    } else {
      this.avatar.update(null);
    }
    rig?.setSolidAvatar(this.avatar.solid);
    this.analysis.setOverAvatar(this.avatar.solid);
    const samplesFromRig = rig?.root.visible;
    const poseTime = this.poseSource ? now / 1000 : (frame?.t_us ?? 0) / 1e6;
    const sampleTime = samplesFromRig ? (fresh ? poseTime : null) : fresh3d ? fresh3d.t_us / 1e6 : null;
    const motionPoints = samplesFromRig ? (name: string) => rig.point(name, false) : points;
    if (this.timelineRevision !== frameStore.timelineRevision) {
      this.timelineRevision = frameStore.timelineRevision;
      this.analysis.resetMotion();
    }
    this.analysis.update(heatmap ? null : points, now, sampleTime, heatmap ? null : motionPoints);
    this.biomechanics?.update(
      this.mode === "biomechanics" && rig?.root.visible && fresh && !this.poseSource ? pose ?? null : null,
      frame?.joints ?? [], this.ranges,
    );
    this.grid.root.visible = this.floorVisible;
    const delta = this.lastDraw ? (now - this.lastDraw) / 1000 : 0;
    if (this.gizmo.animating) this.gizmo.update(delta);
    else this.controls.update();
    this.gpuTimer.begin();
    this.renderer.clear();
    this.renderer.render(this.scene, this.camera);
    this.gizmo.render(this.renderer);
    this.analysis.render(this.scene, this.camera);
    this.gpuTimer.end();
    // After render so world matrices reflect this frame's pose.
    if (!this.framed) this.fit();
    // CPU cost of this draw (GPU work is asynchronous and not included) and the frame interval.
    if (this.lastDraw) this.timer.add(performance.now() - now, now - this.lastDraw);
    this.lastDraw = now;
    viewportStats.summary = this.timer.summary();
    viewportStats.profile = this.profile;
    viewportStats.gpuMs = this.gpuTimer.medianMs();
    viewportStats.gpuSupported = this.gpuTimer.supported;
  };
  /** Named body points of whatever is drawn: the skeleton, else the triangulated landmarks. */
  private pointSource(): ((name: string) => Vector3 | null) | null {
    const source = this.rig?.root.visible ? this.rig : this.landmarks?.root.visible ? this.landmarks : null;
    return source ? (name) => source.point(name) : null;
  }
  private down = (e: PointerEvent): void => {
    this.pointerX = e.clientX;
    this.pointerY = e.clientY;
  };
  private pick = (e: PointerEvent): void => {
    if (e.button !== 0) return;
    if (Math.hypot(e.clientX - this.pointerX, e.clientY - this.pointerY) > 4)
      return;
    this.gizmo.center.copy(this.controls.target);
    if (this.gizmo.handleClick(e)) return;
    const targets = [this.rig, this.landmarks].flatMap((r) =>
      r?.root.visible ? r.pickables : [],
    );
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.set(
      ((e.clientX - rect.left) / rect.width) * 2 - 1,
      -((e.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(this.pointer, this.camera);
    // The raycaster ignores visibility; skip hidden landmarks and segments.
    const hit = this.raycaster
      .intersectObjects([...targets, ...this.frustums.root.children], false)
      .find((h) => h.object.userData.selection && h.object.visible && h.object.parent?.visible !== false);
    const selection = hit?.object.userData.selection as SceneSelection | undefined;
    if (selection) this.select(selection);
  };
  // Double-click re-frames the subject; view only, engine data is untouched.
  private refit = (): void => {
    this.fit();
  };
}
