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

fn workout(name: &str) -> WorkoutV2 {
    serde_saphyr::from_str(
        &std::fs::read_to_string(format!("{CONTENT}workouts/{name}.yaml")).unwrap(),
    )
    .unwrap()
}

fn sample() -> WorkoutV2 {
    workout("jab_cross_teep")
}

/// Full Body in 20 as the retired `bansayo.timed-workout/v1` ran it: (exercise, seconds) per
/// station, `None` for the 20 s recover stations.
const FULL_BODY_V1: [(Option<&str>, u32); 30] = {
    const R: (Option<&str>, u32) = (None, 20);
    const fn x(id: &'static str, s: u32) -> (Option<&'static str>, u32) {
        (Some(id), s)
    }
    [
        x("general.march", 60),
        x("general.side_steps", 60),
        x("general.step_and_swing", 60),
        x("general.step_and_reach", 60),
        x("general.knee_lifts", 60),
        x("general.step_and_reach", 60),
        x("general.knee_lifts", 60),
        x("general.squat", 40),
        R,
        x("general.wall_push_up", 40),
        R,
        x("general.hip_hinge", 40),
        R,
        x("general.wall_push_up", 40),
        R,
        x("general.squat", 40),
        R,
        x("general.cross_crawl", 40),
        R,
        x("general.arm_sweeps", 40),
        R,
        x("general.cross_crawl", 40),
        R,
        x("general.arm_sweeps", 40),
        R,
        x("general.cross_crawl", 40),
        R,
        x("general.easy_walk", 60),
        x("general.shoulder_circles", 60),
        x("general.calf_raises", 60),
    ]
};

#[test]
fn full_body_in_20_keeps_the_timed_workout_stations_and_twenty_minutes() {
    let (lib, ex) = (testkit::library(), exercises());
    let catalog = Catalog {
        library: &lib,
        exercises: &ex,
    };
    let def = workout("full_body_in_20");
    assert!(
        validate_workout(&def, catalog).is_empty(),
        "{:?}",
        validate_workout(&def, catalog)
    );
    let stations = expand(&def, catalog, &|_| true).unwrap();
    let got: Vec<(Option<&str>, u32)> = stations
        .iter()
        .map(|s| match s.target {
            StepTarget::Duration { duration_s } => (s.exercise.as_deref(), duration_s),
            StepTarget::Reps { .. } => panic!("{} has a reps target", s.step),
        })
        .collect();
    assert_eq!(got, FULL_BODY_V1);
    assert_eq!(got.iter().map(|s| s.1).sum::<u32>(), 20 * 60);
    assert!(stations.iter().all(|s| s.counting == Counting::Timed));
    assert_eq!(stations[7].group.as_deref(), Some("Full-body strength"));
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
fn shipped_exercises_are_valid_and_cover_the_builder_moves() {
    let lib = testkit::library();
    let techniques: BTreeSet<String> = lib.techniques.keys().cloned().collect();
    let all = exercises();
    for e in all.values() {
        assert!(validate_exercise(e, &techniques).is_empty(), "{}", e.id);
    }
    for (_, id, _) in LEGACY_MOVES {
        assert!(all.contains_key(*id), "{id}");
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

mod runs {
    use super::*;
    use crate::content::plan::compile_workout_v2;
    use crate::exercise::{ExerciseEngine, SessionContext};
    use TrainingCommand as C;

    fn ctx() -> SessionContext {
        SessionContext {
            session_id: SessionId::new("20261208T120000Z-abcd").unwrap(),
            athlete_id: AthleteId::new("ana").unwrap(),
            countdown_ms: 3000,
            pause_after_tracking_loss_ms: 3000,
            strikes_per_session: 400,
            session_minutes: 90,
            plan_problems: vec![],
            safety_acked: true,
            recording: RecordingFlags::default(),
            capability_profile: CapabilityProfileId::Basic,
            live_observables: vec![],
            metric_availability: vec![],
            tracking_config_id: "t".into(),
            stance: None,
        }
    }

    struct Run {
        e: ExerciseEngine,
        t: u64,
        events: Vec<TrainingEvent>,
    }

    impl Run {
        fn new(def: &WorkoutV2, live: bool) -> Self {
            let (lib, ex) = (testkit::library(), exercises());
            let catalog = Catalog {
                library: &lib,
                exercises: &ex,
            };
            let (plan, _) = compile_workout_v2(def, catalog, None, &|_| live).unwrap();
            let (e, events) = ExerciseEngine::new(plan, ctx(), 0);
            Self { e, t: 0, events }
        }
        fn secs(&mut self, s: u64) {
            for _ in 0..s * 10 {
                self.t += 100_000;
                let ev = self.e.tick(self.t);
                self.events.extend(ev);
            }
        }
        fn cmd(&mut self, c: C, args: TrainingCommandArgs) -> bool {
            self.e
                .command(self.t, c, &args)
                .map(|ev| self.events.extend(ev))
                .is_ok()
        }
        fn count(&self, kind: &str) -> usize {
            self.events.iter().filter(|e| e.event_type == kind).count()
        }
        fn state(&self) -> TrainingState {
            self.e.state()
        }
    }

    #[test]
    fn nested_repeat_workout_runs_to_completed_on_the_clock_and_by_hand() {
        let mut r = Run::new(&sample(), false);
        assert_eq!(
            r.state().phase,
            SessionPhase::Ready,
            "no technique: tracking and safety gates pass"
        );
        assert!(r.cmd(C::Start, Default::default()));
        r.secs(3);
        assert_eq!(r.state().phase, SessionPhase::Active);
        assert_eq!(r.state().current.unwrap().counts.unit, CountUnit::Seconds);
        assert!(
            !r.cmd(C::CountRep, Default::default()),
            "timed items are not counted"
        );
        r.secs(300);
        for round in 0..3 {
            for _ in 0..30 {
                assert!(r.cmd(C::CountRep, Default::default()), "round {round}");
            }
            assert_eq!(r.state().phase, SessionPhase::Resting);
            r.secs(60);
        }
        assert_eq!(r.state().current.unwrap().exercise.side, Some(Side::Left));
        r.secs(60);
        let s = r.state();
        assert_eq!(s.phase, SessionPhase::Completed);
        assert_eq!(r.count("item_completed"), 96);
        assert_eq!(r.count("rep_counted"), 90);
        assert_eq!(s.plan.kind, PlanKind::Workout);
        assert_eq!(
            s.plan.plan_ref.as_deref(),
            Some("muay_thai.workout.jab_cross_teep@1")
        );
    }

    #[test]
    fn full_body_in_20_runs_on_the_clock_alone() {
        let mut r = Run::new(&workout("full_body_in_20"), true);
        assert_eq!(r.state().phase, SessionPhase::Ready);
        assert!(r.cmd(C::Start, Default::default()));
        r.secs(3 + 20 * 60 - 1);
        assert_ne!(r.state().phase, SessionPhase::Completed);
        r.secs(1);
        assert_eq!(r.state().phase, SessionPhase::Completed);
        assert_eq!(r.count("item_completed"), 30);
        assert_eq!(r.count("rep_counted"), 0);
    }

    #[test]
    fn pause_inside_a_timed_item_keeps_its_position_and_time() {
        let mut r = Run::new(&sample(), false);
        r.cmd(C::Start, Default::default());
        r.secs(3 + 100);
        assert!(r.cmd(C::Pause, Default::default()));
        r.secs(500);
        assert!(r.cmd(C::Resume, Default::default()));
        let current = r.state().current.unwrap();
        assert_eq!(
            (current.item_id.as_str(), current.counts.done),
            ("warmup", 100)
        );
        r.secs(200);
        assert_eq!(r.state().current.unwrap().item_id, "jab");
        assert_eq!(r.state().position.round, Some(0));
    }

    #[test]
    fn switching_auto_to_manual_mid_set_keeps_the_count() {
        let mut def = sample();
        def.steps = vec![Step::Exercise(ExerciseStep {
            id: "kick".into(),
            exercise: "taekwondo.ap_chagi".into(),
            side: Some(StepSide::Right),
            target: StepTarget::Reps { reps: 3 },
            sets: None,
            rest_s: None,
            time_cap_s: None,
            overrides: None,
        })];
        let mut r = Run::new(&def, true);
        let manual = || TrainingCommandArgs {
            counting: Some(CountingMode::Manual),
            ..Default::default()
        };
        let auto = || TrainingCommandArgs {
            counting: Some(CountingMode::Auto),
            ..Default::default()
        };
        // Tracking is not fed in this test, so the auto item waits in `preparing`.
        assert_eq!(r.state().phase, SessionPhase::Preparing);
        let mut blind = Run::new(&def, false);
        assert_eq!(
            blind.state().phase,
            SessionPhase::Ready,
            "manual fallback needs no tracking"
        );
        blind.cmd(C::Start, Default::default());
        blind.secs(3);
        assert!(blind.cmd(C::CountRep, Default::default()));
        assert!(
            blind.cmd(C::SetCounting, auto()),
            "a technique may switch to auto"
        );
        assert!(blind.e.recognition_context().counting);
        assert!(
            !blind.cmd(C::CountRep, Default::default()),
            "auto items are not counted by hand"
        );
        assert!(blind.cmd(C::SetCounting, manual()));
        assert!(blind.cmd(C::CountRep, Default::default()));
        assert_eq!(
            blind.state().current.unwrap().counts.done,
            2,
            "reps survive the switch"
        );
        assert!(blind.cmd(C::CountRep, Default::default()));
        assert_eq!(blind.state().phase, SessionPhase::Completed);
        assert!(
            !r.cmd(C::SetCounting, manual()),
            "not before the set is open"
        );
    }

    #[test]
    fn rest_items_can_be_skipped_and_cannot_be_repeated() {
        let mut def = sample();
        def.steps.truncate(2);
        if let Step::Repeat(r) = &mut def.steps[1] {
            r.count = 1;
        }
        let mut r = Run::new(&def, false);
        r.cmd(C::Start, Default::default());
        r.secs(3 + 300);
        for _ in 0..30 {
            r.cmd(C::CountRep, Default::default());
        }
        assert_eq!(r.state().phase, SessionPhase::Resting);
        assert!(!r.cmd(C::RepeatItem, Default::default()));
        assert!(r.cmd(C::SkipRest, Default::default()));
        assert_eq!(r.state().phase, SessionPhase::Completed);
    }
}
