import type { Step, WorkoutV2 } from "@contracts";

/** One entry of the flat list the engine runs a `bansayo.workout/v2` workout as (14 §3). */
export type Station = {
  step: string;
  /** `null` for a rest. */
  exercise: string | null;
  /** Title of the innermost enclosing group. */
  group: string | null;
  /** `null` for a reps target. */
  seconds: number | null;
  /** 1-based iteration and count of the outermost enclosing repeat: the coach's "round". */
  round: { n: number; of: number } | null;
};

/** Mirrors `bansayo_training::workflow::expand`: repeats unrolled, `both` as two stations. */
export function stations(workout: WorkoutV2): Station[] {
  const out: Station[] = [];
  const walk = (steps: Step[], group: string | null, round: Station["round"]) => {
    for (const s of steps) {
      if (s.type === "exercise") {
        const seconds = "duration_s" in s.target ? s.target.duration_s : null;
        const station = { step: s.id, exercise: s.exercise, group, seconds, round };
        out.push(station);
        if (s.side === "both") out.push(station);
      } else if (s.type === "rest") {
        out.push({ step: s.id, exercise: null, group, seconds: s.duration_s, round });
      } else if (s.type === "repeat") {
        for (let i = 0; i < s.count; i++) walk(s.steps, group, round ?? { n: i + 1, of: s.count });
      } else {
        walk(s.steps, s.title, round);
      }
    }
  };
  walk(workout.steps, null, null);
  return out;
}

/** Group titles in the order they run, each once. */
export function outline(list: Station[]): string[] {
  return [...new Set(list.flatMap((s) => (s.group ? [s.group] : [])))];
}
