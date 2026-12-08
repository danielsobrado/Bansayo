# Session recording

Recording is not a workout setting (14 W6). Consent and `AthleteProfile.record_defaults`
(`RecordingFlags {inputs, motion, video}`) decide what is written; a workout file cannot turn
capture on.

Already in place: `recording/writer.rs` and `reader.rs`, replay, and content snapshots in
`SessionBegin.snapshots`, so a session points at the exact definitions it ran.

A workout session snapshots the workout, every exercise it uses and, for techniques, what a
technique session would (`ContentStore::workout_snapshots`). Phase 6: the spec's recording
manifest (step boundaries on the session timebase), timeline review and re-analysis.

Open point for the user: the spec's §18 example has `defaults.recording` with `if_available`
values. If wanted, it can be added as a request that consent can only narrow.
