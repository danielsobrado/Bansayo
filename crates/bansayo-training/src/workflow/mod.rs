//! `bansayo.workout/v2` (docs/architecture/platform/14-workout-model.md): validation, step-setting inheritance,
//! expansion into stations with a per-station counting decision (14 W5), migration of the
//! desktop builder's graph files, exercise and program validation.
use crate::content::types::TechniqueDef;
use crate::content::validate::{Library, problem, schema_problems, valid_id};
use bansayo_contracts::*;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};

#[cfg(test)]
mod tests;

pub const MAX_STEPS_PER_LEVEL: usize = 100;
pub const MAX_DEPTH: usize = 3;
pub const MAX_REPEATS: u32 = 100;
pub const MAX_STATIONS: usize = 1000;
pub const MAX_WEEKS: u32 = 52;

/// Builder movement ids of the legacy graph and the exercise and side each becomes.
pub const LEGACY_MOVES: &[(&str, &str, Option<StepSide>)] = &[
    ("jab", "muay_thai.jab", None),
    ("cross", "muay_thai.cross", None),
    ("left_teep", "muay_thai.teep", Some(StepSide::Left)),
    ("right_teep", "muay_thai.teep", Some(StepSide::Right)),
];

/// An exercise id resolved in `techniques/` first, then `exercises/` (14 §4).
#[derive(Debug, Clone, Copy)]
pub enum Resolved<'a> {
    Technique(&'a TechniqueDef),
    Exercise(&'a ExerciseDef),
}

impl Resolved<'_> {
    pub fn sides(&self) -> &[Side] {
        match self {
            Resolved::Technique(t) => &t.sides,
            Resolved::Exercise(e) => &e.sides,
        }
    }
}

/// Techniques and exercise definitions: one id namespace.
#[derive(Debug, Clone, Copy)]
pub struct Catalog<'a> {
    pub library: &'a Library,
    pub exercises: &'a BTreeMap<String, ExerciseDef>,
}

impl<'a> Catalog<'a> {
    pub fn resolve(&self, id: &str) -> Option<Resolved<'a>> {
        self.library
            .techniques
            .get(id)
            .map(Resolved::Technique)
            .or_else(|| self.exercises.get(id).map(Resolved::Exercise))
    }
}

/// A step's own settings over the workout's defaults.
pub fn overlay(defaults: &StepDefaults, own: Option<&StepDefaults>) -> StepDefaults {
    let Some(own) = own else {
        return defaults.clone();
    };
    StepDefaults {
        counting: own.counting.or(defaults.counting),
        coaching: own.coaching.or(defaults.coaching),
        demo: own.demo.or(defaults.demo),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Counting {
    Auto,
    Manual,
    /// Ends on the clock; nothing is counted. Rests and duration targets.
    Timed,
}

/// One entry of the flat list a workout runs as.
#[derive(Debug, Clone, PartialEq)]
pub struct Station {
    /// Source step id.
    pub step: String,
    /// `None` for a rest.
    pub exercise: Option<String>,
    /// `both` is expanded; `alternate` stays.
    pub side: Option<StepSide>,
    pub target: StepTarget,
    pub sets: u32,
    pub rest_s: u32,
    pub time_cap_s: Option<u32>,
    pub settings: StepDefaults,
    pub counting: Counting,
    /// Why a reps target is counted manually.
    pub reason: Option<Reason>,
    /// Title of the innermost enclosing group.
    pub group: Option<String>,
    /// 0-based iteration of each enclosing repeat, outermost first.
    pub rounds: Vec<u32>,
}

fn reason(code: &str, subject: Option<String>, message: &str) -> Option<Reason> {
    Some(Reason {
        code: code.into(),
        subject,
        message: message.into(),
    })
}

/// Decides counting for a reps target (14 W5). `live` says whether an observable is available.
fn counting(
    settings: &StepDefaults,
    resolved: Resolved,
    live: &dyn Fn(&str) -> bool,
) -> (Counting, Option<Reason>) {
    if settings.counting == Some(CountingMode::Manual) {
        return (
            Counting::Manual,
            reason(
                "manual_requested",
                None,
                "Counted by hand, as the workout asks.",
            ),
        );
    }
    let Resolved::Technique(t) = resolved else {
        return (
            Counting::Manual,
            reason(
                "no_recognition_definition",
                None,
                "This exercise cannot be recognised yet; count it by hand.",
            ),
        );
    };
    match t.required_observables.iter().find(|o| !live(o)) {
        Some(o) => (
            Counting::Manual,
            reason(
                "observables_unavailable",
                Some(o.clone()),
                "The current setup cannot observe this movement; count it by hand.",
            ),
        ),
        None => (Counting::Auto, None),
    }
}

struct Expander<'a> {
    catalog: Catalog<'a>,
    defaults: StepDefaults,
    live: &'a dyn Fn(&str) -> bool,
    out: Vec<Station>,
}

impl Expander<'_> {
    fn steps(
        &mut self,
        steps: &[Step],
        group: Option<&str>,
        rounds: &[u32],
    ) -> Result<(), ContentProblem> {
        for step in steps {
            match step {
                Step::Rest(r) => self.push(Station {
                    step: r.id.clone(),
                    exercise: None,
                    side: None,
                    target: StepTarget::Duration {
                        duration_s: r.duration_s,
                    },
                    sets: 1,
                    rest_s: 0,
                    time_cap_s: None,
                    settings: self.defaults.clone(),
                    counting: Counting::Timed,
                    reason: None,
                    group: group.map(String::from),
                    rounds: rounds.to_vec(),
                })?,
                Step::Exercise(e) => {
                    let resolved = self.catalog.resolve(&e.exercise).ok_or_else(|| {
                        problem(
                            "steps",
                            "unknown_exercise",
                            format!("\"{}\" is not a technique or exercise", e.exercise),
                        )
                    })?;
                    let settings = overlay(&self.defaults, e.overrides.as_ref());
                    let (counting, why) = match e.target {
                        StepTarget::Duration { .. } => (Counting::Timed, None),
                        StepTarget::Reps { .. } => counting(&settings, resolved, self.live),
                    };
                    let sides: &[Option<StepSide>] = match e.side {
                        Some(StepSide::Both) => &[Some(StepSide::Left), Some(StepSide::Right)],
                        _ => &[e.side],
                    };
                    for side in sides {
                        self.push(Station {
                            step: e.id.clone(),
                            exercise: Some(e.exercise.clone()),
                            side: *side,
                            target: e.target,
                            sets: e.sets.unwrap_or(1),
                            rest_s: e.rest_s.unwrap_or(0),
                            time_cap_s: e.time_cap_s,
                            settings: settings.clone(),
                            counting,
                            reason: why.clone(),
                            group: group.map(String::from),
                            rounds: rounds.to_vec(),
                        })?;
                    }
                }
                Step::Repeat(r) => {
                    for i in 0..r.count {
                        let mut inner = rounds.to_vec();
                        inner.push(i);
                        self.steps(&r.steps, group, &inner)?;
                    }
                }
                Step::Group(g) => self.steps(&g.steps, Some(&g.title), rounds)?,
            }
        }
        Ok(())
    }

    fn push(&mut self, s: Station) -> Result<(), ContentProblem> {
        if self.out.len() == MAX_STATIONS {
            return Err(problem(
                "steps",
                "too_many_stations",
                "use at most 1000 stations after expansion",
            ));
        }
        self.out.push(s);
        Ok(())
    }
}

/// Flattens the tree into stations, in order. Assumes `validate_workout` passed, except for the
/// station limit, which it enforces.
pub fn expand(
    def: &WorkoutV2,
    catalog: Catalog,
    live: &dyn Fn(&str) -> bool,
) -> Result<Vec<Station>, ContentProblem> {
    let mut x = Expander {
        catalog,
        defaults: def.defaults.clone().unwrap_or_default(),
        live,
        out: vec![],
    };
    x.steps(&def.steps, None, &[])?;
    Ok(x.out)
}

fn step_id(id: &str) -> bool {
    (1..=100).contains(&id.len())
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}

fn check_range(out: &mut Vec<ContentProblem>, path: &str, v: Option<u32>, lo: u32, hi: u32) {
    if v.is_some_and(|v| !(lo..=hi).contains(&v)) {
        out.push(problem(path, "out_of_range", format!("must be {lo}–{hi}")));
    }
}

fn validate_steps(
    steps: &[Step],
    path: &str,
    depth: usize,
    catalog: Catalog,
    ids: &mut BTreeSet<String>,
    out: &mut Vec<ContentProblem>,
) {
    if steps.is_empty() || steps.len() > MAX_STEPS_PER_LEVEL {
        out.push(problem(path, "step_count", "each level holds 1–100 steps"));
    }
    for (i, step) in steps.iter().enumerate() {
        let p = format!("{path}[{i}]");
        let id = match step {
            Step::Exercise(e) => &e.id,
            Step::Rest(r) => &r.id,
            Step::Repeat(r) => &r.id,
            Step::Group(g) => &g.id,
        };
        if !step_id(id) {
            out.push(problem(
                format!("{p}.id"),
                "invalid_step_id",
                "step ids are 1–100 letters, digits, _ or -",
            ));
        } else if !ids.insert(id.clone()) {
            out.push(problem(
                format!("{p}.id"),
                "duplicate_step_id",
                format!("step id \"{id}\" is used twice"),
            ));
        }
        match step {
            Step::Rest(r) => {
                check_range(out, &format!("{p}.duration_s"), Some(r.duration_s), 1, 600)
            }
            Step::Repeat(r) => {
                check_range(out, &format!("{p}.count"), Some(r.count), 1, MAX_REPEATS);
                nested(&r.steps, &p, depth, catalog, ids, out);
            }
            Step::Group(g) => {
                if g.title.trim().is_empty() {
                    out.push(problem(
                        format!("{p}.title"),
                        "missing_title",
                        "give the group a title",
                    ));
                }
                nested(&g.steps, &p, depth, catalog, ids, out);
            }
            Step::Exercise(e) => exercise_step(e, &p, catalog, out),
        }
    }
}

fn nested(
    steps: &[Step],
    p: &str,
    depth: usize,
    catalog: Catalog,
    ids: &mut BTreeSet<String>,
    out: &mut Vec<ContentProblem>,
) {
    if depth + 1 > MAX_DEPTH {
        out.push(problem(
            p,
            "too_deep",
            "nest repeats and groups at most 3 levels",
        ));
    } else {
        validate_steps(steps, &format!("{p}.steps"), depth + 1, catalog, ids, out);
    }
}

fn exercise_step(e: &ExerciseStep, p: &str, catalog: Catalog, out: &mut Vec<ContentProblem>) {
    match e.target {
        StepTarget::Reps { reps } => {
            check_range(out, &format!("{p}.target.reps"), Some(reps), 1, 1000)
        }
        StepTarget::Duration { duration_s } => {
            check_range(
                out,
                &format!("{p}.target.duration_s"),
                Some(duration_s),
                1,
                3600,
            );
            if e.time_cap_s.is_some() {
                out.push(problem(
                    format!("{p}.time_cap_s"),
                    "cap_without_reps",
                    "a time cap applies to reps targets only",
                ));
            }
        }
    }
    check_range(out, &format!("{p}.sets"), e.sets, 1, 20);
    check_range(out, &format!("{p}.rest_s"), e.rest_s, 0, 600);
    check_range(out, &format!("{p}.time_cap_s"), e.time_cap_s, 1, 3600);
    let Some(resolved) = catalog.resolve(&e.exercise) else {
        out.push(problem(
            format!("{p}.exercise"),
            "unknown_exercise",
            format!("\"{}\" is not a technique or exercise", e.exercise),
        ));
        return;
    };
    let sides = resolved.sides();
    let ok = match e.side {
        None => true,
        Some(StepSide::Left) => sides.contains(&Side::Left),
        Some(StepSide::Right) => sides.contains(&Side::Right),
        Some(StepSide::Alternate | StepSide::Both) => {
            sides.contains(&Side::Left) && sides.contains(&Side::Right)
        }
    };
    if !ok {
        out.push(problem(
            format!("{p}.side"),
            "side_not_allowed",
            format!("\"{}\" does not allow this side", e.exercise),
        ));
    }
    if let (Resolved::Technique(t), StepTarget::Reps { reps }) = (resolved, e.target)
        && reps > t.safety.max_reps_per_set
    {
        out.push(problem(
            format!("{p}.target.reps"),
            "safety_limit",
            format!(
                "{} allows at most {} reps per set",
                t.id, t.safety.max_reps_per_set
            ),
        ));
    }
}

/// Every problem of a workout; empty when it can run.
pub fn validate_workout(def: &WorkoutV2, catalog: Catalog) -> Vec<ContentProblem> {
    let mut out = schema_problems(&def.schema, WORKOUT_V2_SCHEMA);
    if !valid_id(&def.id) || def.version == 0 {
        out.push(problem(
            "id",
            "invalid_header",
            "a workout needs a dotted lower-case id and a version from 1",
        ));
    }
    let title = def.names.display.trim();
    if title.is_empty() || title.chars().count() > 80 {
        out.push(problem(
            "names.display",
            "invalid_name",
            "enter a workout name of up to 80 characters",
        ));
    }
    validate_steps(
        &def.steps,
        "steps",
        1,
        catalog,
        &mut BTreeSet::new(),
        &mut out,
    );
    if !out.is_empty() {
        return out;
    }
    match expand(def, catalog, &|_| false) {
        Err(p) => out.push(p),
        Ok(stations) => {
            // Session-wide set limit per technique, counted over every expanded station.
            let mut sets: BTreeMap<&str, u32> = BTreeMap::new();
            for s in &stations {
                if let Some(x) = &s.exercise {
                    *sets.entry(x).or_default() += s.sets;
                }
            }
            for (id, n) in sets {
                if let Some(Resolved::Technique(t)) = catalog.resolve(id)
                    && n > t.safety.max_sets_per_session
                {
                    out.push(problem(
                        "steps",
                        "safety_limit",
                        format!(
                            "{id} allows at most {} sets per session; this workout has {n}",
                            t.safety.max_sets_per_session
                        ),
                    ));
                }
            }
        }
    }
    out
}

/// Problems of one exercise definition. `techniques` holds the ids it must not collide with.
pub fn validate_exercise(
    def: &ExerciseDef,
    technique_ids: &BTreeSet<String>,
) -> Vec<ContentProblem> {
    let mut out = schema_problems(&def.schema, EXERCISE_SCHEMA);
    if !valid_id(&def.id) || def.version == 0 || def.names.display.trim().is_empty() {
        out.push(problem(
            "id",
            "invalid_header",
            "an exercise needs an id, version and name",
        ));
    }
    if technique_ids.contains(&def.id) {
        out.push(problem(
            "id",
            "duplicate_id",
            format!("\"{}\" is already a technique", def.id),
        ));
    }
    if def.instruction.trim().is_empty() {
        out.push(problem(
            "instruction",
            "missing_instruction",
            "describe how to do the exercise",
        ));
    }
    if def.sides.len() != def.sides.iter().collect::<BTreeSet<_>>().len() {
        out.push(problem("sides", "duplicate_side", "list each side once"));
    }
    out
}

/// Problems of a program; `workouts` holds the ids it may schedule.
pub fn validate_program(def: &ProgramDef, workouts: &BTreeSet<String>) -> Vec<ContentProblem> {
    let mut out = schema_problems(&def.schema, PROGRAM_SCHEMA);
    if !valid_id(&def.id) || def.version == 0 || def.names.display.trim().is_empty() {
        out.push(problem(
            "id",
            "invalid_header",
            "a program needs an id, version and name",
        ));
    }
    let weeks = def.schedule.weeks;
    if !(1..=MAX_WEEKS).contains(&weeks) {
        out.push(problem(
            "schedule.weeks",
            "out_of_range",
            "a program runs 1–52 weeks",
        ));
    }
    if def.schedule.sessions.is_empty() {
        out.push(problem(
            "schedule.sessions",
            "missing_items",
            "schedule at least one workout",
        ));
    }
    for (i, s) in def.schedule.sessions.iter().enumerate() {
        let path = format!("schedule.sessions[{i}]");
        if !(1..=weeks).contains(&s.week) || !(1..=7).contains(&s.day) {
            out.push(problem(
                &path,
                "out_of_range",
                "week must be within the program and day 1–7",
            ));
        }
        let id = s.workout.split('@').next().unwrap_or_default();
        if !workouts.contains(id) {
            out.push(problem(
                format!("{path}.workout"),
                "unknown_workout",
                format!("\"{id}\" is not a known workout"),
            ));
        }
    }
    out
}

/// `user.workout.<slug of name>`: the id a user workout gets when it has no `user.` id yet (14 W7).
pub fn user_workout_id(name: &str) -> String {
    let mut slug = String::new();
    for c in name.to_lowercase().chars() {
        if c.is_ascii_alphanumeric() {
            slug.push(c);
        } else if !slug.is_empty() && !slug.ends_with('_') {
            slug.push('_');
        }
    }
    let slug = slug.trim_end_matches('_');
    let slug = if slug.starts_with(|c: char| c.is_ascii_lowercase()) {
        slug.to_string()
    } else {
        format!("w{slug}")
    };
    format!("user.workout.{}", &slug[..slug.len().min(60)])
}

/// Reads a workout document. Desktop builder graphs (`kind: bansayo.workout`, `version: 1`)
/// become v2 trees: the start→finish path is the step list, each loop a `repeat` holding its
/// body, each movement an exercise step with `reps: 1`. Their `steps` cache is ignored.
pub fn read_workout(value: &Value) -> Result<WorkoutV2, ContentProblem> {
    if value.get("schema").is_some() {
        return serde_json::from_value(value.clone())
            .map_err(|e| problem("", "invalid_workout", e.to_string()));
    }
    let bad = |msg: &str| problem("", "unsupported_workout", msg);
    if value.get("kind").and_then(Value::as_str) != Some("bansayo.workout")
        || value.get("version").and_then(Value::as_u64) != Some(1)
    {
        return Err(bad("this file is not a supported Bansayo workout"));
    }
    let empty = vec![];
    let list = |k: &str| value.get(k).and_then(Value::as_array).unwrap_or(&empty);
    fn text<'v>(v: &'v Value, k: &str) -> &'v str {
        v.get(k).and_then(Value::as_str).unwrap_or_default()
    }
    let nodes: HashMap<&str, &Value> = list("nodes").iter().map(|n| (text(n, "id"), n)).collect();
    if nodes.len() != list("nodes").len() || nodes.len() > MAX_STEPS_PER_LEVEL {
        return Err(bad("use at most 100 nodes with unique ids"));
    }
    let mut next: HashMap<(&str, &str), (&str, &str)> = HashMap::new();
    for e in list("edges") {
        if next
            .insert(
                (text(e, "source"), text(e, "sourceHandle")),
                (text(e, "target"), text(e, "targetHandle")),
            )
            .is_some()
        {
            return Err(bad("each handle accepts one connection"));
        }
    }
    let start = nodes
        .values()
        .find(|n| text(n, "type") == "start")
        .ok_or_else(|| bad("the workout has no start"))?;
    let mut visited = BTreeSet::new();

    fn walk<'v>(
        from: (&'v str, &'v str),
        loop_id: Option<&str>,
        nodes: &HashMap<&'v str, &'v Value>,
        next: &HashMap<(&'v str, &'v str), (&'v str, &'v str)>,
        visited: &mut BTreeSet<&'v str>,
    ) -> Result<Vec<Step>, ContentProblem> {
        let bad = |msg: &str| problem("", "unsupported_workout", msg);
        let mut steps = vec![];
        let mut at = from;
        loop {
            let Some(&(target, port)) = next.get(&at) else {
                return Err(bad(if loop_id.is_some() {
                    "connect the last node in each loop body to Return"
                } else {
                    "connect start through the workout to finish"
                }));
            };
            if port == "repeat" && loop_id == Some(target) {
                return Ok(steps);
            }
            let node = nodes
                .get(target)
                .ok_or_else(|| bad("an edge points at a missing node"))?;
            if port != "in" || !visited.insert(target) {
                return Err(bad("connect each loop body back to its own Return handle"));
            }
            let data = node.get("data").cloned().unwrap_or(Value::Null);
            match node.get("type").and_then(Value::as_str) {
                Some("finish") if loop_id.is_none() => return Ok(steps),
                Some("movement") => {
                    let mv = data.get("move").and_then(Value::as_str).unwrap_or_default();
                    let (_, exercise, side) = LEGACY_MOVES
                        .iter()
                        .find(|(id, ..)| *id == mv)
                        .ok_or_else(|| bad(&format!("unknown movement \"{mv}\"")))?;
                    steps.push(Step::Exercise(ExerciseStep {
                        id: target.into(),
                        exercise: (*exercise).into(),
                        side: *side,
                        target: StepTarget::Reps { reps: 1 },
                        sets: None,
                        rest_s: None,
                        time_cap_s: None,
                        overrides: None,
                    }));
                }
                Some("loop") => {
                    let count = data
                        .get("repeats")
                        .and_then(Value::as_u64)
                        .unwrap_or(0)
                        .min(u32::MAX as u64) as u32;
                    let body = walk((target, "body"), Some(target), nodes, next, visited)?;
                    steps.push(Step::Repeat(RepeatStep {
                        id: target.into(),
                        count,
                        steps: body,
                    }));
                }
                _ => return Err(bad("unsupported node in the workout path")),
            }
            at = (target, "next");
        }
    }

    let start_id = text(start, "id");
    visited.insert(start_id);
    let steps = walk((start_id, "next"), None, &nodes, &next, &mut visited)?;
    if visited.len() != nodes.len() {
        return Err(bad(
            "connect every node to the workout or remove unused nodes",
        ));
    }
    let name = text(value, "name").trim().to_string();
    Ok(WorkoutV2 {
        schema: WORKOUT_V2_SCHEMA.into(),
        id: user_workout_id(&name),
        version: 1,
        names: ContentNames {
            display: name,
            native: None,
            aliases: vec![],
        },
        defaults: None,
        steps,
    })
}
