import { describe, expect, it } from "vitest";
import type { WorkoutV2 } from "@contracts";
import workout from "../../../../../contracts/examples/workouts/jab_cross_teep.json";
import expected from "../../../../../contracts/examples/workouts/jab_cross_teep.stations.json";
import { outline, stations } from "./workoutStations";

describe("workout stations", () => {
  it("expand the shared example to the engine's station list", () => {
    const list = stations(workout as WorkoutV2);
    expect(list.map((s) => [s.step, s.exercise])).toEqual(expected.map((row) => [row[0], row[1]]));
    expect(list.filter((s) => s.exercise === null)).toHaveLength(3);
    expect(outline(list)).toEqual([]);
    expect(list[0]!.round).toBeNull();
    expect(list[1]!.round).toEqual({ n: 1, of: 3 });
    expect(list[93]!.round).toEqual({ n: 3, of: 3 });
  });

  it("lists group titles once, in run order", () => {
    const list = stations({
      schema: "bansayo.workout/v2", id: "w", version: 1, names: { display: "W", aliases: [] },
      steps: [
        { type: "group", id: "a", title: "Warm-up", steps: [{ type: "rest", id: "r", duration_s: 10 }] },
        { type: "repeat", id: "x", count: 2, steps: [{ type: "group", id: "b", title: "Main", steps: [{ type: "exercise", id: "e", exercise: "general.squat", target: { duration_s: 30 } }] }] },
      ],
    } as WorkoutV2);
    expect(list.map((s) => s.seconds)).toEqual([10, 30, 30]);
    expect(outline(list)).toEqual(["Warm-up", "Main"]);
  });
});
