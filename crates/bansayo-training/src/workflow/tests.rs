use super::*;
use crate::testkit;

const FIXTURES: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../contracts/examples/workouts/"
);
const CONTENT: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../content/");

fn fixture(name: &str) -> Value {
    serde_json::from_str(&std::fs::read_to_string(format!("{FIXTURES}{name}")).unwrap()).unwrap()
}

/// Every shipped exercise definition.
fn exercises() -> BTreeMap<String, ExerciseDef> {
    let mut out = BTreeMap::new();
    for dir in ["general", "muay_thai"] {
        for f in std::fs::read_dir(format!("{CONTENT}exercises/{dir}"))
            .unwrap()
            .flatten()
        {
            let e: ExerciseDef =
                serde_saphyr::from_str(&std::fs::read_to_string(f.path()).unwrap()).unwrap();
            out.insert(e.id.clone(), e);
        }
    }
    out
}

fn sample() -> WorkoutV2 {
    serde_saphyr::from_str(
        &std::fs::read_to_string(format!("{CONTENT}workouts/jab_cross_teep.yaml")).unwrap(),
    )
    .unwrap()
}

fn codes(problems: &[ContentProblem]) -> Vec<&str> {
    problems.iter().map(|p| p.code.as_str()).collect()
}

fn summary(stations: &[Station]) -> Value {
    let side = |s: Option<StepSide>| serde_json::to_value(s).unwrap();
    let counting = |c| match c {
        Counting::Auto => "auto",
        Counting::Manual => "manual",
        Counting::Timed => "timed",
    };
    stations
        .iter()
        .map(|s| serde_json::json!([s.step, s.exercise, side(s.side), counting(s.counting)]))
        .collect()
}

#[test]
fn shipped_exercises_are_valid_and_cover_the_builder_moves_and_timed_stations() {
    let lib = testkit::library();
    let techniques: BTreeSet<String> = lib.techniques.keys().cloned().collect();
    let all = exercises();
    for e in all.values() {
        assert!(validate_exercise(e, &techniques).is_empty(), "{}", e.id);
    }
    for (_, id, _) in LEGACY_MOVES {
        assert!(all.contains_key(*id), "{id}");
    }
    let timed: TimedWorkoutDef = serde_saphyr::from_str(
        &std::fs::read_to_string(format!("{CONTENT}workouts/full_body_in_20.yaml")).unwrap(),
    )
    .unwrap();
    let titles: BTreeSet<&str> = all.values().map(|e| e.names.display.as_str()).collect();
    for item in timed
        .blocks
        .iter()
        .flat_map(|b| &b.items)
        .filter(|i| i.id != "recover")
    {
        assert!(
            titles.contains(item.title.as_str()),
            "no exercise for station {}",
            item.title
        );
    }
    let mut clash = all["muay_thai.jab"].clone();
    clash.id = "taekwondo.ap_chagi".into();
    assert_eq!(
        codes(&validate_exercise(&clash, &techniques)),
        ["duplicate_id"]
    );
}

#[test]
fn sample_workout_matches_its_fixture_and_expands_to_the_shared_station_list() {
    let (lib, ex) = (testkit::library(), exercises());
    let catalog = Catalog {
        library: &lib,
        exercises: &ex,
    };
    let def = sample();
    assert_eq!(
        def,
        serde_json::from_value(fixture("jab_cross_teep.json")).unwrap(),
        "content and fixture drifted"
    );
    assert!(
        validate_workout(&def, catalog).is_empty(),
        "{:?}",
        validate_workout(&def, catalog)
    );
    let stations = expand(&def, catalog, &|_| true).unwrap();
    assert_eq!(summary(&stations), fixture("jab_cross_teep.stations.json"));
    let teep = &stations[3];
    assert_eq!(
        (teep.rounds.as_slice(), teep.side),
        ([0, 0].as_slice(), Some(StepSide::Right))
    );
    assert_eq!(
        teep.reason.as_ref().unwrap().code,
        "no_recognition_definition"
    );
    assert_eq!(teep.settings.demo, Some(true), "defaults reach every step");
    assert_eq!(
        stations[31].rounds,
        [0],
        "the round rest sits in the outer repeat only"
    );
}

#[test]
fn invalid_fixtures_report_the_expected_problems() {
    let (lib, ex) = (testkit::library(), exercises());
    let catalog = Catalog {
        library: &lib,
        exercises: &ex,
    };
    for case in fixture("invalid.json").as_array().unwrap() {
        let def: WorkoutV2 = serde_json::from_value(case["workout"].clone()).unwrap();
        let want: Vec<&str> = case["problems"]
            .as_array()
            .unwrap()
            .iter()
            .map(|c| c.as_str().unwrap())
            .collect();
        assert_eq!(
            codes(&validate_workout(&def, catalog)),
            want,
            "{}",
            case["name"]
        );
    }
}

#[test]
fn counting_is_auto_only_for_techniques_with_live_observables() {
    let (lib, ex) = (testkit::library(), exercises());
    let catalog = Catalog {
        library: &lib,
        exercises: &ex,
    };
    let kick = |overrides| {
        Step::Exercise(ExerciseStep {
            id: "kick".into(),
            exercise: "taekwondo.ap_chagi".into(),
            side: Some(StepSide::Both),
            target: StepTarget::Reps { reps: 5 },
            sets: Some(2),
            rest_s: Some(30),
            time_cap_s: None,
            overrides,
        })
    };
    let mut def = sample();
    def.steps = vec![kick(None)];
    assert!(
        validate_workout(&def, catalog).is_empty(),
        "{:?}",
        validate_workout(&def, catalog)
    );
    let live = expand(&def, catalog, &|_| true).unwrap();
    assert_eq!(
        live.iter()
            .map(|s| (s.side, s.counting))
            .collect::<Vec<_>>(),
        [
            (Some(StepSide::Left), Counting::Auto),
            (Some(StepSide::Right), Counting::Auto)
        ]
    );
    let blind = expand(&def, catalog, &|_| false).unwrap();
    let why = blind[0].reason.as_ref().unwrap();
    assert_eq!(
        (blind[0].counting, why.code.as_str()),
        (Counting::Manual, "observables_unavailable")
    );
    assert!(why.subject.is_some());
    // A step override beats the workout default.
    def.steps = vec![kick(Some(StepDefaults {
        counting: Some(CountingMode::Manual),
        ..Default::default()
    }))];
    let manual = expand(&def, catalog, &|_| true).unwrap();
    assert_eq!(manual[0].reason.as_ref().unwrap().code, "manual_requested");
    assert_eq!(
        manual[0].settings.demo,
        Some(true),
        "unset overrides inherit"
    );
}

#[test]
fn technique_safety_limits_apply_across_the_whole_workout() {
    let (lib, ex) = (testkit::library(), exercises());
    let catalog = Catalog {
        library: &lib,
        exercises: &ex,
    };
    let t = &lib.techniques["taekwondo.ap_chagi"];
    let mut def = sample();
    def.steps = vec![Step::Repeat(RepeatStep {
        id: "r".into(),
        count: t.safety.max_sets_per_session + 1,
        steps: vec![Step::Exercise(ExerciseStep {
            id: "kick".into(),
            exercise: t.id.clone(),
            side: None,
            target: StepTarget::Reps {
                reps: t.safety.max_reps_per_set + 1,
            },
            sets: None,
            rest_s: None,
            time_cap_s: None,
            overrides: None,
        })],
    })];
    assert_eq!(codes(&validate_workout(&def, catalog)), ["safety_limit"]);
    if let Step::Repeat(r) = &mut def.steps[0]
        && let Step::Exercise(e) = &mut r.steps[0]
    {
        e.target = StepTarget::Reps { reps: 1 };
    }
    assert_eq!(
        codes(&validate_workout(&def, catalog)),
        ["safety_limit"],
        "sets over the session"
    );
}

#[test]
fn legacy_builder_graph_becomes_a_tree_with_the_same_moves() {
    let (lib, ex) = (testkit::library(), exercises());
    let catalog = Catalog {
        library: &lib,
        exercises: &ex,
    };
    let raw = fixture("legacy_graph_v1.json");
    let def = read_workout(&raw).unwrap();
    assert_eq!(
        (def.schema.as_str(), def.id.as_str()),
        (WORKOUT_V2_SCHEMA, "user.workout.jab_cross_right_teep")
    );
    assert!(matches!(
        &def.steps[..],
        [Step::Repeat(RepeatStep { count: 10, .. })]
    ));
    assert!(
        validate_workout(&def, catalog).is_empty(),
        "{:?}",
        validate_workout(&def, catalog)
    );
    let got: Vec<(String, Option<StepSide>)> = expand(&def, catalog, &|_| true)
        .unwrap()
        .into_iter()
        .map(|s| (s.exercise.unwrap(), s.side))
        .collect();
    let want: Vec<(String, Option<StepSide>)> = raw["steps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| {
            LEGACY_MOVES
                .iter()
                .find(|l| l.0 == m.as_str().unwrap())
                .unwrap()
        })
        .map(|(_, e, s)| (e.to_string(), *s))
        .collect();
    assert_eq!((got.len(), &got), (30, &want));
    assert_eq!(
        read_workout(&serde_json::to_value(&def).unwrap()).unwrap(),
        def,
        "v2 reads back unchanged"
    );
}

#[test]
fn broken_legacy_graphs_are_refused() {
    let mut open = fixture("legacy_graph_v1.json");
    open["edges"].as_array_mut().unwrap().pop();
    assert_eq!(
        read_workout(&open).unwrap_err().message,
        "connect the last node in each loop body to Return"
    );
    let mut unknown = fixture("legacy_graph_v1.json");
    unknown["nodes"][3]["data"]["move"] = "uppercut".into();
    assert!(read_workout(&unknown).is_err());
    let mut stray = fixture("legacy_graph_v1.json");
    stray["nodes"]
        .as_array_mut()
        .unwrap()
        .push(serde_json::json!({ "id": "x", "type": "movement", "data": { "move": "jab" } }));
    assert!(read_workout(&stray).is_err());
    let mut v2 = fixture("legacy_graph_v1.json");
    v2["version"] = 2.into();
    assert_eq!(read_workout(&v2).unwrap_err().code, "unsupported_workout");
}

#[test]
fn programs_schedule_known_workouts() {
    let program = ProgramDef {
        schema: PROGRAM_SCHEMA.into(),
        id: "general.program.striking_foundations".into(),
        version: 1,
        names: ContentNames {
            display: "Striking foundations".into(),
            native: None,
            aliases: vec![],
        },
        schedule: ProgramSchedule {
            weeks: 2,
            sessions: vec![
                ScheduledWorkout {
                    week: 1,
                    day: 1,
                    workout: "muay_thai.workout.jab_cross_teep".into(),
                },
                ScheduledWorkout {
                    week: 2,
                    day: 4,
                    workout: "muay_thai.workout.jab_cross_teep@1".into(),
                },
            ],
        },
    };
    let known = BTreeSet::from([sample().id]);
    assert!(validate_program(&program, &known).is_empty());
    let mut bad = program;
    bad.schedule.sessions[0].day = 8;
    bad.schedule.sessions[1].workout = "general.workout.missing".into();
    assert_eq!(
        codes(&validate_program(&bad, &known)),
        ["out_of_range", "unknown_workout"]
    );
}
