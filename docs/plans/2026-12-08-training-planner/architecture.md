# Training planner — architecture and Phase 0 audit

Source: the "Universal Training Planner, Workflow Engine and Intelligent Coach" spec (§1–§26).
The workout model is decided in [14 — Workout model](../../architecture/platform/14-workout-model.md); this folder
records the audit, the reuse map and progress against the spec's phases.

## 1. What exists (audited 2026-12-08)

| Area | Where | State |
|---|---|---|
| Desktop shell | `apps/desktop` — React 19.3, Vite 8.3, three 0.187, TypeScript 7, Vitest 5 | Workspaces under `src/workspaces/*`; engine client in `src/engine/*` (HTTP + WebSocket, query cache, stores) |
| Workout builder | `src/workspaces/train/WorkoutBuilder.tsx`, `workoutFlow.ts` | `@xyflow/react` 12 graph: start / movement / loop / finish, ports `next`/`body`/`in`/`repeat`. Four hardcoded moves. Validates and flattens to `steps`; only *Save JSON* — nothing runs it on desktop |
| Training library | `crates/bansayo-training` | Pure (ADR-018). Content types and validation (`content/`), `ExerciseEngine` (`exercise/`), `TimedWorkout` (`exercise/timed.rs`), recognition, scoring, coaching, progress |
| Engine | `crates/bansayo-engine` | Pipelines `pipeline/triangulate.rs`, `skeleton_fit.rs`, `fusion.rs`, `solve.rs`; content store `content_store.rs`; training runtime `training/mod.rs`; recording `recording/*`; SQLite store `store/*` |
| Contracts | `crates/bansayo-contracts` → `contracts/ts` (ts-rs), `contracts/examples` | Generated and checked by `tests/support/generated.rs` (`BANSAYO_BLESS=1` rewrites) |
| Content | `content/` | 1 discipline, 2 techniques (`taekwondo.ap_chagi`, `dollyeo_chagi`), 1 metric pack, 1 scoring model, 1 timed workout |
| Recognition | `src/workspaces/recognition/RecognitionLab.tsx`, `trace.ts`; `crates/bansayo-training/src/recognize`; YOLO pose in `sources/camera/pose.rs` | Lab replays USB kick traces; techniques define phases over observables |
| Devices | `sources/esp32`, `sources/slimevr`, `sources/simulated`, `sources/camera`; `workspaces/devices/*` | UDP IMUs, phone pairing by QR (`PhonePairing.tsx`, ADR-042), Device Lab |
| Recording | `crates/bansayo-engine/src/recording/{writer,reader,replay,motion}.rs` | Gated by `RecordingFlags {inputs, motion, video}` and athlete `record_defaults`; sessions snapshot content (`SessionBegin.snapshots`) |
| Android | `apps/android` — programmatic Kotlin views, `Palette` in `Ui.kt` | Solo training (`solo/*`): punch and front-kick counters, `WorkoutProgram.kt` reads the builder's `steps`, local history (`SoloHistoryStore.kt`) |
| VR | `apps/vr` (Godot), headless smoke tests in `apps/vr/tests/*.gd` | XR observation uplink, pose mirror, spatial UI |
| Design system | `design/tokens.yaml` → `scripts/design-tokens.mjs` → desktop CSS + Android `DesignTokens.kt`; `docs/design/README.md` | Graphite + steel blue (#6899C9). `designTokens.test.ts` forbids hardcoded colours |

## 2. Gap analysis against the spec

| Spec | Have | Gap |
|---|---|---|
| §3 Program → Schedule → Workout → Workflow → Exercise | Techniques; two workout runtimes; builder graph | One workout model (done: v2 tree, 14 §3); exercises without recognition (done: `exercises/`); programs as contracts only; reusable nested workflows missing |
| §4–5 Studio, node system | Graph builder with 4 moves, loop | Sequence editor, tree-backed graph view, exercise picker from content (14 slice E) |
| §6 Properties and inheritance | — | Defaults → step overrides (done). Program/workflow levels and value-origin display: later |
| §7 Universal runtime | `ExerciseEngine` (one item) + `TimedWorkout` | Done (slice C): one runtime; `Session` runs a technique or a v2 workout, items counted auto, manual (`count_rep`) or on the clock |
| §8 Capabilities | `CapabilityReport`, technique `required_observables` | Per-station counting decision, fed by the capability report at session creation (done) |
| §9 Preparation wizard | Device Lab, calibration flows | Workout-driven wizard: Phase 5 |
| §14 Recording | Recorder + snapshots | Workout, exercise and technique snapshots per workout session (done); manifest: Phase 6 |
| §18 Format | YAML content, JSON wire | Done for v2; integrity hashes exist (`hash.rs`, snapshots); mobile transfer: Phase 4 |
| §19 Visual design | Graphite + steel blue | The spec asks for sage/green accents; the user chose steel blue and asked for purple to be removed. Steel blue stays unless the user says otherwise |

## 3. Reuse map

| Need | Reuse | Do not duplicate |
|---|---|---|
| Exercise ids, names, sides | `techniques/` + new `exercises/` (one namespace) | Builder's `movements` const, Android `WorkoutMove` enum (to be removed in slices E/F) |
| Validation problems | `ContentProblem`, `problem()`, `schema_problems`, `valid_id` | — |
| Counting capability | `TechniqueDef.required_observables`, `CapabilityReport.observables` | No second capability registry |
| Recording | `RecordingFlags`, `record_defaults`, consent, snapshots | No recording settings in workout files (14 W6) |
| Graph structure rules | Legacy builder rules, ported into the v1 → v2 migration | — |
| Settings | `CoachingLevel` | — |

## 4. Dependencies

`bansayo-contracts` ← `bansayo-training` (pure) ← `bansayo-engine` (content store, runtime,
recording) ← clients (desktop via HTTP/WS; Android via LAN pairing or files; VR via XR uplink).
New code follows the same direction: types in contracts, rules in training, I/O in the engine.
