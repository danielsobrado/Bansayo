# Bansayo for Android

The phone as a **camera** for the engine, a **live viewer** (pose, counts, phases, cues), a **coach**
console (athletes, sessions) and **settings** (pairing, engine devices, USB camera exposure). Decision record:
[ADR-042](../../docs/architecture/martial-arts/adr/ADR-042-android-client.md). Pose estimation runs
on the PC; the phone sends JPEG frames. Phone and PC must be on the **same Wi-Fi**; the connection
is not encrypted, so use a trusted home network.

Kotlin, platform views, CameraX 1.6.1, OkHttp 4.12.0; `minSdk` 26 (Android 8.0), `targetSdk` 36.

## Solo training (experimental)

Open **Solo training** from Home without pairing an engine. Place the phone on a stable
stand in landscape, front camera facing the athlete from a diagonal side angle, with both
feet and shoulders visible throughout. Switch to the rear camera if preferred. Start counting from a standing position.
The bundled ML Kit pose model runs locally; no model download or engine connection
is required at runtime. An installed offline English TTS voice is optional.

The counter uses a chamber → extension → retraction → stance sequence, separates
anatomical left and right, and rejects missing landmarks and timestamp gaps. It counts
attempts, not bag contact, impact or technique quality. Other similar motions may trigger
the initial heuristic; accuracy and throughput are not yet measured on physical devices.
Each counted kick also carries attempt kinematics (duration, peak ankle lift, peak ankle speed
and knee extension rate, ankle-path straightness from chamber to full extension), shown on the
status line and written to traces as `attempt`. Straightness is 2D, so it depends on the camera angle.
These values are only recorded, for labelling in the desktop Recognition Lab and exporting as CSV for
classifier training. They do not decide counts, and nothing classifies kick type yet.
Muay Thai knees are counted per leg, separately from teeps: a chamber that returns to stance without
extending, with the knee at about hip height (`knee_strike_drop`) and the leg kept folded
(`knee_strike_max_angle_deg`). Voice call-outs are short and fast ("left teep", "right knee", "jab").
Straight punches are counted per hand (guard → near-full extension at chest height or above → guard) and shown
as jab and cross according to the stance chosen in Settings (orthodox: left jab). Hooks and uppercuts are
not counted. Elbow angle and reach use ML Kit's experimental depth (`z`, written as a fourth landmark value
in traces) when the arm has it, so a punch toward the camera is less foreshortened; a diagonal view is still
more reliable. Frames where a blurred fist loses the wrist hold the punch phase instead of resetting it.
Settings → Solo training also selects the bundled pose model: ML Kit accurate (default, better at
crossing legs, lower frame rate) or ML Kit fast. Traces record the model as `model` and punch counts as `punch`.
Settings are in `app/src/main/assets/solo-training.yaml`. Stop counting before leaving
the screen. Each new Start resets the counters. Opt-in diagnostic JSONL records
landmarks, phases and counts only (64 MiB maximum per recording; new recordings stop when the local storage budget or file-count limit is reached), in app-private `files/solo-sessions/`. No video is saved.
The files can be retrieved from a debug APK via `adb shell run-as app.bansayo.android ls files/solo-sessions`
and `adb exec-out run-as app.bansayo.android cat files/solo-sessions/<filename>`.

The recognition layer consumes timestamped source-labelled observations independently
of CameraX and ML Kit. The first version selects a single source; additional cameras
and IMUs require calibrated coordinates, clock alignment and a fusion implementation.
TODO: replay/annotation UI, session deletion/export, physical acceptance with labelled
left/right kick attempts, negatives, occlusion and a 20-minute thermal test.

### Desktop workouts

Open **Train → Workout builder** in the desktop app. The starting example repeats **Jab → Cross → Right teep** ten times. **Save JSON** exports the editable graph and the ordered movements. You can reopen the file in the builder.

Copy the JSON to your phone. In **Solo training**, tap **Import workout**, choose the file, then tap **Start workout**. The app cues each movement and advances when the camera counts it. Jab and cross use the stance selected in Settings. Left and right teep use the existing front-kick counter for the specified leg. The last import is available offline when you reopen the app. Uncheck **Use imported workout** to return to free counting.

## On-device recognition debugging

Enable **Show recognition details** in Solo training to inspect both legs' current state,
actual decision reason, geometry, gate results and configured limits without a PC.
The existing skeleton remains visible. The desktop Recognition Lab supports richer analysis.

## Live USB recognition debugging (debug APK)

Enable USB debugging, connect and authorize the phone, then run from repository root:

```bash
adb devices
python scripts/usb-kick-trace.py --output kick-test.jsonl
```

Open Solo training, enable **Live USB recognition trace**, and start counting. The terminal
shows actual pre/post state, decision reason, knee angle, normalized knee drop and ankle
lift, support-leg gates, timestamp gaps and unreliable landmark indices for every received
pose. The optional output includes full landmarks and decision traces for offline analysis.
Use a fresh output name for each run; Ctrl+C stops capture. ADB may deliver the last buffered
entry at startup or lose entries under load; use the local diagnostic recording for a more
complete capture and check its drop count. No video is saved. The opt-in live trace is hidden
in release builds. Disable it for normal training; logcat is not a lossless telemetry channel.
Thresholds remain in solo-training.yaml; no recognition thresholds were changed by this harness.
The standalone model is ML Kit, not the engine's YOLO model.

## Sensor Lab (experimental)

Open **Sensor Lab** without PC pairing. Connect the phone and ESP Mosaico to a
trusted local Wi-Fi network; note the displayed IPv4 and UDP port (default 7710).
Use the existing [Mosaico firmware](../../firmware/esp-mosaico/README.md) and set its
destination to the phone instead of the PC. The firmware still requires a rebuild
and flash to change network settings. Phone hotspot operation is not yet verified.
On Android 17, local-network restrictions may depend on OS and target SDK.

The screen shows a live checklist for listener, incoming BIMU packets, saved
body location and stationary orientation reference. Multiple devices are
identified by MAC/sensor number. Choose a device, save its placement, then
hold still and capture its reference. The reference is session-only, invalidated
on sensor reference changes, stale connections, changed assignments and on leaving Sensor Lab. This is not yet anatomical
mounting calibration. The listener closes when the screen is backgrounded.

Live diagnostics distinguish the estimated sender sample rate from the accepted receive rate, and show sequence
gaps (including gaps caused by the sender), rejected sequence packets, quaternion,
gyro, accelerometer, battery and RSSI when supplied. BMAG packets are not decoded.
UDP discovery is not authenticated; only use a trusted network. No sensor data
is sent to the PC or cloud. TODO: automatic provisioning, authenticated pairing,
clock alignment, synchronized recording, camera comparison and physical testing.

## Build

Needs the Android SDK (platform 36, build tools) and a JDK 17 or newer.

```bash
cd apps/android
./gradlew assembleDebug
```

The APK is `app/build/outputs/apk/debug/app-debug.apk`. Create `local.properties` with
`sdk.dir=...` if the SDK is not found (it is git-ignored).

## Install on a phone

1. On the phone: Settings → About phone → tap *Build number* seven times; then Developer options →
   *USB debugging* on.
2. Connect it by USB and run `adb install -r app/build/outputs/apk/debug/app-debug.apk`
   (`adb` is in the SDK's `platform-tools`). Without USB: copy the APK to the phone and open it,
   allowing installation from that source.

Debug builds are signed with the committed `debug.keystore`, so an APK from any machine or from CI
installs over the previous one and keeps the app's data. It is a public debug key: never use it to
sign a build you publish.

## Set up the engine for the phone

In the engine configuration (for example `config/local-cameras.yaml`):

```yaml
schema_version: 2
api:
  bind: 0.0.0.0:7700          # serve the home network
  lan: { enabled: true }       # needed for any non-loopback bind; requests need the token
sources:
  - id: cams
    kind: camera
    models_dir: ./models
    cameras:
      - { id: CAM1, device: 0, resolution_px: [1280, 720], rate_hz: 30, exposure_s: 0.004 }
      - { id: PHONE1, network: true, resolution_px: [1280, 720], rate_hz: 30 }   # the phone
```

Start the engine. Windows asks whether `bansayo-engine.exe` may use the network: allow
**private networks** only. The token is created in `<data_dir>/lan-token` on first start.

## Pair and use

1. Desktop → **Devices** → *Phone pairing* → **Show pairing code**.
2. Scan the QR code with the phone's camera app; it opens Bansayo's Settings already paired. Or
   open Settings (gear icon) and type the address, port and token shown there. Every screen links
   to Settings when the engine is not paired or not reachable.
3. **Camera**: hold the phone in landscape on a tripod, choose the slot (PHONE1) and *Start
   sending*. *Apply exposure* sets 1/250–1/1000 s with the chosen ISO (for kicks); the engine shows
   PHONE1 as `tracking` at about the slot's `rate_hz`.
4. **Live view**: pick a camera to see its preview with the engine's landmarks, and the session's
   state, counts and cues.
5. **Coach**: create athletes (tick consent to save sessions), make one active, create a session,
   acknowledge the safety notes, then Start / Pause / Resume / End. USB camera exposure and the
   engine's device list are in **Settings**.
6. **Train**: see the active athlete and session, open the live viewer, and browse saved
   desktop and VR sessions. A saved clinic shows the same graded set comparison as desktop Train.

## What was tested (18 November 2026)

On the Android emulator (API 36) against an engine in LAN mode on the same PC, reached through
the PC's LAN address with the token: pairing link → connect; camera streaming → PHONE1 `tracking`
at 29 Hz with pose inference; viewer → camera preview and session state; admin → athlete created
with consent and made active, session created, safety acknowledged, ended. **Not yet tested on a
physical phone**: real Wi-Fi bandwidth and latency, manual exposure on a real sensor, QR scanning
from the desktop screen.

### Combined capture

Solo training includes an optional Wi-Fi IMU input and manual left/right reference counters. Assign sensor placement in Sensor Lab first. Enable recording and IMU input before Start. The journal includes accepted BIMU packets, pose observations and reference-count changes. Sensor sample time is extended across wrap and mapped to phone elapsed time by a rolling minimum arrival offset. This is an estimate, not hardware synchronization. Camera analyzer arrival is in the same phone clock; the camera capture timestamp remains in its own clock domain. Queue drops and size limits remain visible. The camera alone produces automatic counts; IMU-only counting, fusion, replay UI and true clock alignment remain TODO. Manual marks can be entered during the session before Stop; count difference is not classification accuracy.

For updated Mosaico firmware, Sensor Lab links to the temporary board-hosted Wi-Fi setup page. The phone joins the setup network manually in Android settings; note the original training-network IP before switching. See firmware/esp-mosaico/README.md for details. No Bluetooth or automatic discovery of the setup AP is required.

After stopping a recorded session, use **Export last recording** to save its JSONL through Android's file picker. The export button is for the current activity's last finalized recording. Enter actual left/right repetitions before stopping; a manual count difference is not per-event precision/recall. Live IMU arrival spread is a transport diagnostic, not absolute synchronization error.

New pose records include a per-training-session UUID and accepted pose sequence. USB log entries above the safe payload size are omitted rather than truncated, with a visible omission count. Enable local recording alongside USB for complete evidence within the local journal limits.
