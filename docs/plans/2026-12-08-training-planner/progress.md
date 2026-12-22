# Progress

| Phase | Status |
|---|---|
| 0 Audit | Done: [architecture.md](architecture.md), baselines in [testing-and-acceptance.md](testing-and-acceptance.md) |
| 1 Foundation | Done as 14 slices A+B: contracts, 17 exercise definitions, v2 sample workout, fixtures, validation, expansion with counting decision, legacy graph migration, content store loading. Not wired to the runtime |
| 3 Runtime (14 slice C) | Done: C1 multi-item engine with manual and timed items, `count_rep`, `set_counting`; C2 engine runs v2 workouts through `Session` (recogniser per item), `full_body_in_20` on v2, `TimedWorkout` removed, FollowAlong reads v2 and exercise definitions |
| 2 Studio, slice D | Done: `POST /content/workouts` validates, assigns `user.workout.<name>` and the next version, moves the previous version to `content/history/`, rescans |
| 2 Studio, slice E | Done: the builder edits a `WorkoutV2`. Sequence view (indented list, up/down reorder, property panel), graph view drawn from the same tree, exercise picker from the content index, v1 graph files and drafts converted on open, Save / Train now, Export JSON (v2) and Export for phone (legacy strike list while Android reads only that) |
| 4 Android (14 slice F + offline execution) | Done: `WorkoutTree` checks v2 files against the exercise library bundled from `content/` (ids, sides, structure, limits) and expands them with the tree rules. The phone runs every station: strikes it can see are pose-counted, durations and rests run on a timer, other reps are hand-counted with Next (which also skips a missed strike). Files are stored as imported. Not done: secure transfer, remote displays and session sync (pending) |
| 5–10 | Not started |

Decisions taken in Phase 1:
- The user chose doc 14's tree over a graph schema.
- `ProgramDef` ships as a contract only, referencing workouts by `id@version`.
- Builder strikes are `muay_thai.jab`, `muay_thai.cross`, `muay_thai.teep` (sided).
- Migrated user workouts get a placeholder `user.workout.<name>` id until the save route
  (slice D) assigns the real one.

Decisions taken in slice C:
- Workouts tick on the engine clock (timed items end without a camera); technique sessions still
  advance on samples only, so re-analysis reproduces them. Re-analysis refuses workouts.
- Live observables for the counting decision are read once, at session creation.
- Workout sessions grade against content defaults: personal targets are per technique and side.
- `CurrentItem` gained `counting` and `counting_reason` so clients can offer a count button.
- The stored summary no longer has `blocks_completed`; the desktop shows it only for old sessions.

Decisions taken in slice D:
- Content is reloadable: `Content` holds the store behind a lock and replaces it whole on save;
  a running session keeps the definitions it started with.
- Superseded user workouts live in `data_dir/content/history/workouts/<id>@<version>.yaml`
  (not scanned); `GET /content/workouts/{id}?version=n` serves them, then session snapshots.
- A saved workout keeps its `user.` id; anything else gets `user.workout.<slug of name>`.
  Files are written as YAML, through a temp file and rename.

Decisions taken in slice E:
- The tree is the only editor state; the graph view is derived and read-only (select a node to
  edit its step). `fromGraph(toGraph(steps))` returns the same steps, and reads first-builder
  graphs too, so v1 import and the graph view share one walker.
- Reordering is by up/down buttons, not drag: keyboard-accessible and enough for now.
- Phone export keeps the old `{kind, version: 1, name, steps}` file and is offered only when the
  workout is plain strikes; slice F moves Android to v2.
- New drafts have no id; the engine assigns `user.workout.<name>` on first save.

Decisions taken in slice F:
- The phone checks structure and limits only (it has no content library); exercise ids and sides
  are checked by whether the phone can run them.
- Unit tests use the real `org.json` (test dependency): android.jar only has stubs.
- Fixed with F: the desktop editor allowed one nesting level more than the engine.
- Phone offline execution: the phone stores the imported file as is and bundles `content/`
  exercises and techniques as assets. Technique safety limits are still enforced only by the
  engine. Hardware acceptance: import `jab_cross_teep.json` on a phone, then check that the march
  timer runs 5 minutes, that jab, cross and teep advance on detected strikes, that the rest runs
  60 s, and that both stretch sides run 30 s each.
- Full-screen coach (phase 3, desktop): the follow-along card has a Big screen mode, a browser
  full-screen view with very large timer, rep count and next-move text. It also shows the round
  ("Round 2 of 3", from the outermost repeat), overall workout progress, and spoken item cues
  (browser speech, Mute voice). Keys: P starts, pauses and resumes; Enter counts a manual rep;
  F toggles big screen. Space stays with the transport bar. Not done: mobile, instructor and
  audio-only presentation modes, recording status on the coach, and demonstrations (pending).
  Hardware acceptance: on a TV at 3 m, check that the timer, rep count and next move are readable.
- Capability resolver (phase 5): `GET /training/readiness` resolves a workout against the live
  capability report (`WorkoutReadiness`), and the follow-along card shows it before Start: timed,
  counted by tracking, counted by you, with the fallback reasons. Manual fallback was already in
  the runtime. Not done: provider selection between several sources of one observable, and
  per-step optional capabilities (pending).
- Recording and review (phase 6): the manifest is provenance plus item events
  (docs/plans/2026-12-08-training-planner/session-recording.md); the workout summary shows the session timeline.
  Re-analysis and content snapshots were already in place. Not done: video review, and
  regression datasets (pending).
- Reference workflows (spec §24): shipped as `content/workouts/*.yaml`, with 11 new exercises in
  `content/exercises/general/`. Each file says it is an example, not a clinically validated
  prescription.
  - 1 `muay_thai.workout.jab_cross_teep`
  - 2 `taekwondo.workout.alternating_front_kicks`: recognised technique, alternate sides, sets
    with rest
  - 3 `general.workout.boxing_intervals`
  - 4 `general.workout.strength_circuit`: manual reps
  - 5 `general.workout.static_stretching`: groups
  - 6 `general.workout.split_flexibility`
  - 7 `general.workout.hip_mobility`
  - 8 `general.workout.single_leg_balance`: timed holds only; no balance score is claimed
  - 10 `general.workout.shadowboxing_rounds`
  - 11 `taekwondo.workout.roundhouse_assessment`: auto counting, detailed coaching, assessment
    then correction sets
  - 12 `general.workout.recovery_breathing`
  - 14 `general.workout.camera_free`: never needs tracking

  `reference_workouts_expand_with_and_without_tracking` expands all of them with nothing live
  (all reps manual) and with everything live (only technique steps tracked).
  - Blocked: 9 randomized reaction drill. The v2 tree has no random or conditional step, and
    adding one changes doc 14, which only the user should decide.
  - Blocked: 13 VR target practice. It needs VR targets in the training runtime (phase 9).
- Planner and analytics (phase 8):
  - Programs are a new content kind, `content/programs/*.yaml` (`bansayo.program/v1`, the
    existing `ProgramDef`). Weeks are 1–52, days 1–7 (Monday first), and each workout must be
    valid. The example is `general.program.foundations_four_weeks`.
  - `AthleteProfile.program` (optional: program id and start date) is set from the Train home
    Program card. The card shows the current week's sessions, with done, missed, today or
    planned against stored completed sessions, and Start for today's.
  - Adherence ("x of y planned sessions done so far") is the only plan analytic shown, because
    it is measured. Technique progress stays in the Progress workspace.
  - Not done: progression rules across weeks, editing programs in the studio, and a month
    calendar (pending).
- Adaptive coaching (phase 10), deterministic rules with written limits:
  - Already in place: tracking unavailable falls back to manual counting
    (`observables_unavailable`), and tracking loss pauses the session.
  - New `extend_rest`: the athlete asks for recovery, and the rest gets 30 s more, at most 3
    times per rest.
  - New `report_pain`: the current exercise stops (`item_completed` status `stopped`), then the
    session pauses if anything is left.
  - Each change emits an `adaptation` event with `rule`, `change` and a written `reason`, and
    the coach card shows the latest one. Pain is only ever reported by the athlete, never
    inferred from pose data.
  - Not done: rules from performance (repeated errors, then a demonstration; consistent
    performance, then a harder option), repositioning prompts from confidence, and the optional
    LLM planning assistant (pending; the deterministic base comes first, as the spec says).
- Voice (phase 7):
  - Phone: the recognizer (on-device where Android has one) now hears "start", "next"/"done"
    and "stop". "next" finishes a hand-counted or timed item hands-free. Spoken cues already
    announce every item.
  - Desktop: spoken cues (browser speech synthesis) are in place.
  - Blocked: desktop voice commands. Tauri on Windows uses WebView2, which has no speech
    recognition, so this needs an offline recognizer in the engine (for example whisper.cpp or
    Vosk plus a model download). The user must decide on that dependency.
  - Hardware acceptance: on a phone, start a workout, say "next" during a timed item and check
    that it advances, then say "stop".
- Preparation (spec §9): before Start, the follow-along card shows tracking (profile, then
  timed, tracked and manual counts with fallback reasons), recording (what this session writes,
  decided by consent and athlete defaults), and audio (voice and music). The session's existing
  readiness gates still decide when Start is allowed. Not done: a separate step-by-step wizard
  that discovers devices and asks only for the calibrations the workout needs (pending).
- Multi-device (phase 4):
  - The engine already holds the one authoritative session. The desktop, VR room and Android
    LAN viewer read the same state and events over the WebSocket. Session state and events are
    stored, so a client that disconnects does not change the session.
  - The phone's offline solo mode is a separate local runtime (now v2 workouts).
  - Not done: phone as remote controller of an engine session, secure workflow transfer over
    pairing (import is by file today), and a big-screen-only remote display route (pending).
- VR (phase 9):
  - The VR room's technique clinic (`apps/vr/scripts/clinic.gd`) already runs engine technique
    sessions with placed targets and spatial panels. That is what covers reference workflow 13
    today.
  - Not done: running v2 workouts (timed, rest, manual items) in the VR room (pending). Not
    touched in these slices, so the VR smoke tests were not rerun.
