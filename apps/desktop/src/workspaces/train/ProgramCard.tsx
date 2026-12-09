import { useState } from "react";
import type { AthleteProfile, AthleteProgram, ProgramDef, TrainingSessionSummary } from "@contracts";
import { useAction } from "../../engine/hooks";
import { contentCache, queryCache, useQuery } from "../../engine/queries";
import { paths, trainingActions } from "../../engine/trainingActions";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Select } from "../../ui/Select";
import { nameOf, useContentIndex } from "./common";
import { adherence, localDate, programDays, programWeek } from "./planner";
import styles from "./train.module.css";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** The athlete's program: this week's sessions, what is done, and adherence so far (spec §17). */
export function ProgramCard({ athleteId }: { athleteId: string }) {
  const index = useContentIndex();
  const profile = useQuery<AthleteProfile>(paths.athlete(athleteId)).data;
  const chosen = profile?.program ?? null;
  const program = useQuery<ProgramDef>(chosen ? `/content/programs/${encodeURIComponent(chosen.program)}` : null, contentCache).data;
  const sessions = useQuery<TrainingSessionSummary[]>(chosen ? paths.sessions(athleteId, 500) : null).data ?? [];
  const programs = index?.entries.filter((e) => e.kind === "programs" && e.valid) ?? [];
  const today = localDate(new Date());
  const [pick, setPick] = useState("");
  const [start, setStart] = useState(today);
  const [save, status] = useAction(trainingActions.updateAthlete);
  const [create, creating] = useAction(trainingActions.createSession);
  async function follow(next?: AthleteProgram) {
    if (!profile) return;
    const { program: _, ...rest } = profile;
    const r = await save(next ? { ...rest, program: next } : rest);
    if (r.ok) queryCache.invalidate(paths.athlete(athleteId));
  }
  async function startWorkout(workout: string) {
    const r = await create({ plan: { kind: "workout", workout }, athlete_id: athleteId });
    if (r.ok) location.hash = "#/train/live";
  }
  if (!profile || programs.length === 0) return null;
  if (!chosen) {
    const id = pick || programs[0]!.id;
    return (
      <section className={styles.card} aria-label="Program">
        <h2>Program</h2>
        <div className={styles.row}>
          <Select label="Program" value={id} options={programs.map((p) => ({ value: p.id, label: p.names.display }))} onChange={(e) => setPick(e.target.value)} />
          <Field label="Start date" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <Button variant="primary" disabled={status.pending || !start} onClick={() => void follow({ program: id, start_date: start })}>Follow program</Button>
        {status.error && <p className="error" role="alert">{status.error}</p>}
      </section>
    );
  }
  const days = program ? programDays(program, chosen.start_date, sessions) : [];
  const week = program ? programWeek(program, days, today) : null;
  const done = adherence(days, today);
  return (
    <section className={styles.card} aria-label="Program">
      <h2>{program?.names.display ?? nameOf(index, chosen.program)}</h2>
      <p className={styles.muted}>
        {week ? `Week ${week} of ${program?.schedule.weeks}` : days[0] && today < days[0].date ? `Starts ${days[0].date}` : "Program finished"}
        {" · "}{done.done} of {done.due} planned sessions done so far
      </p>
      {week && (
        <ol className={styles.classOutline} aria-label="This week">
          {days.filter((d) => d.week === week).map((d) => (
            <li key={`${d.date}-${d.workout}`} aria-current={d.date === today ? "date" : undefined}>
              {DAYS[d.day - 1]} · {nameOf(index, d.workout)} · {d.done ? "done" : d.date < today ? "missed" : d.date === today ? "today" : "planned"}
              {!d.done && d.date === today && <> <Button variant="primary" disabled={creating.pending} onClick={() => void startWorkout(d.workout)}>Start</Button></>}
            </li>
          ))}
        </ol>
      )}
      <Button disabled={status.pending} onClick={() => void follow()}>Stop program</Button>
      {(status.error ?? creating.error) && <p className="error" role="alert">{status.error ?? creating.error}</p>}
    </section>
  );
}
