# Bansayo documentation

Bansayo is an open-source, local-first platform for capturing, reconstructing, analysing and
visualising human motion from wearable IMUs, cameras, or both.

**Status: the local PoC is implemented and undergoing final validation.** The
[implementation and validation record](architecture/platform/13-implementation-status.md) separates
completed checks from remaining validation.

## Where things are

| Folder | Contents | Dated |
|---|---|---|
| [architecture/](architecture/README.md) | How the system is designed: the numbered platform set (01–14) and the martial-arts training set with its ADRs | No |
| [design/](design/README.md) | Design system, tokens and reference screenshots | No |
| [guides/](guides/README.md) | How to install, configure and use a feature or device | No |
| [plans/](plans/README.md) | Proposals and implementation plans, by start date | Yes |
| [validation/](validation/README.md) | Test protocols, dated reports, templates and example limits | Reports |

Setup, build and run instructions are in the [root README](../README.md) and in each component:
[desktop](../apps/desktop/README.md), [VR](../apps/vr/README.md),
[Android](../apps/android/README.md), [ESP-Mosaico firmware](../firmware/esp-mosaico/README.md),
[models](../models/README.md).

## Start here

| If you want | Read |
|---|---|
| The idea and its scope | [01 — Vision and scope](architecture/platform/01-vision-and-scope.md) |
| How the engine and apps fit together | [02 — Architecture](architecture/platform/02-architecture.md) |
| What works today | [13 — Implementation status](architecture/platform/13-implementation-status.md) |
| The wire protocol and HTTP API | [04 — Contracts](architecture/platform/04-contracts.md) |
| Training, recognition and coaching | [Martial-arts architecture](architecture/martial-arts/README.md) |
| Why a decision was made | [ADR-001 – 017](architecture/platform/12-decisions.md), [ADR-018 onwards](architecture/martial-arts/adr/README.md) |
| What still needs hardware | [Validation protocols](validation/README.md#protocols) |

## Adding a document

- **File names** are lower-case with hyphens. Plans and reports start with their date,
  `YYYY-MM-DD-`. A plan with several files gets a dated folder.
- **Numbers are permanent.** Code and documents cite the platform set as `docs/NN` (`docs/04 §5` is
  section 5 of `architecture/platform/04-contracts.md`) and the training set as `martial-arts NN`.
  Never renumber; add the next number.
- **Reports are records.** Correct a report with a new dated one, not by editing its results.
- Add every new document to the README of its folder.

## One rule above all others

The system never presents a value as better than it is. Every number shown to a user or sent to a
client carries its origin (live or simulated), its provenance (measured, derived, inferred or
unavailable) and the calibration it depends on. A missing input produces a labelled gap, never a
plausible-looking fabrication.
