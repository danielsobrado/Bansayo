# Implementation roadmap

Spec phases (§23) mapped onto doc 14's slices and existing code. Reordered only where code
requires it.

| Phase | Contents | Files | Depends on |
|---|---|---|---|
| 0 Audit | This folder | `docs/plans/2026-12-08-training-planner/*` | — |
| 1 Foundation (14 slices A+B) | v2 contracts, `exercises/` kind, validation, expansion, counting decision, legacy migration, `ProgramDef` contract | `bansayo-contracts/src/workflow.rs`, `bansayo-training/src/workflow/`, `content_store.rs`, `content/exercises/`, `contracts/examples/workouts/` | — |
| 3 Runtime (14 slice C), before Studio | Multi-item `ExerciseEngine`, `CountRep`, `SetCounting`, timed items, `full_body_in_20` migrated, `TimedWorkout` removed | `bansayo-training/src/exercise/*`, `session.rs`, `content/plan.rs`, `bansayo-engine/src/training/mod.rs` | 1 |
| 2 Studio (14 slices D+E) | `POST /content/workouts`, sequence editor, tree-backed graph view, v1 import in TS, exercise picker | `api/training.rs`, `workspaces/train/*` | 1; runs need 3 |
| 4 Android (14 slice F) | v2 parser and expansion against the shared fixtures | `solo/WorkoutProgram.kt` | 1 |
| 4 Android offline execution | v2 workouts with timed, manual and strike items; bundled exercise library; voice "next" | `solo/WorkoutProgram.kt`, `solo/ExerciseCatalog.kt`, `SoloTrainingActivity.kt` | 1 |
| 3 Full-screen coach | Big screen, rounds, progress, spoken cues, keys | `train/FollowAlong.tsx` | 3 |
| 5 Capability resolver | `GET /training/readiness`, preparation panel | `api/training.rs`, `FollowAlong.tsx` | 3 |
| 6 Recording review | Manifest = provenance plus item events; summary timeline | `Train.tsx`, `workoutStations.ts` | 3 |
| 8 Planner | `programs` content, `AthleteProfile.program`, Program card | `content_store.rs`, `ProgramCard.tsx`, `planner.ts` | 1 |
| 10 Adaptive | `extend_rest`, `report_pain`, `adaptation` events | `exercise/mod.rs` | 3 |
| §24 Reference workflows | 12 of 14 shipped; 9 and 13 blocked | `content/workouts/` | 1 |
| Pending | Desktop voice commands (recognizer choice), workouts in VR, phone remote control, device-discovery wizard, performance-based adaptive rules | per spec | — |

Reorder: the runtime (spec Phase 3) comes before the Studio (spec Phase 2), because the Studio's
"preview and test execution" needs one runtime, and 14 W3 removes the second one first.
