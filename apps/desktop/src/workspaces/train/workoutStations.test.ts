import { describe, expect, it } from "vitest";
import type { WorkoutV2 } from "@contracts";
import workout from "../../../../../contracts/examples/workouts/jab_cross_teep.json";
import expected from "../../../../../contracts/examples/workouts/jab_cross_teep.stations.json";
import { outline, readinessSummary, recordingText, sessionTimeline, stations } from "./workoutStations";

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

describe("readiness summary", () => {
  it("counts stations by how they run and lists each fallback reason once", () => {
    const reason = { code: "observables_unavailable", subject: "knee_angle", message: "Knee angle is not tracked." };
    expect(readinessSummary({
      workout: "w", version: 1, profile: "basic",
      stations: [
        { step: "a", exercise: "x", side: null },
        { step: "b", exercise: "y", side: null, counting: "auto" },
        { step: "c", exercise: "z", side: "left", counting: "manual", reason },
        { step: "c", exercise: "z", side: "right", counting: "manual", reason },
      ],
    })).toEqual({ timed: 1, auto: 1, manual: 2, reasons: ["Knee angle is not tracked."] });
  });
});

describe("session timeline", () => {
  it("pairs item starts with their completion and leaves an open item open", () => {
    const ev = (event_seq: number, t_us: number, type: string, data: Record<string, unknown>) =>
      ({ event_seq, t_us, type, data, position: { item: 0, set: 0, rep: 0 } }) as never;
    expect(sessionTimeline([
      ev(1, 0, "session_started", {}),
      ev(2, 1_000, "item_started", { step: "warmup", technique: "general.march", counting: null }),
      ev(3, 61_000, "item_completed", { status: "completed" }),
      ev(4, 61_000, "item_started", { step: "jab", technique: "muay_thai.jab", counting: "manual" }),
    ])).toEqual([
      { step: "warmup", exercise: "general.march", counting: null, start_us: 1_000, end_us: 61_000, status: "completed" },
      { step: "jab", exercise: "muay_thai.jab", counting: "manual", start_us: 61_000, end_us: null, status: null },
    ]);
  });
});

describe("recording text", () => {
  it("names what is written", () => {
    expect(recordingText({ inputs: false, motion: false, video: false })).toBe("Not recording");
    expect(recordingText({ inputs: true, motion: true, video: false })).toBe("Recording inputs, motion");
  });
});
