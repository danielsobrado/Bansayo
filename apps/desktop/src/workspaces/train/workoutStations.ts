import type { RecordingFlags, Step, TrainingEvent, WorkoutReadiness, WorkoutV2 } from "@contracts";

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

/** How many stations run on the clock, are counted by tracking or by the athlete, and why not. */
export function readinessSummary(r: WorkoutReadiness) {
  const count = (c: string | undefined) => r.stations.filter((s) => s.counting === c).length;
  const reasons = [...new Set(r.stations.flatMap((s) => (s.reason ? [s.reason.message] : [])))];
  return { timed: count(undefined), auto: count("auto"), manual: count("manual"), reasons };
}

export type TimelineRow = {
  step: string;
  exercise: string | null;
  counting: string | null;
  /** Session time in µs. */
  start_us: number;
  /** `null` while the item is still open. */
  end_us: number | null;
  status: string | null;
};

/** Item boundaries on the session timebase, from the stored `item_started`/`item_completed` events. */
export function sessionTimeline(events: TrainingEvent[]): TimelineRow[] {
  const rows: TimelineRow[] = [];
  for (const e of events) {
    const d = e.data as { step?: string; technique?: string | null; counting?: string | null; status?: string };
    if (e.type === "item_started") {
      rows.push({ step: d.step ?? "", exercise: d.technique ?? null, counting: d.counting ?? null, start_us: e.t_us, end_us: null, status: null });
    } else if (e.type === "item_completed" && rows.length > 0 && rows[rows.length - 1]!.end_us === null) {
      Object.assign(rows[rows.length - 1]!, { end_us: e.t_us, status: d.status ?? null });
    }
  }
  return rows;
}

/** What this session writes, in words; consent and athlete defaults decide it, not the workout. */
export function recordingText(r: RecordingFlags): string {
  const on = [r.inputs && "inputs", r.motion && "motion", r.video && "video"].filter(Boolean);
  return on.length === 0 ? "Not recording" : `Recording ${on.join(", ")}`;
}
