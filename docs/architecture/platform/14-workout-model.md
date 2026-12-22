# 14 — Workout model

Status: **Implemented**, slices A–F (§9); not yet accepted on hardware. One workout model shared by
the editor, the engine and the Android client. The training planner's
[progress record](../../plans/2026-12-08-training-planner/progress.md) lists what was delivered,
the decisions taken and what is pending.

The text below is the design as decided. "Today" in it means before the work started; §1 describes
the four shapes that v2 replaced. One known difference: the builder reorders steps with up/down
buttons, not by dragging (§7).

## 1. Problem

Four workout shapes exist today, and none of them can run what another one produces.

| Shape | Where | What it can express | Who runs it |
|---|---|---|---|
| `kind: "bansayo.workout", version: 1` (graph) | [workoutFlow.ts](../../../apps/desktop/src/workspaces/train/workoutFlow.ts) | React Flow nodes and edges; a fixed set of 4 moves; loops | Nobody. The builder only offers *Save JSON* |
| Same file, flattened `steps` | [WorkoutProgram.kt](../../../apps/android/app/src/main/java/app/bansayo/android/solo/WorkoutProgram.kt) | A list of the same 4 moves (its own enum) | Android solo training |
| `bansayo.workout/v1` (`WorkoutDef`) | [plan.rs](../../../crates/bansayo-training/src/content/plan.rs) | Blocks of technique items with sets, reps and rest | `ExerciseEngine`, but `compile_workout` rejects anything other than one block holding one item |
| `bansayo.timed-workout/v1` (`TimedWorkoutDef`) | `bansayo-contracts/src/training.rs`, [full_body_in_20.yaml](../../../content/workouts/full_body_in_20.yaml) | Timed stations with an instruction and an easier variant | `TimedWorkout` (`exercise/timed.rs`, since removed), a second runtime |

There are also two name clashes. The graph file's `kind` + `version` reads as `bansayo.workout`
v1, the same name as the engine schema. And `jab`, `cross` and `teep` have no content
definition, so the engine could not resolve them even if it received them.

## 2. Decisions

| # | Decision | Reason |
|---|---|---|
| W1 | One schema, `bansayo.workout/v2`, defined in `bansayo-contracts` and generated to TypeScript with ts-rs | The editor, engine and recording must agree on one model; the contract crate already exists for exactly this |
| W2 | Steps form a tree: `exercise`, `rest`, `repeat`, `group` | Covers every existing shape. Conditions, branches and random selection wait for the advanced graph (Phase 2+) |
| W3 | One runtime. `ExerciseEngine` runs a list of items; `TimedWorkout` is deleted once its content is migrated | The proposal's "do not create two execution engines" rule. Today there are two |
| W4 | Exercises are content. New kind `exercises/` for movements without a recognition definition; `techniques/` stays for movements with one | The builder's hardcoded move list and Android's enum disappear |
| W5 | How a step is counted is decided at compile time, per step, and is visible in the state: `auto` only when the exercise is a technique and its required observables are live; `manual` otherwise, with a reason | The workout runs without sensors; nothing is counted or scored from data that is not there |
| W6 | Workout-level `defaults` that a step can override. Recording is **not** a workout setting | Recording is already decided by the athlete's consent and `record_defaults`; a workout file must not be able to turn it on |
| W7 | User workouts are content: saved to the user content directory with a `user.` id and an immutable version | The content store already snapshots versions into sessions, so a recording points at the exact workout it ran |
| W8 | The graph is a view of the tree, not a second model | The sequence editor and the graph editor write the same `WorkoutV2` |

## 3. Schema `bansayo.workout/v2`

```ts
type WorkoutV2 = {
  schema: "bansayo.workout/v2";
  id: string;                 // shipped: "<discipline>.workout.<name>"; user: "user.<athlete>.<name>"
  version: number;            // assigned by the engine on save; immutable once stored
  names: ContentNames;
  defaults?: StepDefaults;
  steps: Step[];              // 1..100 at each level
};

type StepDefaults = {
  counting?: "auto" | "manual";   // default "auto"; "auto" still falls back per W5
  coaching?: CoachingLevel;       // existing contract enum
  demo?: boolean;                 // show the demonstration before the step, if the exercise has one
};

type Step =
  | { type: "exercise"; id: string; exercise: string;     // id in techniques/ or exercises/
      side?: "left" | "right" | "alternate" | "both";
      target: { reps: number } | { duration_s: number };
      sets?: number;              // default 1
      rest_s?: number;            // between sets; default 0
      time_cap_s?: number;        // reps targets only
      overrides?: StepDefaults }
  | { type: "rest"; id: string; duration_s: number }
  | { type: "repeat"; id: string; count: number; steps: Step[] }   // count 1..100
  | { type: "group"; id: string; title: string; steps: Step[] };   // a titled block: "Warm-up"
```

Limits: at most 1000 stations after expansion (today's `MAX_STEPS` in `workoutFlow.ts`), sets
within the technique's `safety.max_sets_per_session` (checked today), and a new nesting limit of 3
levels so the editor's indented list stays readable.

`side: "both"` expands to the left station followed by the right one; for a stretch that means
holding each side for `duration_s`.

Example — the builder's sample workout, plus warm-up, rest and a stretch:

```yaml
schema: bansayo.workout/v2
id: muay_thai.workout.jab_cross_teep
version: 1
names: { display: Jab, Cross, Right Teep }
defaults: { counting: auto, demo: true }
steps:
  - { type: exercise, id: warmup, exercise: general.march, target: { duration_s: 300 } }
  - type: repeat
    id: rounds
    count: 3
    steps:
      - type: repeat
        id: combo
        count: 10
        steps:
          - { type: exercise, id: jab, exercise: muay_thai.jab, target: { reps: 1 } }
          - { type: exercise, id: cross, exercise: muay_thai.cross, target: { reps: 1 } }
          - { type: exercise, id: teep, exercise: muay_thai.teep, side: right, target: { reps: 1 } }
      - { type: rest, id: round_rest, duration_s: 60 }
  - { type: exercise, id: hamstrings, exercise: general.hamstring_stretch, side: both, target: { duration_s: 30 } }
```

The format is YAML for shipped content and JSON on the wire, like every other content kind.

## 4. Exercise content kind

`content/exercises/*.yaml`, schema `bansayo.exercise/v1`:

```ts
type ExerciseDef = {
  schema: "bansayo.exercise/v1";
  id: string; version: number; names: ContentNames;
  kind: "striking" | "strength" | "cardio" | "mobility" | "stretch" | "balance" | "recovery";
  sides: Side[];              // [] when sides do not apply
  instruction: string;
  easier?: string;            // the "easier" text timed workouts carry today
};
```

An exercise step resolves `exercise` in `techniques/` first and then in `exercises/`. Ids are one
namespace across both kinds, which the content validator enforces. A technique is an exercise that
can also be recognised. Adding a recognition definition to `muay_thai.jab` later turns its steps
from manual to automatic without editing any workout.

Phase 1 ships exercise definitions for the 4 builder moves and for the stations of
`full_body_in_20`.

## 5. Compilation

`compile_workout` (in [plan.rs](../../../crates/bansayo-training/src/content/plan.rs)) becomes:

1. Validate the tree: schema, unique step ids, limits, every `exercise` resolves, sides allowed by
   the definition, safety limits.
2. Apply `defaults`, then each step's `overrides`.
3. Expand `repeat` and `side: both` into a flat list of `ItemPlan`s. Each keeps its source step
   id and its repeat indices so the position can be reported.
4. Decide counting per item (W5):
   - duration target → `timed` (completes on the clock; nothing is counted);
   - reps target, technique, `counting: auto`, required observables live → `auto`;
   - otherwise → `manual`, with a `Reason` (`no_recognition_definition`,
     `observables_unavailable`, `manual_requested`).
5. Compile `PlanTechniques` once per distinct technique and side, not per item.

`wrap()` stays: a technique plan is a one-step v2 workout. That keeps the "one execution path"
note at the top of `plan.rs` true.

## 6. Runtime changes

| Where | Change |
|---|---|
| `exercise::CompiledPlan` | `item: ItemPlan` → `items: Vec<ItemPlan>` |
| `exercise::ItemPlan` | Add `target` (reps or duration), `counting` (`auto` / `manual` / `timed`), `step_id`; `technique` becomes `Option<ContentRef>`; `required` is empty when nothing is recognised |
| `ExerciseEngine` | When the last set of an item ends, advance to the next item instead of `Completed`. `rest` items use the existing `Resting` phase. `timed` items end on `tick` like `TimedWorkout` stations do. `recognition_context().counting` is false unless the item is `auto` |
| `TrainingCommand` | Add `CountRep` (manual items: +1 rep, recorded with origin `manual`) and `SetCounting` (switch the current item between `auto` and `manual`; reps already counted are kept) |
| `session.rs` | Hold `PlanTechniques` by technique ref and switch recognisers when the item changes. Manual reps produce no technique score and no metrics |
| `PlanPosition` | Already has `block`, `item`, `set`, `round` and `step`: `item` = station index, `round` = innermost repeat iteration, `step` = source step id, `block` = enclosing group |
| `training/mod.rs` | `Plan::Workout` loads `bansayo.workout/v2` content into the same `Session` path as techniques. `RunningSession::Workout` and `create_workout` are removed with `TimedWorkout` |
| Recording | Unchanged mechanism: the workout's content snapshot already goes into `SessionBegin.snapshots`; exercise definitions are added beside it |

Tracking loss during an `auto` item keeps its current behaviour (pause after
`pause_after_tracking_loss_ms`). The pause screen offers *Continue manually*, which sends
`SetCounting`.

## 7. Clients

**Desktop builder.**
- Sequence mode becomes the default editor: an indented list of steps with drag-to-reorder, and
  a property panel for the selected step. The exercise picker reads the content index
  (`useContentIndex`), not a constant.
- The graph view renders the same tree: a `repeat` node with its body, steps connected in
  order. Editing either view edits the `WorkoutV2`. The body/return port wiring disappears,
  because a repeat's body is its child list.
- *Save* posts to a new `POST /content/workouts`. The engine validates, assigns `user.` id and
  the next version, writes it to the user content directory and rescans. *Export* still
  downloads the file.
- *Train* starts it with the existing `create({ plan: { kind: "workout", workout: id } })`.

**Android.** `WorkoutProgram.kt` parses v2 and expands the tree with the same rules
(§5 steps 1–4), counting manually or by its local pose source. It takes exercise names from
the content synced with the workout. The tree rules are small enough to implement twice. The
shared fixtures in §9 keep the Rust, TypeScript and Kotlin expansions identical.

## 8. Migration

| Input | Becomes | How |
|---|---|---|
| Graph files (`kind: "bansayo.workout", version: 1`) | v2 tree: `start → … → finish` becomes `steps`; each loop becomes `repeat` with its body; each move becomes `exercise` with `target: { reps: 1 }` | `readWorkout` detects the v1 graph and converts it on open, in TypeScript. Android accepts both for one release |
| `bansayo.workout/v1` (`WorkoutDef`) | v2 with one `exercise` step per item | The struct only ever exists through `wrap()`, so this is a code change, not a data migration |
| `bansayo.timed-workout/v1` | v2: each block becomes a `group`; items become `exercise` steps with `duration_s` targets, referencing new `exercises/` definitions; `recover` items become `rest` | `full_body_in_20.yaml` is the only file: converted by hand and checked by a test that the station list and total duration match |

Stored sessions are not rewritten. Their snapshots hold the definitions they ran with.

## 9. Delivery slices

Each slice is a mergeable change and ends with its tests passing.

| Slice | Contents | Done when |
|---|---|---|
| A. Contract and content | `WorkoutV2`, `ExerciseDef` in contracts (ts-rs); `exercises/` kind in the content store and validator; exercise definitions for the 4 moves and the timed stations; fixtures in `contracts/examples/workouts/` | Content loads; invalid fixtures report the expected problems |
| B. Compiler | Tree validation, defaults, expansion, counting decision (§5) | Fixture tests: nested repeats expand to the expected station list; limits reject; `both` expands; counting falls back to manual without observables |
| C. Runtime | `ExerciseEngine` multi-item, `CountRep`, `SetCounting`, timed items, per-technique recognisers; `full_body_in_20` migrated; `TimedWorkout` removed | Tests: nested-repeat workout runs to `Completed` under the test clock; pause/resume inside a repeat keeps the position; switching auto→manual mid-set keeps the count; a timed workout's total duration matches the old runtime |
| D. Save route | `POST /content/workouts` with validation, `user.` ids and version assignment | A saved workout can be started and its session snapshot holds that version; saving again creates version 2 and leaves version 1 intact |
| E. Editor | Sequence mode, graph view of the same tree, v1 graph import, exercise picker from content | `workoutFlow.test.ts` covers v1 → v2 conversion and both views round-tripping the same model |
| F. Android | v2 parser and expansion against the shared fixtures | Kotlin test expands every fixture to the same station list as Rust |

A–C carry the risk; D–F are mostly wiring. A and B can merge before C, because nothing runs the
new compiler until C does.

## 10. Not in Phase 1

Program, schedule and planner levels; conditions, branches, random selection and adaptive rules;
voice commands and spoken coaching; capability negotiation beyond "observables live or not";
property inheritance above the workout. Each attaches without a schema break: new `Step`
variants, new `StepDefaults` keys, or a program schema that references workouts by
`id@version`.

## 11. Open questions

1. Should `target: { reps: 1 }` combination steps (jab, cross, teep) be one `exercise` step per
   strike, as above, or a `combination` exercise that recognition treats as one rep? The
   above is enough for manual counting. Automatic counting of mixed strikes needs a
   recognition decision first.
2. Does Android receive workouts only by file and desktop sync, or also from a shipped content
   bundle? This decides whether Android needs the `exercises/` definitions offline.
3. Is the "easier" text also wanted on technique steps (a regression to a simpler drill), or
   does that wait for adaptive rules?
