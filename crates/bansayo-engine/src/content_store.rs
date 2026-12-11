//! Content store (martial-arts 13 §2, §11–12): scan, parse, resolve, validate, compile-check,
//! index and snapshot. Rescans happen at start and after the engine saves a user workout.
use bansayo_contracts::{
    ContentIndex, ContentIndexEntry, ContentNames, ContentProblem, ContentSource, ExerciseDef,
    ProgramDef, Side, Step, WorkoutV2,
};
use bansayo_training::content::compile::compile_technique;
use bansayo_training::content::types::{DisciplineDef, ScoringModel, TechniqueDef};
use bansayo_training::content::validate::{
    Library, METRICS_SCHEMA, apply_extends, problem, schema_problems, valid_id,
    validate_discipline, validate_metric, validate_scoring,
};
use bansayo_training::hash::sha256;
use bansayo_training::workflow::{
    Catalog, read_workout, user_workout_id, validate_exercise, validate_workout,
};
use serde_json::Value;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};

/// Kinds served by `GET /content/{kind}/{id}` that this phase loads.
pub const KINDS: &[&str] = &[
    "disciplines",
    "techniques",
    "metrics",
    "scoring",
    "exercises",
    "workouts",
    "programs",
];

#[derive(Debug, Clone)]
struct Loaded {
    kind: &'static str,
    id: String,
    body: Value,
    source: ContentSource,
    file: String,
    problems: Vec<ContentProblem>,
}

/// A definition as stored with sessions: canonical JSON and its SHA-256.
#[derive(Debug, Clone, PartialEq, serde::Serialize, serde::Deserialize)]
pub struct Snapshot {
    pub hash: String,
    pub kind: String,
    pub id: String,
    pub version: u32,
    pub body_json: String,
}

#[derive(Debug, Clone, Default)]
pub struct ContentStore {
    pub rev: u64,
    pub library: Library,
    /// Movements without a recognition definition (14 §4); one id namespace with techniques.
    pub exercises: BTreeMap<String, ExerciseDef>,
    pub index: Vec<ContentIndexEntry>,
    pub i18n: BTreeMap<String, BTreeMap<String, String>>,
    bodies: BTreeMap<(String, String), Value>,
}

fn to_yaml<T: serde::Serialize>(v: &T) -> Result<String, Vec<ContentProblem>> {
    serde_saphyr::to_string(v).map_err(|e| vec![problem("", "write_failed", e.to_string())])
}

/// The content the engine serves. A save replaces the whole store, so readers holding the
/// previous `Arc` keep a consistent view (a running session keeps its definitions).
pub struct Content {
    dirs: Vec<PathBuf>,
    user_dir: PathBuf,
    /// Superseded user workouts, `workouts/<id>@<version>.yaml`; not scanned.
    history_dir: PathBuf,
    store: RwLock<Arc<ContentStore>>,
    saving: Mutex<()>,
}

impl Content {
    /// `data_dir/content/user` is scanned as user content; `data_dir/content/history` is not.
    pub fn load(dirs: Vec<PathBuf>, data_dir: &Path) -> Self {
        let user_dir = data_dir.join("content/user");
        let store = ContentStore::load(&dirs, &user_dir, 1);
        Self {
            dirs,
            user_dir,
            history_dir: data_dir.join("content/history"),
            store: RwLock::new(Arc::new(store)),
            saving: Mutex::new(()),
        }
    }

    pub fn get(&self) -> Arc<ContentStore> {
        self.store
            .read()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    /// A superseded version of a saved user workout.
    pub fn history(&self, kind: &str, id: &str, version: u32) -> Option<Value> {
        parse_yaml(
            &self
                .history_dir
                .join(kind)
                .join(format!("{id}@{version}.yaml")),
        )
        .ok()
    }

    /// Saves a workout as user content (14 §7): v2 or a desktop builder graph, validated against
    /// the current library. A workout without a `user.` id gets one from its name; the version is
    /// the next one for that id. The previous version moves to the history, then content rescans.
    pub fn save_workout(&self, body: &Value) -> Result<WorkoutV2, Vec<ContentProblem>> {
        let _one_at_a_time = self
            .saving
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let current = self.get();
        let mut w = read_workout(body).map_err(|p| vec![p])?;
        if !w.id.starts_with("user.") || !valid_id(&w.id) {
            w.id = user_workout_id(&w.names.display);
        }
        let previous = current.get("workouts", &w.id).cloned();
        if previous.is_some() && !current.is_user("workouts", &w.id) {
            return Err(vec![problem(
                "id",
                "duplicate_id",
                format!("\"{}\" is shipped content", w.id),
            )]);
        }
        let old_version = previous
            .as_ref()
            .and_then(|v| v.get("version"))
            .and_then(Value::as_u64)
            .map_or(0, |v| v as u32);
        w.schema = bansayo_contracts::WORKOUT_V2_SCHEMA.into();
        w.version = old_version + 1;
        let problems = validate_workout(
            &w,
            Catalog {
                library: &current.library,
                exercises: &current.exercises,
            },
        );
        if !problems.is_empty() {
            return Err(problems);
        }
        let io = |e: std::io::Error| vec![problem("", "write_failed", e.to_string())];
        let file = self
            .user_dir
            .join("workouts")
            .join(format!("{}.yaml", w.id));
        if let Some(old) = &previous {
            let dir = self.history_dir.join("workouts");
            std::fs::create_dir_all(&dir).map_err(io)?;
            std::fs::write(
                dir.join(format!("{}@{old_version}.yaml", w.id)),
                to_yaml(old)?,
            )
            .map_err(io)?;
        }
        std::fs::create_dir_all(file.parent().unwrap_or(&self.user_dir)).map_err(io)?;
        let tmp = file.with_extension("yaml.tmp");
        std::fs::write(&tmp, to_yaml(&w)?).map_err(io)?;
        std::fs::rename(&tmp, &file).map_err(io)?;
        let next = ContentStore::load(&self.dirs, &self.user_dir, current.rev + 1);
        *self
            .store
            .write()
            .unwrap_or_else(std::sync::PoisonError::into_inner) = Arc::new(next);
        Ok(w)
    }
}

/// JSON with lexically sorted object keys: the canonical form hashed for snapshots.
pub fn canonical(v: &Value) -> String {
    fn sorted(v: &Value) -> Value {
        match v {
            Value::Object(o) => Value::Object(
                o.iter()
                    .map(|(k, v)| (k.clone(), sorted(v)))
                    .collect::<BTreeMap<_, _>>()
                    .into_iter()
                    .collect(),
            ),
            Value::Array(a) => Value::Array(a.iter().map(sorted).collect()),
            _ => v.clone(),
        }
    }
    sorted(v).to_string()
}

fn files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = entries.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            files(&p, out);
        } else if p.extension().is_some_and(|e| e == "yaml" || e == "yml") {
            out.push(p);
        }
    }
}

fn parse_yaml(path: &Path) -> Result<Value, ContentProblem> {
    let text = std::fs::read_to_string(path)
        .map_err(|e| problem("", "unreadable", format!("cannot read the file: {e}")))?;
    serde_saphyr::from_str::<Value>(&text).map_err(|e| problem("", "parse_error", e.to_string()))
}

fn typed<T: serde::de::DeserializeOwned>(v: &Value) -> Result<T, ContentProblem> {
    serde_json::from_value(v.clone()).map_err(|e| {
        let msg = e.to_string();
        let path = msg
            .split('`')
            .nth(1)
            .filter(|_| msg.starts_with("unknown field") || msg.starts_with("missing field"))
            .unwrap_or("")
            .to_owned();
        let code = if msg.starts_with("unknown field") {
            "unknown_field"
        } else if msg.starts_with("missing field") {
            "missing_field"
        } else {
            "invalid_value"
        };
        problem(path, code, msg)
    })
}

impl ContentStore {
    /// Scans `dirs` (shipped) and `user_dir` (user content).
    pub fn load(dirs: &[PathBuf], user_dir: &Path, rev: u64) -> Self {
        let mut loaded: Vec<Loaded> = vec![];
        let mut i18n: BTreeMap<String, BTreeMap<String, String>> = BTreeMap::new();
        let roots: Vec<(PathBuf, ContentSource)> = dirs
            .iter()
            .map(|d| (d.clone(), ContentSource::Shipped))
            .chain([(user_dir.to_owned(), ContentSource::User)])
            .collect();
        for (root, source) in &roots {
            for kind in KINDS.iter().copied().chain(["i18n"]) {
                let mut list = vec![];
                files(&root.join(kind), &mut list);
                for path in list {
                    let file = path
                        .strip_prefix(root)
                        .unwrap_or(&path)
                        .to_string_lossy()
                        .replace('\\', "/");
                    let body = match parse_yaml(&path) {
                        Ok(b) => b,
                        Err(p) => {
                            loaded.push(Loaded {
                                kind,
                                id: file.clone(),
                                body: Value::Null,
                                source: *source,
                                file,
                                problems: vec![p],
                            });
                            continue;
                        }
                    };
                    if kind == "i18n" {
                        let lang = path
                            .file_stem()
                            .map(|s| s.to_string_lossy().to_string())
                            .unwrap_or_default();
                        if let Value::Object(o) = body {
                            let map = i18n.entry(lang).or_default();
                            for (k, v) in o {
                                if let Some(s) = v.as_str() {
                                    map.insert(k, s.to_owned());
                                }
                            }
                        }
                        continue;
                    }
                    if kind == "metrics" {
                        loaded.extend(Self::split_pack(body, *source, &file));
                        continue;
                    }
                    let id = body
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or(&file)
                        .to_owned();
                    loaded.push(Loaded {
                        kind,
                        id,
                        body,
                        source: *source,
                        file,
                        problems: vec![],
                    });
                }
            }
        }
        Self::resolve(loaded, i18n, rev)
    }

    fn split_pack(body: Value, source: ContentSource, file: &str) -> Vec<Loaded> {
        let schema = body.get("schema").and_then(Value::as_str).unwrap_or("");
        let p = schema_problems(schema, METRICS_SCHEMA);
        let list = body
            .get("metrics")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        list.into_iter()
            .enumerate()
            .map(|(i, m)| Loaded {
                kind: "metrics",
                id: m
                    .get("id")
                    .and_then(Value::as_str)
                    .map_or_else(|| format!("{file}#{i}"), String::from),
                body: m,
                source,
                file: format!("{file}#metrics[{i}]"),
                problems: p.clone(),
            })
            .collect()
    }

    fn resolve(
        mut loaded: Vec<Loaded>,
        i18n: BTreeMap<String, BTreeMap<String, String>>,
        rev: u64,
    ) -> Self {
        // An id may exist in one place only (13 §2).
        let mut seen: BTreeMap<(String, String), usize> = BTreeMap::new();
        for i in 0..loaded.len() {
            let key = (loaded[i].kind.to_owned(), loaded[i].id.clone());
            if let Some(first) = seen.get(&key) {
                let msg = format!(
                    "\"{}\" is also defined in {}",
                    loaded[i].id, loaded[*first].file
                );
                loaded[i].problems.push(problem("id", "duplicate_id", msg));
            } else {
                seen.insert(key, i);
            }
        }
        // Single-level extends (05 §2).
        let bodies: BTreeMap<String, Value> = loaded
            .iter()
            .filter(|l| l.kind == "techniques")
            .map(|l| (l.id.clone(), l.body.clone()))
            .collect();
        for l in loaded.iter_mut().filter(|l| l.kind == "techniques") {
            let Some(base_ref) = l
                .body
                .get("extends")
                .and_then(Value::as_str)
                .map(String::from)
            else {
                continue;
            };
            let base_id = base_ref.split('@').next().unwrap_or_default();
            match bodies.get(base_id) {
                Some(base) if base.get("extends").is_none() => {
                    let same = ["kind", "family"]
                        .iter()
                        .all(|k| base.get(k) == l.body.get(k) || l.body.get(k).is_none());
                    if same {
                        l.body = apply_extends(base, &l.body);
                    } else {
                        l.problems.push(problem(
                            "extends",
                            "extends_mismatch",
                            "the base must have the same kind and family",
                        ));
                    }
                }
                Some(_) => l.problems.push(problem(
                    "extends",
                    "extends_chain",
                    "a definition that extends another cannot itself be extended",
                )),
                None => l.problems.push(problem(
                    "extends",
                    "unresolved",
                    format!("unknown base \"{base_ref}\""),
                )),
            }
        }
        let mut lib = Library::default();
        let mut exercises = BTreeMap::new();
        let mut workouts_v2 = BTreeMap::new();
        for l in loaded.iter_mut() {
            if !l.problems.is_empty() {
                continue;
            }
            let result = match l.kind {
                "disciplines" => typed::<DisciplineDef>(&l.body).map(|d| {
                    l.problems.extend(validate_discipline(&d));
                    lib.disciplines.insert(d.id.clone(), d);
                }),
                "techniques" => typed::<TechniqueDef>(&l.body).map(|t| {
                    lib.techniques.insert(t.id.clone(), t);
                }),
                "metrics" => {
                    typed::<bansayo_training::content::types::MetricDef>(&l.body).map(|m| {
                        lib.metrics.insert(m.id.clone(), m);
                    })
                }
                "scoring" => typed::<ScoringModel>(&l.body).map(|s| {
                    lib.scoring.insert(s.id.clone(), s);
                }),
                "exercises" => typed::<ExerciseDef>(&l.body).map(|e| {
                    exercises.insert(e.id.clone(), e);
                }),
                // Tree workouts (14 §3) are checked against exercises below.
                "workouts" => typed::<WorkoutV2>(&l.body).map(|w| {
                    workouts_v2.insert(w.id.clone(), w);
                }),
                _ => Ok(()),
            };
            if let Err(p) = result {
                l.problems.push(p);
            }
        }
        // Cross-file checks against everything that parsed. Exercises sort before workouts, and an
        // invalid one leaves the catalog at once, so workouts cannot rely on it.
        let technique_ids = lib.techniques.keys().cloned().collect();
        for l in loaded.iter_mut().filter(|l| l.problems.is_empty()) {
            match l.kind {
                "exercises" => {
                    l.problems
                        .extend(validate_exercise(&exercises[&l.id], &technique_ids));
                    if !l.problems.is_empty() {
                        exercises.remove(&l.id);
                    }
                }
                "workouts" => {
                    let catalog = Catalog {
                        library: &lib,
                        exercises: &exercises,
                    };
                    l.problems
                        .extend(validate_workout(&workouts_v2[&l.id], catalog));
                }
                "metrics" => {
                    let lead_rear = lib.disciplines.values().any(|d| d.uses_lead_rear);
                    l.problems
                        .extend(validate_metric(&lib.metrics[&l.id], "", lead_rear));
                }
                "scoring" => l
                    .problems
                    .extend(validate_scoring(&lib.scoring[&l.id], &lib)),
                "techniques" => {
                    let t = &lib.techniques[&l.id];
                    if l.source == ContentSource::User && !t.id.starts_with("user.") {
                        l.problems.push(problem(
                            "id",
                            "user_id_required",
                            "user content ids start with user.",
                        ));
                    }
                    for side in [Side::Left, Side::Right] {
                        if t.sides.contains(&side)
                            && let Err(p) = compile_technique(
                                t,
                                side,
                                Some(bansayo_contracts::Stance::Orthodox),
                                &lib,
                            )
                        {
                            l.problems.extend(p);
                            break;
                        }
                    }
                }
                _ => {}
            }
            if l.kind != "metrics" && !valid_id(&l.id) && l.kind != "disciplines" {
                l.problems.push(problem(
                    "id",
                    "invalid_id",
                    format!("invalid id \"{}\"", l.id),
                ));
            }
        }
        // Programs name workouts: checked once every workout has been checked.
        let workout_ok: std::collections::BTreeSet<String> = loaded
            .iter()
            .filter(|l| l.kind == "workouts" && l.problems.is_empty())
            .map(|l| l.id.clone())
            .collect();
        for l in loaded
            .iter_mut()
            .filter(|l| l.kind == "programs" && l.problems.is_empty())
        {
            match typed::<ProgramDef>(&l.body) {
                Ok(p) => l.problems.extend(validate_program(&p, &workout_ok)),
                Err(e) => l.problems.push(e),
            }
        }
        // Invalid definitions are reported and not offered (13 §11).
        for l in loaded.iter().filter(|l| !l.problems.is_empty()) {
            let removed = match l.kind {
                "disciplines" => lib.disciplines.remove(&l.id).is_some(),
                "techniques" => lib.techniques.remove(&l.id).is_some(),
                "metrics" => lib.metrics.remove(&l.id).is_some(),
                "scoring" => lib.scoring.remove(&l.id).is_some(),
                "exercises" => exercises.remove(&l.id).is_some(),
                _ => false,
            };
            let _ = removed;
        }
        let index = loaded
            .iter()
            .map(|l| {
                let names: Option<ContentNames> = l
                    .body
                    .get("names")
                    .and_then(|n| serde_json::from_value(n.clone()).ok())
                    .or_else(|| {
                        l.body
                            .get("label")
                            .and_then(Value::as_str)
                            .map(|s| ContentNames {
                                display: s.into(),
                                native: None,
                                aliases: vec![],
                            })
                    });
                ContentIndexEntry {
                    kind: l.kind.into(),
                    id: l.id.clone(),
                    version: l.body.get("version").and_then(Value::as_u64).unwrap_or(0) as u32,
                    status: l
                        .body
                        .get("status")
                        .and_then(Value::as_str)
                        .unwrap_or("draft")
                        .into(),
                    names: names.unwrap_or(ContentNames {
                        display: l.id.clone(),
                        native: None,
                        aliases: vec![],
                    }),
                    valid: l.problems.is_empty(),
                    problems: l.problems.clone(),
                    source: l.source,
                    discipline: l
                        .body
                        .get("discipline")
                        .and_then(Value::as_str)
                        .map(String::from),
                    family: l
                        .body
                        .get("family")
                        .and_then(Value::as_str)
                        .map(String::from),
                    file: Some(l.file.clone()),
                }
            })
            .collect();
        let bodies = loaded
            .into_iter()
            .filter(|l| l.problems.is_empty())
            .map(|l| ((l.kind.to_owned(), l.id), l.body))
            .collect();
        Self {
            rev,
            library: lib,
            exercises,
            index,
            i18n,
            bodies,
        }
    }

    pub fn index(&self) -> ContentIndex {
        ContentIndex {
            content_rev: self.rev,
            entries: self.index.clone(),
        }
    }

    /// The resolved definition as JSON (after `extends`).
    fn is_user(&self, kind: &str, id: &str) -> bool {
        self.index
            .iter()
            .any(|e| e.kind == kind && e.id == id && e.source == ContentSource::User)
    }

    pub fn get(&self, kind: &str, id: &str) -> Option<&Value> {
        self.bodies.get(&(kind.to_owned(), id.to_owned()))
    }

    pub fn snapshot(&self, kind: &str, id: &str) -> Option<Snapshot> {
        let body = self.get(kind, id)?;
        let body_json = canonical(body);
        Some(Snapshot {
            hash: sha256(body_json.as_bytes()),
            kind: kind.into(),
            id: id.into(),
            version: body.get("version").and_then(Value::as_u64).unwrap_or(0) as u32,
            body_json,
        })
    }

    /// Every snapshot a workout session depends on: the workout, its exercises and, for each
    /// technique it uses, what a session of that technique depends on.
    pub fn workout_snapshots(&self, w: &WorkoutV2) -> Vec<Snapshot> {
        fn walk(steps: &[Step], out: &mut std::collections::BTreeSet<String>) {
            for s in steps {
                match s {
                    Step::Exercise(e) => {
                        out.insert(e.exercise.clone());
                    }
                    Step::Rest(_) => {}
                    Step::Repeat(r) => walk(&r.steps, out),
                    Step::Group(g) => walk(&g.steps, out),
                }
            }
        }
        let mut ids = Default::default();
        walk(&w.steps, &mut ids);
        let mut out: Vec<Snapshot> = self.snapshot("workouts", &w.id).into_iter().collect();
        for id in ids {
            if self.library.techniques.contains_key(&id) {
                out.extend(self.session_snapshots(&id, None));
            } else {
                out.extend(self.snapshot("exercises", &id));
            }
        }
        out.sort_by(|a, b| a.hash.cmp(&b.hash));
        out.dedup_by(|a, b| a.hash == b.hash);
        out
    }

    /// Every snapshot a session of `technique` depends on: the technique, its metrics, its
    /// scoring model (or the plan's) and its discipline.
    pub fn session_snapshots(&self, technique: &str, scoring: Option<&str>) -> Vec<Snapshot> {
        let Some(t) = self.library.techniques.get(technique) else {
            return vec![];
        };
        let mut out: Vec<Snapshot> = vec![];
        out.extend(self.snapshot("techniques", technique));
        out.extend(self.snapshot("disciplines", &t.discipline));
        for c in &t.confusable_with {
            out.extend(self.snapshot("techniques", c));
            if let Some(other) = self.library.techniques.get(c) {
                for m in &other.metrics {
                    out.extend(self.snapshot("metrics", &m.metric));
                }
            }
        }
        for m in &t.metrics {
            out.extend(self.snapshot("metrics", &m.metric));
        }
        if let Some(s) = scoring.or(t.scoring.as_deref()) {
            out.extend(self.snapshot("scoring", s));
        }
        out.sort_by(|a, b| a.hash.cmp(&b.hash));
        out.dedup_by(|a, b| a.hash == b.hash);
        out
    }

    /// Rebuilds a library from stored snapshots, for re-analysis with pinned content.
    pub fn library_from_snapshots(snapshots: &[Snapshot]) -> Result<Library, String> {
        let mut lib = Library::default();
        for s in snapshots {
            let v: Value = serde_json::from_str(&s.body_json).map_err(|e| e.to_string())?;
            match s.kind.as_str() {
                "disciplines" => {
                    let d: DisciplineDef = serde_json::from_value(v).map_err(|e| e.to_string())?;
                    lib.disciplines.insert(d.id.clone(), d);
                }
                "techniques" => {
                    let t: TechniqueDef = serde_json::from_value(v).map_err(|e| e.to_string())?;
                    lib.techniques.insert(t.id.clone(), t);
                }
                "metrics" => {
                    let m: bansayo_training::content::types::MetricDef =
                        serde_json::from_value(v).map_err(|e| e.to_string())?;
                    lib.metrics.insert(m.id.clone(), m);
                }
                "scoring" => {
                    let m: ScoringModel = serde_json::from_value(v).map_err(|e| e.to_string())?;
                    lib.scoring.insert(m.id.clone(), m);
                }
                _ => {}
            }
        }
        Ok(lib)
    }
}

/// A program's schedule: weeks 1–52, days 1–7 within its weeks, known workouts.
fn validate_program(
    p: &ProgramDef,
    workouts: &std::collections::BTreeSet<String>,
) -> Vec<ContentProblem> {
    let mut out = vec![];
    if p.schema != "bansayo.program/v1" {
        out.push(problem(
            "schema",
            "unknown_schema",
            "expected bansayo.program/v1",
        ));
    }
    if !(1..=52).contains(&p.schedule.weeks) || p.schedule.sessions.is_empty() {
        out.push(problem(
            "schedule",
            "out_of_range",
            "1–52 weeks with at least one session",
        ));
    }
    for (i, s) in p.schedule.sessions.iter().enumerate() {
        let path = format!("schedule.sessions[{i}]");
        if !(1..=p.schedule.weeks).contains(&s.week) || !(1..=7).contains(&s.day) {
            out.push(problem(
                &path,
                "out_of_range",
                "week within the program, day 1–7",
            ));
        }
        let id = s.workout.split('@').next().unwrap_or_default();
        if !workouts.contains(id) {
            out.push(problem(
                format!("{path}.workout"),
                "unknown_workout",
                format!("\"{}\" is not a valid workout", s.workout),
            ));
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn shipped() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../content")
    }

    #[test]
    fn saving_a_workout_assigns_a_user_id_and_versions_it() {
        let data = tempfile::tempdir().unwrap();
        let content = Content::load(vec![shipped()], data.path());
        let mut body = serde_json::to_value(
            content
                .get()
                .get("workouts", "muay_thai.workout.jab_cross_teep")
                .unwrap(),
        )
        .unwrap();
        body["names"]["display"] = "My Combo".into();
        let v1 = content.save_workout(&body).unwrap();
        assert_eq!((v1.id.as_str(), v1.version), ("user.workout.my_combo", 1));
        let store = content.get();
        assert_eq!(store.rev, 2);
        assert!(store.is_user("workouts", &v1.id));
        assert!(store.index.iter().all(|e| e.valid), "the saved file loads");
        // Saving again (now with the user id) is version 2; version 1 moves to the history.
        let mut again = serde_json::to_value(&v1).unwrap();
        again["steps"].as_array_mut().unwrap().pop();
        let v2 = content.save_workout(&again).unwrap();
        assert_eq!((v2.id.as_str(), v2.version), ("user.workout.my_combo", 2));
        assert_eq!(content.get().get("workouts", &v1.id).unwrap()["version"], 2);
        let old = content.history("workouts", &v1.id, 1).unwrap();
        assert_eq!(serde_json::from_value::<WorkoutV2>(old).unwrap(), v1);
        // Invalid workouts are refused and nothing changes.
        again["steps"] = json!([]);
        assert!(content.save_workout(&again).is_err());
        let mut unknown = serde_json::to_value(&v1).unwrap();
        unknown["id"] = "user.workout.x".into();
        unknown["steps"][0]["exercise"] = "general.nope".into();
        assert!(content.save_workout(&unknown).is_err());
        assert_eq!(content.get().rev, 3);
        // A new editor draft has no id yet.
        let mut draft = serde_json::to_value(&v1).unwrap();
        draft["id"] = "".into();
        draft["names"]["display"] = "Second".into();
        assert_eq!(
            content.save_workout(&draft).unwrap().id,
            "user.workout.second"
        );
        // A desktop builder graph is converted on save.
        let graph = json!({ "kind": "bansayo.workout", "version": 1, "name": "Two jabs",
            "nodes": [{ "id": "s", "type": "start" }, { "id": "j", "type": "movement", "data": { "move": "jab" } }, { "id": "f", "type": "finish" }],
            "edges": [{ "source": "s", "sourceHandle": "next", "target": "j", "targetHandle": "in" },
                      { "source": "j", "sourceHandle": "next", "target": "f", "targetHandle": "in" }] });
        let saved = content.save_workout(&graph);
        assert!(saved.is_ok(), "{saved:?}");
    }

    #[test]
    fn shipped_content_loads_valid() {
        let s = ContentStore::load(&[shipped()], Path::new("/nonexistent"), 1);
        let bad: Vec<_> = s.index.iter().filter(|e| !e.valid).collect();
        assert!(bad.is_empty(), "{bad:#?}");
        assert!(s.library.techniques.contains_key("taekwondo.dollyeo_chagi"));
        assert!(s.library.techniques.contains_key("taekwondo.ap_chagi"));
        assert!(
            s.get("workouts", "general.workout.full_body_in_20")
                .is_some()
        );
        assert_eq!(s.library.metrics.len(), 11);
        assert!(s.i18n["en"].contains_key("cue.kick.pivot.observed"));
        let snaps = s.session_snapshots("taekwondo.dollyeo_chagi", None);
        assert!(snaps.iter().any(|x| x.kind == "scoring"));
        let again = s.snapshot("techniques", "taekwondo.dollyeo_chagi").unwrap();
        assert_eq!(again.hash, sha256(again.body_json.as_bytes()));
        let lib = ContentStore::library_from_snapshots(&snaps).unwrap();
        assert_eq!(
            lib.techniques["taekwondo.dollyeo_chagi"],
            s.library.techniques["taekwondo.dollyeo_chagi"]
        );
    }

    /// The illustrative example files are the loader's first validation corpus (O-19).
    #[test]
    fn example_files_report_their_differences_as_problems() {
        let dir = tempfile::tempdir().unwrap();
        let ex = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../docs/architecture/martial-arts/examples");
        for (sub, file, name) in [
            (
                "techniques/taekwondo",
                "technique-roundhouse-kick.yaml",
                "dollyeo_chagi.yaml",
            ),
            ("metrics", "metrics-kick.yaml", "kick.yaml"),
            ("scoring", "scoring-kick-basic.yaml", "kick_basic.yaml"),
        ] {
            std::fs::create_dir_all(dir.path().join(sub)).unwrap();
            std::fs::copy(ex.join(file), dir.path().join(sub).join(name)).unwrap();
        }
        std::fs::create_dir_all(dir.path().join("disciplines")).unwrap();
        std::fs::copy(
            shipped().join("disciplines/taekwondo.yaml"),
            dir.path().join("disciplines/taekwondo.yaml"),
        )
        .unwrap();
        let s = ContentStore::load(&[dir.path().to_owned()], Path::new("/nonexistent"), 1);
        let rh = s
            .index
            .iter()
            .find(|e| e.id == "taekwondo.dollyeo_chagi")
            .unwrap();
        let paths: Vec<&str> = rh.problems.iter().map(|p| p.path.as_str()).collect();
        assert!(
            paths.contains(&"confusable_with[0]") && paths.contains(&"start_stance"),
            "{rh:#?}"
        );
        assert!(
            s.index
                .iter()
                .filter(|e| e.kind == "metrics")
                .all(|e| e.valid)
        );
        assert!(
            s.index
                .iter()
                .filter(|e| e.kind == "scoring")
                .all(|e| e.valid)
        );
    }

    #[test]
    fn duplicates_unknown_fields_and_extends() {
        let dir = tempfile::tempdir().unwrap();
        let user = tempfile::tempdir().unwrap();
        let t = std::fs::read_to_string(shipped().join("techniques/taekwondo/dollyeo_chagi.yaml"))
            .unwrap();
        std::fs::create_dir_all(user.path().join("techniques")).unwrap();
        std::fs::write(user.path().join("techniques/copy.yaml"), &t).unwrap();
        std::fs::write(
            user.path().join("techniques/mine.yaml"),
            "schema: bansayo.technique/v1\nid: user.ana.my_roundhouse\nversion: 1\nextends: taekwondo.dollyeo_chagi@1\nnames: { display: Mine }\ndiscipline: taekwondo\n",
        )
        .unwrap();
        std::fs::write(
            user.path().join("techniques/typo.yaml"),
            t.replace("max_gap_ms", "max_gap_msx")
                .replace("id: taekwondo.dollyeo_chagi", "id: user.ana.typo"),
        )
        .unwrap();
        let _ = dir;
        let s = ContentStore::load(&[shipped()], user.path(), 2);
        let get = |id: &str| s.index.iter().filter(|e| e.id == id).collect::<Vec<_>>();
        assert!(
            get("taekwondo.dollyeo_chagi")
                .iter()
                .any(|e| e.problems.iter().any(|p| p.code == "duplicate_id"))
        );
        let typo = get("user.ana.typo");
        assert_eq!(typo[0].problems[0].code, "unknown_field", "{typo:#?}");
        let mine = get("user.ana.my_roundhouse");
        assert!(
            mine[0].problems.iter().all(|p| p.code != "unknown_field"),
            "{mine:#?}"
        );
        assert_eq!(
            s.get("techniques", "user.ana.my_roundhouse")
                .and_then(|v| v.get("family"))
                .and_then(Value::as_str),
            Some("kick.roundhouse")
        );
    }

    /// Spec §24 reference workflows: each loads and expands; with nothing live every reps item
    /// falls back to manual, and with everything live only technique steps are tracked.
    #[test]
    fn reference_workouts_expand_with_and_without_tracking() {
        use bansayo_contracts::CountingMode;
        use bansayo_training::workflow::{Counting, expand};
        let store = ContentStore::load(&[shipped()], Path::new("/nonexistent"), 1);
        let catalog = Catalog {
            library: &store.library,
            exercises: &store.exercises,
        };
        let ids = [
            "muay_thai.workout.jab_cross_teep",
            "taekwondo.workout.alternating_front_kicks",
            "general.workout.boxing_intervals",
            "general.workout.strength_circuit",
            "general.workout.static_stretching",
            "general.workout.split_flexibility",
            "general.workout.hip_mobility",
            "general.workout.single_leg_balance",
            "general.workout.shadowboxing_rounds",
            "taekwondo.workout.roundhouse_assessment",
            "general.workout.recovery_breathing",
            "general.workout.camera_free",
        ];
        for id in ids {
            let body = store
                .get("workouts", id)
                .unwrap_or_else(|| panic!("{id} missing or invalid"));
            let w: WorkoutV2 = serde_json::from_value(body.clone()).unwrap();
            let none = expand(&w, catalog, &|_| false).unwrap();
            assert!(none.iter().all(|s| s.counting != Counting::Auto), "{id}");
            let all = expand(&w, catalog, &|_| true).unwrap();
            for s in &all {
                let technique = s
                    .exercise
                    .as_deref()
                    .is_some_and(|e| store.library.techniques.contains_key(e));
                assert_eq!(
                    s.counting == Counting::Auto,
                    technique
                        && w.defaults.as_ref().and_then(|d| d.counting)
                            != Some(CountingMode::Manual),
                    "{id} {}",
                    s.step
                );
            }
        }
        let program = store
            .get("programs", "general.program.foundations_four_weeks")
            .expect("example program loads");
        assert_eq!(program["schedule"]["weeks"], 4);
        let mut bad: ProgramDef = serde_json::from_value(program.clone()).unwrap();
        bad.schedule.sessions[0].workout = "general.workout.nope".into();
        bad.schedule.sessions[1].day = 8;
        let ok: std::collections::BTreeSet<String> = ids
            .iter()
            .chain(&["general.workout.full_body_in_20"])
            .map(|s| (*s).to_owned())
            .collect();
        let codes: Vec<_> = validate_program(&bad, &ok)
            .into_iter()
            .map(|p| p.code)
            .collect();
        assert_eq!(codes, ["unknown_workout", "out_of_range"]);
        // The camera-free workout never needs tracking.
        let free: WorkoutV2 = serde_json::from_value(
            store
                .get("workouts", "general.workout.camera_free")
                .unwrap()
                .clone(),
        )
        .unwrap();
        assert!(
            expand(&free, catalog, &|_| true)
                .unwrap()
                .iter()
                .all(|s| s.counting != Counting::Auto)
        );
    }

    #[test]
    fn shipped_content_loads_exercises_and_tree_workouts() {
        let shipped = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../content");
        let empty = std::env::temp_dir().join("bansayo-no-user-content");
        let store = ContentStore::load(&[shipped], &empty, 1);
        let bad: Vec<_> = store.index.iter().filter(|e| !e.valid).collect();
        assert!(bad.is_empty(), "{bad:#?}");
        assert!(store.exercises.contains_key("muay_thai.teep"));
        let kinds = |k: &str| store.index.iter().filter(|e| e.kind == k).count();
        assert!(kinds("exercises") >= 17);
        assert!(
            store
                .index
                .iter()
                .any(|e| e.id == "muay_thai.workout.jab_cross_teep")
        );
        assert!(
            store
                .index
                .iter()
                .any(|e| e.id == "general.workout.full_body_in_20")
        );
    }
}
