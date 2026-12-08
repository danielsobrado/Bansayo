# Implementation roadmap

Spec phases (§23) mapped onto doc 14's slices and existing code. Reordered only where code
requires it.

| Phase | Contents | Files | Depends on |
|---|---|---|---|
| 0 Audit | This folder | `docs/training/*` | — |
| 1 Foundation (14 slices A+B) | v2 contracts, `exercises/` kind, validation, expansion, counting decision, legacy migration, `ProgramDef` contract | `bansayo-contracts/src/workflow.rs`, `bansayo-training/src/workflow/`, `content_store.rs`, `content/exercises/`, `contracts/examples/workouts/` | — |
| 3 Runtime (14 slice C), before Studio | Multi-item `ExerciseEngine`, `CountRep`, `SetCounting`, timed items, `full_body_in_20` migrated, `TimedWorkout` removed | `bansayo-training/src/exercise/*`, `session.rs`, `content/plan.rs`, `bansayo-engine/src/training/mod.rs` | 1 |
| 2 Studio (14 slices D+E) | `POST /content/workouts`, sequence editor, tree-backed graph view, v1 import in TS, exercise picker | `api/training.rs`, `workspaces/train/*` | 1; runs need 3 |
| 4 Android (14 slice F) | v2 parser and expansion against the shared fixtures | `solo/WorkoutProgram.kt` | 1 |
| 5–10 | Tracking, recording manifest, voice, planner, VR, adaptive | per spec | 3 |

Reorder: the runtime (spec Phase 3) comes before the Studio (spec Phase 2), because the Studio's
"preview and test execution" needs one runtime, and 14 W3 removes the second one first.
