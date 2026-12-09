import { describe, expect, it } from "vitest";
import type { Step, WorkoutV2 } from "@contracts";
import legacy from "../../../../../contracts/examples/workouts/legacy_graph_v1.json";
import shared from "../../../../../contracts/examples/workouts/jab_cross_teep.json";
import invalid from "../../../../../contracts/examples/workouts/invalid.json";
import {
  checkWorkout, exampleWorkout, findStep, freshId, fromGraph, insertStep, moveStep, phoneSteps, readWorkout, removeStep, toGraph,
} from "./workoutFlow";
import { stations } from "./workoutStations";

const grouped: Step[] = [
  { type: "group", id: "warmup", title: "Warm-up", steps: [{ type: "exercise", id: "march", exercise: "general.march", target: { duration_s: 60 } }] },
  { type: "repeat", id: "rounds", count: 2, steps: [
    { type: "repeat", id: "combo", count: 3, steps: [{ type: "exercise", id: "jab", exercise: "muay_thai.jab", target: { reps: 1 } }] },
    { type: "rest", id: "rest", duration_s: 30 },
  ] },
  { type: "exercise", id: "stretch", exercise: "general.hamstring_stretch", side: "both", target: { duration_s: 30 } },
];

describe("workout editor model", () => {
  it("converts a first-builder graph to the v2 tree with the same moves", () => {
    const w = readWorkout(JSON.stringify(legacy));
    expect(w.schema).toBe("bansayo.workout/v2");
    expect(w.names.display).toBe("Jab, Cross, Right Teep");
    expect(w.steps).toEqual(exampleWorkout().steps);
    expect(phoneSteps(w)).toEqual(legacy.steps);
    expect(checkWorkout(w)).toBeNull();
  });

  it("round-trips the same tree through the graph view", () => {
    for (const steps of [(shared as WorkoutV2).steps, grouped, exampleWorkout().steps]) {
      const graph = toGraph(steps);
      expect(fromGraph(graph)).toEqual(steps);
      expect(graph.nodes).toHaveLength(2 + JSON.stringify(steps).split('"id"').length - 1);
    }
    expect(readWorkout(JSON.stringify(shared))).toEqual(shared);
  });

  it("edits the tree in place", () => {
    let steps = insertStep(grouped, "combo", { type: "exercise", id: "cross", exercise: "muay_thai.cross", target: { reps: 1 } });
    expect(findStep(steps, "combo")).toMatchObject({ steps: [{ id: "jab" }, { id: "cross" }] });
    steps = moveStep(steps, "cross", -1);
    expect(findStep(steps, "combo")).toMatchObject({ steps: [{ id: "cross" }, { id: "jab" }] });
    steps = insertStep(steps, "stretch", { type: "rest", id: freshId(steps, "rest"), duration_s: 10 });
    expect(steps.map((s) => s.id)).toEqual(["warmup", "rounds", "stretch", "rest_2"]);
    steps = removeStep(steps, "rounds");
    expect(findStep(steps, "jab")).toBeUndefined();
    expect(grouped[1]).toMatchObject({ id: "rounds" }); // the input is not mutated
  });

  it("explains what keeps a workout from saving", () => {
    const w: WorkoutV2 = { ...exampleWorkout(), steps: grouped };
    expect(checkWorkout(w)).toBeNull();
    expect(stations(w)).toHaveLength(1 + 2 * 4 + 2);
    expect(phoneSteps(w)).toBeNull();
    expect(checkWorkout({ ...w, names: { display: " ", aliases: [] } })).toMatch("name");
    expect(checkWorkout({ ...w, steps: [...grouped, grouped[0]!] })).toMatch("unique id");
    expect(checkWorkout({ ...w, steps: [{ type: "repeat", id: "r", count: 0, steps: grouped }] })).toMatch("1–100");
    expect(checkWorkout({ ...w, steps: [{ type: "repeat", id: "r", count: 100, steps: [{ type: "repeat", id: "s", count: 100, steps: [{ type: "rest", id: "x", duration_s: 1 }] }] }] }))
      .toMatch("1000 stations");
    const tooDeep = invalid.find((c) => c.name === "too deep")!.workout as unknown as WorkoutV2;
    expect(checkWorkout(tooDeep)).toMatch("3 levels");
    expect(checkWorkout({ ...tooDeep, steps: [(tooDeep.steps[0] as { steps: Step[] }).steps[0]!] })).toBeNull();
  });
});
