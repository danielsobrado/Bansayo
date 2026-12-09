# Capability model

Implements 14 W5 without a new registry.

- Inputs: the engine's `CapabilityReport` (`observables[].state`) and each technique's
  `required_observables`.
- `expand(workout, catalog, live)` decides per station:
  - duration target or rest → `timed` (completes on the clock; nothing counted);
  - reps target, technique, counting not `manual`, every required observable live → `auto`;
  - otherwise `manual` with a `Reason`: `manual_requested`, `no_recognition_definition` or
    `observables_unavailable` (subject = the first missing observable).
- Nothing is counted or scored from data that is not there.
- Resolver: `GET /api/v1/training/readiness?workout=<id>` runs the same expansion against the
  live `CapabilityReport` and returns a `WorkoutReadiness`: profile, plus for each station its
  counting (absent = timed) and fallback reason. Before a class starts, the desktop shows how many
  stations are timed, counted by tracking or counted by the athlete, and the distinct reasons.
  Adding hardware changes the answer without editing the workout.
- The phone has no capability report. Its own rule is: strikes its pose model counts, otherwise
  timed or manual (`WorkoutProgram.kt`).
- Not yet: optional capabilities per step, choosing between several providers of one observable
  (the engine's feature table picks one today), and a per-device registry of recognition adapters.
