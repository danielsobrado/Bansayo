# Validation

Protocols say what to run, reports say what happened. One Markdown file per experiment run
(martial-arts [16 §10](../architecture/martial-arts/16-accuracy-and-validation.md)).

## Reports

Newest first. Named `reports/YYYY-MM-DD-<id>.md`, for example `2026-12-03-V-19.md`.

| Date | Report | What |
|---|---|---|
| 2026-11-22 | [Phase 01 OpenXR uplink](reports/2026-11-22-phase01-openxr-uplink.md) | Sender ↔ engine machine check; headset checks BLOCKED (no hardware) |
| 2026-11-19 | [Hybrid owner run 2](reports/2026-11-19-hybrid-owner-run-2.md) | One UGREEN webcam: C-01 to C-07 pass, C-08 and C-09 not run |
| 2026-11-19 | [Hybrid owner run 1](reports/2026-11-19-hybrid-owner-run-1.md) | C-01 blocked (camera not plugged in), the rest not run |
| 2026-11-19 | [Hybrid synthetic](reports/2026-11-19-hybrid-synthetic.md) | Fusion rung 1 against simulator ground truth; not a real-world accuracy figure |
| 2026-11-19 | [VR coaching visuals](reports/2026-11-19-vr-coaching-visuals.md) | Pose-mirror redesign with matched camera settings |
| 2026-11-18 | [Phase 2 camera bring-up](reports/2026-11-18-phase2-camera-bringup.md) | First physical webcam: formats, rate, manual exposure, stage timings; engine part of L-06 |

## Protocols

| Protocol | What |
|---|---|
| [Whole-system acceptance](protocols/whole-system-acceptance.md) | The complete rig: soak, physical matrix, resources |
| [Sensor hardware acceptance](protocols/sensor-hardware-acceptance.md) | Mosaico firmware, trackers and cameras |
| [Rendering hardware acceptance](protocols/rendering-hardware-acceptance.md) | The desktop 3D view against the real rig |
| [Phase 2 owner checklist](protocols/phase2-owner-checklist.md) | One webcam at profile `basic`, with real people |
| [Hybrid owner checklist](protocols/hybrid-owner-checklist.md) | Cameras, SlimeVR, hybrid tracking and ESP32 |
| [Hybrid open items](protocols/hybrid-open-items.md) | Checklist items waiting for hardware |

## Templates

Copy the matching template to `reports/`, fill every field, and keep the takes it used.

| Template | Measures |
|---|---|
| [V-19](templates/V-19.md) | Repetition counting per technique and profile |
| [V-20](templates/V-20.md) | Phase boundaries |
| [L-01](templates/L-01.md) | Camera exposure → arrival latency |
| [L-03](templates/L-03.md) | Exposure → desktop pixels |
| [L-06](templates/L-06.md) | Movement end → cue |

[`examples/`](examples/) holds example input files for the measurement and resource scripts. Their
limits are provisional, not validated targets.

## Rules for every report

- A figure is quoted only with this report's id, its operating range and its reference.
- Raw data are the takes' session directories (`recording.mcap`, `motion.mcap`), promoted into
  the real golden set with `bansayo-engine promote`; they stay on the validator's machine
  (`<data_dir>/golden/`) and are never committed, because they contain people's movement.
- Every participant's consent is recorded before the first take
  ([Phase 2 owner checklist](protocols/phase2-owner-checklist.md), step 8).
