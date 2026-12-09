# Session recording

Recording is not a workout setting (14 W6). Consent and `AthleteProfile.record_defaults`
(`RecordingFlags {inputs, motion, video}`) decide what is written; a workout file cannot turn
capture on.

Already in place: `recording/writer.rs` and `reader.rs`, replay, and content snapshots in
`SessionBegin.snapshots`, so a session points at the exact definitions it ran.

A workout session snapshots the workout, every exercise it uses and, for techniques, what a
technique session would (`ContentStore::workout_snapshots`).

Recording manifest (phase 6) is made from parts that already exist:
- `GET /training/sessions/{id}/provenance`: engine version, analysis revisions, origin,
  capability profile, tracking configuration and calibration set, content refs with hashed
  snapshots, and `reanalysis_of`.
- `GET /training/sessions/{id}/events`: `item_started` (step, exercise, counting, target, reason)
  and `item_completed` (status) on the session timebase. These are the step boundaries.
- `POST /training/sessions/{id}/reanalyse`: re-runs stored motion through the current analysis
  and gives a new session that points at the original.

Review: the workout summary shows a Timeline table built from those events
(`sessionTimeline`): start offset, item, duration, counting and result. Not done: video in
the review, and regression datasets built from stored sessions (pending).

Open point for the user: the spec's §18 example has `defaults.recording` with `if_available`
values. If wanted, it can be added as a request that consent can only narrow.
