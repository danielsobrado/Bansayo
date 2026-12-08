# 3D rendering: hardware acceptance

This is a procedure to run on the real rig, not a completed result. The rendering features below
were checked against the simulator and unit tests only. Sensor accuracy itself is covered by
[`../sensor-hardware-acceptance.md`](../sensor-hardware-acceptance.md); this page checks that the
desktop draws what the engine measures.

Record the commit, the camera models and calibration profiles, the IMU firmware, the desktop GPU
and browser, and a screenshot for every step that fails.

## Setup

1. Two or more calibrated cameras in one room (Cameras → *Setup guide*), all profiles `valid`.
2. At least four IMU trackers assigned to pelvis, chest and both forearms, all `tracking`.
3. A subject standing in view of every camera.

## 1. Camera rays and residuals

Cameras workspace, 3D view, Cameras on; then Studio in Reprojection mode with Camera frustums on.

| Check | Expected |
| --- | --- |
| Rays start at the camera frustum apex | Every ray starts inside its camera's drawn frustum |
| Ray colours | Used views steel, rejected views red, other views grey |
| Select a well-lit landmark (pelvis) | Inspector lists each camera with *ray gap* of a few mm and under 2 px |
| Cover one camera's view of a wrist | That camera's ray for the wrist disappears or turns red/grey; the gap of the remaining views stays small |
| Move a camera 5 cm without recalibrating | Gaps grow to tens of mm and the orange residuals become visible |
| Inspector tooltip on a gap | Says *Engine solver ray* (the engine sends `view_diagnostics`). *Rebuilt from…* means the engine is an older build |

## 2. IMU sensor boxes

Studio, Sensor fusion mode.

| Check | Expected |
| --- | --- |
| Before mounting calibration | Boxes follow their segment with a dashed outline |
| Run *Calibrate mounting* (reference pose) | Outlines disappear |
| Compare a box with the physical sensor (e.g. forearm strap rotated 90° around the arm) | The box shows the same tilt relative to the segment as the real sensor |
| Unplug or power off one tracker | Its box turns grey and translucent within a second |

## 3. Frame cost

On the target desktop, with the rig streaming:

```
cd apps/desktop
node scripts/bench-viewport.mjs http://127.0.0.1:5173 6 3
```

| Check | Expected |
| --- | --- |
| `gpu` column | Names the real GPU, not a software renderer (SwiftShader, Microsoft Basic Render) |
| Balanced, every scenario | Mean CPU draw under 4 ms; fps above the display rate |
| `gpuMs` | A value in ms, or `n/a` when the browser hides the GPU timer extension (record which). Uncapped runs can jump between ~0.1 ms and tens of ms with the GPU's clock state; for a stable figure, read *Frame* in Studio at the display rate |
| Repeated runs | Same scenario's CPU draw within ±30 % across runs; larger spread means a busy machine, so rerun |

Studio shows the same numbers live: hover *Frame* for the 95th percentile and GPU time.
