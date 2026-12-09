import { describe, expect, it } from "vitest";
import type { ProgramDef, TrainingSessionSummary } from "@contracts";
import { adherence, programDays, programWeek } from "./planner";

const program: ProgramDef = {
  schema: "bansayo.program/v1", id: "p", version: 1, names: { display: "P", aliases: [] },
  schedule: { weeks: 2, sessions: [
    { week: 1, day: 1, workout: "a" },
    { week: 1, day: 3, workout: "b@2" },
    { week: 2, day: 1, workout: "a" },
  ] },
};
const session = (started_utc: string, plan_ref: string, status = "completed") =>
  ({ started_utc, plan_ref, status, plan_kind: "workout" }) as TrainingSessionSummary;

describe("planner", () => {
  it("dates the schedule from the Monday of the start week and marks completed sessions", () => {
    // 2026-12-09 is a Wednesday: week 1 starts Monday 2026-12-07.
    const days = programDays(program, "2026-12-09", [
      session("2026-12-07T12:00:00Z", "a@1"),
      session("2026-12-09T12:00:00Z", "b@2", "aborted"),
    ]);
    expect(days.map((d) => [d.date, d.workout, d.done])).toEqual([
      ["2026-12-07", "a", true],
      ["2026-12-09", "b", false],
      ["2026-12-14", "a", false],
    ]);
    expect(programWeek(program, days, "2026-12-13")).toBe(1);
    expect(programWeek(program, days, "2026-12-14")).toBe(2);
    expect(programWeek(program, days, "2026-12-21")).toBeNull();
    expect(programWeek(program, days, "2026-12-06")).toBeNull();
    expect(adherence(days, "2026-12-10")).toEqual({ due: 2, done: 1 });
  });
});
