# Progress

| Phase | Status |
|---|---|
| 0 Audit | Done: [architecture.md](architecture.md), baselines in [testing-and-acceptance.md](testing-and-acceptance.md) |
| 1 Foundation | Done as 14 slices A+B: contracts, 17 exercise definitions, v2 sample workout, fixtures, validation, expansion with counting decision, legacy graph migration, content store loading. Not wired to the runtime |
| 2–10 | Not started |

Decisions taken in Phase 1:
- The user chose doc 14's tree over a graph schema.
- `ProgramDef` ships as a contract only, referencing workouts by `id@version`.
- Builder strikes are `muay_thai.jab`, `muay_thai.cross`, `muay_thai.teep` (sided).
- Migrated user workouts get a placeholder `user.workout.<name>` id until the save route
  (slice D) assigns the real one.
