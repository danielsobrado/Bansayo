# Testing and acceptance

Every phase passes, from PowerShell on `F:\` with `rtk proxy`:

- `apps/desktop`: `npx tsc --noEmit -p .` and `npx vitest run` (includes `designTokens.test.ts`);
- `cargo test -p bansayo-contracts -p bansayo-training -p bansayo-engine` (target dir
  `F:\drusniel-cache\cargo-target`);
- `apps/android`: `gradlew.bat --offline :app:testDebugUnitTest`.

Only simulation is available; nothing here is validated on hardware.

## Baseline before Phase 1 (2026-12-08)

| Suite | Result | Time |
|---|---|---|
| desktop tsc | clean | 2.8 s |
| desktop vitest | 39 files, 144 tests | 4.4 s |
| cargo contracts + training | 84 tests | 34.7 s (warm) |
| cargo contracts + training + engine | all pass, 3 ignored | 183 s (warm) |
| android unit tests | 43 tests | 2.7 s (up to date) |

## Phase 1 tests

`crates/bansayo-training/src/workflow/tests.rs` (8): shipped exercises valid and cover the
builder moves and timed stations; sample workout equals its fixture and expands to the shared
station list; invalid fixtures report their codes; counting decision; safety limits across the
workout; legacy graph migration; broken graphs refused; program validation.
`content_store.rs`: shipped content loads with exercises and v2 workouts all valid.

## Slice C tests

Rust (`workflow/tests.rs`): nested-repeat workout completes with 96 items and 90 hand-counted
reps; pause inside a timed item; auto ↔ manual keeps the count; rest skip and repeat refusal;
`full_body_in_20` keeps the old runtime's 30 stations and 20 minutes, and runs to completion on
the clock alone. Desktop (`workoutStations.test.ts`): the TS station list matches the shared
fixture `jab_cross_teep.stations.json`.

## Slice D tests

`content_store::tests::saving_a_workout_assigns_a_user_id_and_versions_it` (ids, versions,
history, refusals, builder graph accepted). Engine `tests/training.rs::a_saved_workout_runs_and_saving_again_keeps_the_first_version`:
saved over HTTP, started, its session's provenance lists `user.workout.evening_combo@1` and the
exercises; saving again is version 2 and version 1 is still served.

## Slice E tests

`workoutFlow.test.ts`: the shared v1 graph fixture converts to the v2 example with the same
moves; the shared v2 fixture, a grouped tree and the example round-trip through the graph
view; insert/move/remove; editor validation messages. E2E `workout-training.spec.ts` (simulator
training rig): new workout → squat 40 s + rest 20 s → graph view → save v1, save v2 → Train now
→ follow-along shows Squat → end.

## Slice F tests

Kotlin `WorkoutTreeTest`: the shared `jab_cross_teep.json` expands to the same rows as
`jab_cross_teep.stations.json` (step, exercise, side, counting); every `invalid.json` case is
refused; a v2 strike workout imports to the same moves as the legacy graph fixture; `both` with
sets expands left then right; an unrunnable workout names its first unrunnable step. Desktop:
the `too deep` fixture is refused by the editor check.
`WorkoutTreeTest` also runs the shared workout on the phone as 96 items: timers, strikes and
stretches. A squat with sets and rest becomes manual items with a rest between them, and an
alternating teep becomes left, right, left. `WorkoutRunTest`: timed items end on their clock,
manual items end on Next.

## Full-screen coach tests

The e2e follow-along journey pauses and resumes with P, enters big screen (the coach card becomes
the full-screen element) and leaves it. `workoutStations.test.ts` checks round numbering against
the shared fixture.
