# XR tracking roadmap

Seven implementation specifications, each building on the one before. "Phase 01" to "Phase 07" here
are not the historical Phases 0–2 in the
[implementation status](../../architecture/platform/13-implementation-status.md).

| Phase | Specification | Date |
|---|---|---|
| 01 | [OpenXR observation pipeline](phase-01-openxr-observation-pipeline.md) | 2026-11-20 |
| 02 | [Room alignment and time synchronization](phase-02-openxr-room-alignment-and-time-synchronization.md) | 2026-11-20 |
| 03 | [Body proportions, T-pose and grip-to-wrist calibration](phase-03-body-proportions-t-pose-and-controller-wrist-calibration.md) | 2026-11-20 |
| 04 | [Confidence-aware XR, camera and IMU fusion with elbow IK](phase-04-confidence-aware-xr-camera-imu-fusion-and-elbow-ik.md) | 2026-11-20 |
| 05 | [Godot humanoid avatar retargeting and VR presentation](phase-05-godot-humanoid-avatar-retargeting-and-vr-presentation.md) | 2026-11-20 |
| 06 | [Foot landmark model benchmark and conditional integration](phase-06-foot-landmark-model-benchmark-and-conditional-integration.md) | 2026-11-20 |
| 07 | [End-to-end hardware validation and release gates](phase-07-end-to-end-hardware-validation-and-release-gates.md) | 2026-11-21 |

Phase 01 is delivered:
[implementation record](../../architecture/platform/13-implementation-status.md),
[validation report](../../validation/reports/2026-11-22-phase01-openxr-uplink.md). The
implementation status has no entry for phases 02–07.

Each specification pins the commit it was written against. Refresh its file paths against `main`
before starting work.
