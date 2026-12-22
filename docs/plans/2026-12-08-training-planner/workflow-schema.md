# Workflow schema

The schema is defined in [14 — Workout model §3–§5](../../architecture/platform/14-workout-model.md) and implemented in:

| Part | File |
|---|---|
| Types (`WorkoutV2`, `Step`, `StepDefaults`, `ExerciseDef`, `ProgramDef`) | `crates/bansayo-contracts/src/workflow.rs` → `contracts/ts/*.ts` |
| Validation, inheritance, expansion, counting, migration | `crates/bansayo-training/src/workflow/mod.rs` |
| Content loading | `crates/bansayo-engine/src/content_store.rs` (`exercises/`; `workouts/` dispatches on `schema`) |
| Shared fixtures (Rust, TS and Kotlin) | `contracts/examples/workouts/` |

## Rules as implemented

- `schema: bansayo.workout/v2`; other `bansayo.workout/*` majors are `unsupported_major`.
- Step ids: 1–100 of `[A-Za-z0-9_-]`, unique across the whole tree (legacy node ids are UUIDs).
- 1–100 steps per level; repeats and groups nest at most 3 levels (`too_deep`).
- `repeat.count` 1–100; `rest.duration_s` 1–600; reps 1–1000; `duration_s` 1–3600; sets 1–20;
  `rest_s` 0–600; `time_cap_s` only with a reps target.
- `side` must be allowed by the exercise's `sides`; `alternate` and `both` need both.
- At most 1000 stations after expansion (`too_many_stations`).
- Technique safety: reps ≤ `max_reps_per_set` per step; total sets per technique over the
  whole expanded workout ≤ `max_sets_per_session`.

## Inheritance

`defaults` → step `overrides`, key by key (`counting`, `coaching`, `demo`). The spec's higher
levels (program → workout → workflow) attach when programs and reusable workflows exist.

## Migration

| Input | Handling |
|---|---|
| Builder graph (`kind: bansayo.workout`, `version: 1`) | `read_workout` walks start → finish; loop → `repeat`; movement → exercise step, `reps: 1`; `left_teep`/`right_teep` → `muay_thai.teep` with a side. Graph errors keep the builder's messages. Tested: the builder example yields the same 30 moves as its `steps` |
| `bansayo.timed-workout/v1` | Retired in slice C. `full_body_in_20` is v2 (version 2); a test pins its 30 stations and 20 minutes to the old runtime's |
| `bansayo.workout/v1` (`WorkoutDef`) | Code-only: a technique session is wrapped as a one-item workout |

The TypeScript migration the editor needs (14 slice E) must match the Rust one; the fixture
`legacy_graph_v1.json` is the shared check.

## Programs (`bansayo.program/v1`)

```yaml
schema: bansayo.program/v1
id: general.program.foundations_four_weeks
version: 1
names: { display: "Foundations: Four Weeks" }
schedule:
  weeks: 4            # 1–52
  sessions:
    - { week: 1, day: 1, workout: general.workout.camera_free }   # day 1 = Monday
```

An athlete follows one program from a start date: week 1 begins on the Monday on or before that
date. A session counts as done when a completed session of that workout started on that day.
