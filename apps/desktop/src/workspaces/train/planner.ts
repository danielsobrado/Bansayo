import type { ProgramDef, TrainingSessionSummary } from "@contracts";

export type PlanDay = {
  /** `YYYY-MM-DD`, local. */
  date: string;
  week: number;
  day: number;
  workout: string;
  done: boolean;
};

const DAY_MS = 86_400_000;
const toDays = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y!, m! - 1, d!) / DAY_MS;
};
const fromDays = (n: number) => new Date(n * DAY_MS).toISOString().slice(0, 10);

/** Local calendar date of an instant, `YYYY-MM-DD`. */
export function localDate(t: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}`;
}

/**
 * Every scheduled session with its date and whether a completed session of that workout ran
 * on that day. Week 1 starts on the Monday on or before `startDate` (days are 1 = Monday).
 */
export function programDays(program: ProgramDef, startDate: string, sessions: TrainingSessionSummary[]): PlanDay[] {
  const start = toDays(startDate);
  // 1970-01-01 was a Thursday: (n + 3) % 7 is days since Monday.
  const monday = start - ((((start + 3) % 7) + 7) % 7);
  const done = new Set(
    sessions
      .filter((s) => s.status === "completed" && s.plan_kind === "workout" && s.plan_ref)
      .map((s) => `${localDate(new Date(s.started_utc))} ${s.plan_ref!.split("@")[0]}`),
  );
  return program.schedule.sessions
    .map((s) => {
      const date = fromDays(monday + (s.week - 1) * 7 + (s.day - 1));
      const workout = s.workout.split("@")[0]!;
      return { date, week: s.week, day: s.day, workout, done: done.has(`${date} ${workout}`) };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** The program week `today` falls in, or `null` before the start or after the end. */
export function programWeek(program: ProgramDef, days: PlanDay[], today: string): number | null {
  const first = days[0];
  if (!first) return null;
  const monday = toDays(first.date) - (first.week - 1) * 7 - (first.day - 1);
  const week = Math.floor((toDays(today) - monday) / 7) + 1;
  return week >= 1 && week <= program.schedule.weeks ? week : null;
}

/** Planned sessions due by `today` and how many of them were done: the only adherence we know. */
export function adherence(days: PlanDay[], today: string) {
  const due = days.filter((d) => d.date <= today);
  return { due: due.length, done: due.filter((d) => d.done).length };
}
