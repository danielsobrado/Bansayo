# Whole-system acceptance — Bansayo

Status: **NOT RUN on physical hardware**. This protocol extends the sensor hardware acceptance checklist, not replaces it. Never mark a row passed without its actual evidence. The targets below are proposed operational gates; measure a baseline before tightening them.

## 1. Prerequisites

- Record the exact main commit, build type, OS, CPU/GPU/driver, headset/runtime, phone model/Android version, SlimeVR server and tracker firmware, camera IDs/resolution/rates, and calibration profile hashes.
- Use a clean data directory and copy local configuration. Keep credentials, video and athlete data out of the repository. Back up the training database and calibration profiles.
- Run the existing workspace, desktop, Godot and Android build gates. Review all logs, including errors emitted by Godot that do not set the process exit code.

## 2. Simulator soak

From the root, with Rust and Node 22+ installed:

```sh
node scripts/engine-soak.mjs --seconds 30 --warmup 8 --out tmp/soak-smoke.json
node scripts/engine-soak.mjs --seconds 3600 --warmup 60 --out tmp/soak-1h.json
node scripts/engine-soak.mjs --seconds 28800 --warmup 60 --out tmp/soak-8h.json
node scripts/engine-soak.mjs --rig sim-six-trackers --seconds 3600 --out tmp/soak-imu.json
```

The default rig uses 12 simulated trackers and four simulated cameras. The harness creates isolated storage, enables resource/timing/reliability diagnostics, opens a persistent frame stream, alternates state-only and frame subscriptions, collects process RSS, CPU usage, device counters and API/frame rates, then requires clean shutdown. Each report is created exclusively, so use a new output file. A smoke run does not establish leak-free operation. Compare RSS after warm-up, peak and end, stage p95/p99, client sequence gaps, API latency and received FPS. Once the baseline is established, pass an explicit `--max-growth-mib N` to enforce an end-to-start RSS threshold. Do not infer GPU memory or motion-to-photon latency from the engine's RSS.

## 3. Physical matrix

| ID | Procedure | Provisional acceptance / evidence |
| --- | --- | --- |
| SL-01 | Connect configured SlimeVR trackers, then start diagnostics and move each separately. | Correct ID/segment, distinct orientation/diagnostic counters, no artificial gaps; record raw feed status and engine evidence. |
| SL-02 | Stop server, leave socket silent using a controlled proxy, reconnect; repeat 10 times. | No stale live pose after timeout; bounded reconnect; first orientation after reconnect accepted; log each outage/recovery duration. |
| SL-03 | Disconnect one tracker while others move; restore it and recalibrate if its reference changes. | Other trackers remain usable; no interpolated sample across link transition; verify mounting and heading validity. |
| XR-01 | Enable `config/xr-local.example.yaml`, launch Godot on PCVR; move HMD, left grip and right grip independently. | Correct role and handedness; compare to runtime-native tracked positions, record engine rate, dropped counts and coordinate evidence. |
| XR-02 | Occlude controller, remove headset/focus, reconnect client and restart engine; repeat 10 times. | Explicit unavailable state, no stale current grip, clean reconnect, first sequence accepted; report p95 recovery and errors. |
| XR-03 | Recenter, align room again, repeat fixed surveyed targets, record and replay. | Raw stage poses not claimed as world measurements; measure actual alignment error and uncertainty; compare recorded/replayed device evidence. |
| AND-01 | Build APK, install on physical phone, pair via QR, choose two slots with different resolution/rate. | Only exact slot dimensions transmitted; correct slot rates, valid preview and camera identity. |
| AND-02 | Deny/grant permission, background/foreground, rotate or change activity, switch Wi-Fi off/on and stop/start; 10 cycles. | No crash or stale callback; background closes stream, explicit restart restores it; retain logcat and engine state. |
| AND-03 | Stream for 60 min on intended Wi-Fi with fast movement at 1/250 and 1/500 exposure if supported. | Record resolution, received FPS, drops, exposure support, battery and thermal throttling. Compare to negotiated rate rather than assuming a particular FPS. |
| VR-01 | Run desktop mode and PCVR with mannequin, mirror, clinic, menu, 100 repeated open/close and skeleton rebuild cycles. | Node/resource counts plateau; hidden panels stop rendering; no duplicate avatar nodes, visual regressions, or resource errors. |
| VR-02 | Run PCVR 60 min, alternating 2–4 cameras and IMUs. | Record runtime frame time, dropped/reprojected frames, CPU, GPU utilization/VRAM and memory every 5 s; meet chosen headset refresh budget in the measured scenario. |
| DB-01 | Save repeated sessions, duplicate event deliveries, interrupt/restart, delete a best session with a prior result. | Check SQLite integrity_check and foreign_key_check, event/repetition consistency, correct rebuilt personal record; no active session falsely finalized. |
| MIX-01 | Repeat the sensor-hardware acceptance matrix while Android and VR are active; capture synchronized reference events. | Independent ground truth and motion-to-photon measurements; record separate timing, geometry and tracking error. |

## 4. Evidence

Create a local, dated folder containing `manifest.json`, sanitized configs, logs, resource CSV/JSON, screenshots, test result table and raw captures (private). Each result includes case ID, repetitions, expected/actual behavior, measured metrics with units, pass/fail/blocked, commit and hardware details. For GPU acceptance use Godot's profiler and runtime/GPU tools available on the host; no GPU metrics are fabricated by the simulator script.

Run physical tests with a cleared exercise space and an observer where needed. A successful software build, synthetic replay or simulator soak cannot establish the safety or accuracy of physical martial-arts tracking.

## 5. Automated regression gates

CI runs both 30-second soak rigs with a provisional 128 MiB end-to-start RSS growth ceiling, checks mixed camera delivery and exercises repeated simulated disconnect/reconnect while unaffected inputs continue. This generous guard catches major regressions; it is not a measured production baseline. The headless Godot integration runner launches an isolated simulator for the clinic test, plus an isolated offline pose-mirror test. Neither test uses OpenXR or real sensors. Consolidated soak results retain their simulator origin and report missing/failed evidence; they cannot mark physical cases passed. Run the physical matrix above on the target PC, phone and headset before declaring acceptance.

## 6. Independent physical measurement analysis

Use `node scripts/physical-measurements.mjs INPUT.json OUTPUT.json` to evaluate independently collected pairs. The input format is `bansayo-physical-measurements-v1` with exact 40-character commit, hardware description, reference method, `origin: "live"`, and three groups named `position_mm`, `angle_deg`, `motion_to_photon_ms`. Each group specifies `reference_id`, `reference_uncertainty` (in that group's unit), `min_samples` (at least 20), `max_p95`, `max_error`, and `samples` with distinct `id` values. Each sample contains `reference` and `observed` values: 3D vectors in the same independently surveyed frame in millimetres, scalar joint angles in degrees (0–180), or external common-clock event times in milliseconds, respectively. For latency, use a high-speed recording of the physical event and displayed response in the same recording; never subtract unrelated engine and headset clocks. Include missing detections as null, not omitted rows. Set project-specific limits before collecting data. The evaluator adds reference uncertainty to each absolute error, rejects missing samples and negative latency, and reports median/p95/max/RMSE. A passing report evaluates supplied evidence only; it cannot verify the reference setup, provenance, mounting or ground truth independently. Keep raw evidence and the case IDs in the local acceptance folder.

Example: `docs/validation/examples/physical-measurements.example.json` is deliberately incomplete and must not pass. Replace its values with independently measured evidence, not simulated observations. TODO: collect physical data on the actual PCVR rig and record the target-specific limits before measurement.

The VR clinic runner uses `config/sim-training.yaml` (three 60 Hz cameras and low synthetic pixel noise), the same recognition fixture as the Rust training integration tests. The mixed-input soak remains a separate rig and does not establish recognition accuracy. The simulator-acceptance CI job runs independently of the engine unit suite, preserving diagnostic evidence even when another gate fails.

### Soak review gates

Simulator soak reports now require the expected rig device count, at least 45 engine frames/s and 20 frames/s from each expected camera in each complete five-second sampling interval. The provisional 128 MiB ceiling applies to peak sampled RSS growth, not just the final sample. These are configurable engineering smoke-test defaults, not hardware performance targets. Consolidation revalidates the raw windows rather than trusting a supplied pass flag. Optical timing rejects missing camera sequence numbers instead of differentiating over dropped frames.

Manual simulated disconnects now reject queued pre-transition observations and contradictory source link events at the engine command boundary. The mixed recovery gate compares distinct state revisions, since counter-only state updates are published at one-second cadence.

### Additional hardware review checks

- Disconnect and reconnect one physical camera while pose inference is busy. Confirm old landmarks, fiducials and preview images do not survive the link transition, and other cameras keep tracking. Mixed-schema cameras must not disable a compatible reconstruction group.
- Validate DirectML inference on the actual installed ONNX models and GPU, including model-load failures and invalid/empty output recovery.
- Measure ESP Mosaico heap, task stack high-water marks, sample cadence, and transport gaps during a long hardware run. Host firmware tests do not exercise the board BSP.
- Review database and recording disk consumption before enabling any automatic deletion. Training artifact retention is opt-in (`storage.retention.enabled: true`). The engine checks closed training sessions hourly, protects the current session, and preserves analytics. Video retention is not implemented because there is no video recorder. Back up recordings before enabling the policy.

ESP Mosaico serial diagnostics now include internal free heap, minimum free heap, largest free block and sampling-task stack high-water mark in bytes. Save these `resource` lines alongside the sample-rate and transport logs during a physical soak. The host firmware tests do not build or run the ESP-IDF board application.

Camera source restart waits for all previous capture/inference/marker threads to exit; it does not launch overlapping native sessions. A blocked third-party camera driver may still require closing the engine process. The restart delay is deliberately not bypassed to avoid duplicating GPU sessions or claiming the same camera twice.

## 7. Live resource acceptance

Start the real engine from the tested checkout with `diagnostics.resources: true` and `diagnostics.timing: true`. Start the actual cameras, trackers and PCVR client, let them warm up, and verify the device IDs in Studio. Copy `docs/validation/examples/live-resources.example.json` into a private local file and set the expected minimum rates, duration, NVIDIA adapter index and measured-baseline limits. The examples are provisional, not validated hardware targets.

```sh
node scripts/capture-live-resources.mjs local-live-resources.json tmp/live-resources.json
node scripts/check-mosaico-resources.mjs private-serial.log local-mosaico-limits.json tmp/mosaico-resources.json
```

The first command is read-only and samples the running loopback engine and selected NVIDIA adapter at approximately five-second intervals. It rejects stale resource snapshots, missing live devices, stalled or reset observation counters, restarted engines, insufficient duration, GPU counter failures and excessive sampled growth. It reserves the output path before sampling and writes a failed partial report after a normal operator interrupt. It measures whole-adapter VRAM, not the DirectML process in isolation. Keep other GPU workloads stable. Verify the actual binaries' build revision separately, and capture OpenXR compositor frame times/dropped/reprojected frames using the headset runtime profiler. During deliberate reconnect tests, use a separate capture or annotate the outage; continuous-rate acceptance must not silently omit failures.

The second command evaluates raw serial logs from one physical Mosaico after warm-up. Copy `docs/validation/examples/mosaico-resources.example.json`, adjust the provisional minimum heap/largest block/stack and maximum heap loss, and retain the entire serial log. It rejects gaps, resets, insufficient duration and resource-limit violations. Hardware logs are not authenticated; retain the firmware build details and independently review provenance. Neither evaluator marks physical tracking accuracy or motion-to-photon latency as passed. Run the independent measurement evaluator in §6 and the physical matrix in §3 as well.

Full-rate WebSocket subscriptions now follow engine frame publications directly instead of sampling them with a separate equal-rate clock; explicitly lower-rate subscriptions remain throttled. Latest-value semantics remain intentional for slow consumers. The mixed soak still enforces its existing frame and camera throughput thresholds and reports actual sequence gaps. No threshold was reduced to accommodate a failed runner.
