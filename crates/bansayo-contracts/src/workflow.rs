//! Workouts as a tree of steps (`bansayo.workout/v2`), exercise definitions
//! (`bansayo.exercise/v1`) and programs (`bansayo.program/v1`). See docs/architecture/platform/14-workout-model.md.
//!
//! Recording is not a workout setting (14 W6): the athlete's consent and `record_defaults` decide.
use crate::{CoachingLevel, ContentNames, Side};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub const WORKOUT_V2_SCHEMA: &str = "bansayo.workout/v2";
pub const EXERCISE_SCHEMA: &str = "bansayo.exercise/v1";
pub const PROGRAM_SCHEMA: &str = "bansayo.program/v1";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct WorkoutV2 {
    pub schema: String,
    pub id: String,
    pub version: u32,
    pub names: ContentNames,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub defaults: Option<StepDefaults>,
    pub steps: Vec<Step>,
}

/// Workout-wide settings a step may override (14 §3).
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct StepDefaults {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub counting: Option<CountingMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub coaching: Option<CoachingLevel>,
    /// Show the demonstration before the step, if the exercise has one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub demo: Option<bool>,
}

/// Requested counting. `auto` still falls back to manual when nothing can recognise the step.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum CountingMode {
    Auto,
    Manual,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Step {
    Exercise(ExerciseStep),
    Rest(RestStep),
    Repeat(RepeatStep),
    Group(GroupStep),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct ExerciseStep {
    pub id: String,
    /// Id in `techniques/` or `exercises/`.
    pub exercise: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub side: Option<StepSide>,
    pub target: StepTarget,
    /// Default 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub sets: Option<u32>,
    /// Rest between sets; default 0.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub rest_s: Option<u32>,
    /// Reps targets only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub time_cap_s: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub overrides: Option<StepDefaults>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum StepSide {
    Left,
    Right,
    Alternate,
    /// The left station followed by the right one.
    Both,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(untagged)]
pub enum StepTarget {
    Reps { reps: u32 },
    Duration { duration_s: u32 },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct RestStep {
    pub id: String,
    pub duration_s: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct RepeatStep {
    pub id: String,
    /// 1–100.
    pub count: u32,
    pub steps: Vec<Step>,
}

/// A titled block, e.g. "Warm-up".
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct GroupStep {
    pub id: String,
    pub title: String,
    pub steps: Vec<Step>,
}

/// A movement without a recognition definition (14 §4). Ids share one namespace with techniques.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct ExerciseDef {
    pub schema: String,
    pub id: String,
    pub version: u32,
    pub names: ContentNames,
    pub kind: ExerciseKind,
    /// Empty when sides do not apply.
    #[serde(default)]
    pub sides: Vec<Side>,
    pub instruction: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub easier: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
pub enum ExerciseKind {
    Striking,
    Strength,
    Cardio,
    Mobility,
    Stretch,
    Balance,
    Recovery,
}

/// A multi-week plan of workouts; contract only until the planner phase.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct ProgramDef {
    pub schema: String,
    pub id: String,
    pub version: u32,
    pub names: ContentNames,
    pub schedule: ProgramSchedule,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct ProgramSchedule {
    pub weeks: u32,
    pub sessions: Vec<ScheduledWorkout>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(deny_unknown_fields)]
pub struct ScheduledWorkout {
    /// 1-based week of the program.
    pub week: u32,
    /// 1 = Monday … 7 = Sunday.
    pub day: u32,
    /// Workout id, optionally `id@version`.
    pub workout: String,
}

/// How one station will run with what is live now (spec §8: capability resolver).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct StationReadiness {
    pub step: String,
    /// `null` for a rest.
    pub exercise: Option<String>,
    pub side: Option<StepSide>,
    /// Absent for items that end on the clock.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub counting: Option<CountingMode>,
    /// Why a reps item falls back to manual counting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    pub reason: Option<crate::Reason>,
}

/// `GET /training/readiness?workout=`: the workout resolved against the live capability report.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
pub struct WorkoutReadiness {
    pub workout: String,
    pub version: u32,
    pub profile: crate::CapabilityProfileId,
    pub stations: Vec<StationReadiness>,
}
