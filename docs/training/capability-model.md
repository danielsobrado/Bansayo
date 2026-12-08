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
- Not yet: the preparation wizard (§9), optional capabilities, provider selection (Phase 5).
