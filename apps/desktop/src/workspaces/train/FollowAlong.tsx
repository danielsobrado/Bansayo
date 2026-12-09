import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { trainingEvents } from "../../engine/training";
import { useShortcuts } from "../../lib/shortcuts";
import type { ExerciseDef, TrainingState, WorkoutReadiness, WorkoutV2 } from "@contracts";
import { useAction, useConnection } from "../../engine/hooks";
import { contentCache, createQueryCache, useQuery } from "../../engine/queries";
import { trainingActions } from "../../engine/trainingActions";
import { formatDurationUs } from "../../lib/format";
import { Button } from "../../ui/Button";
import backingLoop from "./full-body-loop.wav";
import styles from "./train.module.css";
import { outline, readinessSummary, recordingText, stations } from "./workoutStations";

function useExercise(id: string | null | undefined) {
  return useQuery<ExerciseDef>(id ? `/content/exercises/${encodeURIComponent(id)}` : null, contentCache).data;
}

export function FollowAlong({ training }: { training: TrainingState }) {
  const [command, status] = useAction(trainingActions.command);
  const [music, setMusic] = useState(true);
  const connected = useConnection().kind === "open";
  const audio = useRef<HTMLAudioElement>(null);
  const { phase, current, position, totals } = training;
  const [id, version] = (training.plan.ref ?? "").split("@");
  const definition = useQuery<WorkoutV2>(
    id && version ? `/content/workouts/${encodeURIComponent(id)}?version=${encodeURIComponent(version)}` : null,
    contentCache,
  );
  const list = useMemo(() => (definition.data ? stations(definition.data) : []), [definition.data]);
  const groups = outline(list);
  const index = position.item ?? 0;
  const station = list[index];
  const groupIndex = station?.group ? groups.indexOf(station.group) : -1;
  const exercise = useExercise(station?.exercise);
  const nextStation = list[index + 1];
  const nextExercise = useExercise(nextStation?.exercise);
  const title = (s: typeof station, e: ExerciseDef | null) => (s && !s.exercise ? "Recover" : e?.names.display);
  const itemTitle = title(station, exercise) ?? current?.title;
  const next = nextStation ? title(nextStation, nextExercise) : undefined;
  const manual = phase === "active" && current?.counting === "manual";
  const durationMs = current?.timer?.duration_ms ?? 0;
  const remainingMs = Math.max(0, durationMs - (current?.timer?.elapsed_ms ?? 0));
  const finished = phase === "completed" || phase === "aborted";
  const previewMs = ((current?.beat?.period_us ?? 500_000) * 8) / 1000;
  const starting = phase === "ready" || phase === "countdown";
  // Live capability, so never shared: one fresh read while the class waits to start.
  const readinessCache = useMemo(() => createQueryCache(), []);
  const readiness = useQuery<WorkoutReadiness>(phase === "ready" && id ? `/training/readiness?workout=${encodeURIComponent(id)}` : null, readinessCache).data;
  const plan = readiness ? readinessSummary(readiness) : null;
  const coach = useRef<HTMLElement>(null);
  const [bigScreen, setBigScreen] = useState(false);
  const [voice, setVoice] = useState(true);
  const events = useSyncExternalStore(trainingEvents.store.subscribe, trainingEvents.store.get);
  // Spec §16: every adaptation says why; show the latest one.
  const adaptation = [...events].reverse().find((e) => e.type === "adaptation")?.data as { rule?: string; reason?: string } | undefined;
  const send = (c: "start" | "pause" | "resume" | "count_rep") => {
    if (connected && !status.pending) void command(training.session_id, { command: c });
  };
  // From across the room: P starts, pauses or resumes, Enter counts a manual rep, F is big screen.
  // Space stays with the transport bar (simulation pause).
  useShortcuts({
    p: () => {
      if (phase === "active") send("pause");
      else if (phase === "paused") send("resume");
      else if (phase === "ready" && definition.data) send("start");
    },
    Enter: () => manual && send("count_rep"),
    f: () => toggleBigScreen(),
  });

  const toggleBigScreen = () => void (bigScreen ? document.exitFullscreen() : coach.current?.requestFullscreen());
  useEffect(() => {
    const sync = () => setBigScreen(document.fullscreenElement === coach.current && coach.current !== null);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);

  // Basic spoken cues: the item title when it changes. The phone and engine stay silent here.
  const cue = phase === "countdown" ? "Get ready" : phase === "active" ? itemTitle : phase === "resting" ? "Rest" : phase === "completed" ? "Class complete" : null;
  useEffect(() => {
    if (!voice || !cue || typeof speechSynthesis === "undefined") return;
    speechSynthesis.cancel();
    speechSynthesis.speak(new SpeechSynthesisUtterance(cue));
  }, [voice, cue, index]);

  useEffect(() => {
    const track = audio.current;
    return () => track?.pause();
  }, []);

  useEffect(() => {
    const track = audio.current;
    if (!track) return;
    if (!connected || !music || phase !== "active") {
      track.pause();
      return;
    }
    let current = true;
    const sync = () => {
      if (!Number.isFinite(track.duration) || track.duration <= 0) return;
      const offset = (totals.active_ms / 1000) % track.duration;
      if (track.paused || Math.abs(track.currentTime - offset) > 0.65) track.currentTime = offset;
    };
    track.volume = 0.45;
    track.addEventListener("loadedmetadata", sync);
    sync();
    if (track.paused) void track.play().catch(() => {
      if (current) setMusic(false);
    });
    return () => {
      current = false;
      track.removeEventListener("loadedmetadata", sync);
    };
  }, [connected, music, phase, totals.active_ms]);

  return (
    <div className={styles.page}>
      <audio ref={audio} src={backingLoop} loop preload="auto" />
      {finished ? (
        <>
          <WorkoutResults activeMs={totals.active_ms} blocks={groups.length === 0 ? null : phase === "completed" ? groups.length : Math.max(0, groupIndex)} completed={phase === "completed"} />
          <a href={`#/train/summary/${training.session_id}`}>Open the session summary</a>
        </>
      ) : (
        <div className={styles.grid}>
          <section ref={coach} className={`${styles.card} ${styles.followAlong} ${bigScreen ? styles.bigScreen : ""}`} aria-label="Current movement">
            <div aria-live="polite" aria-atomic="true">
              <h2>{station?.group ?? "Follow along"}{station?.round && <span data-testid="class-round"> · Round {station.round.n} of {station.round.of}</span>}</h2>
              <h3>{phase === "countdown" ? "Get ready" : itemTitle}</h3>
              <p>{starting ? "Clear space around you and keep a stable wall within reach." : station && !station.exercise ? "Breathe and get into position for the next move." : exercise?.instruction}</p>
              {exercise?.easier && station?.exercise && !starting && <p className={styles.muted}>Easier option · {exercise.easier}</p>}
              {manual && current?.counting_reason && <p className={styles.muted}>{current.counting_reason.message}</p>}
            </div>
            {current?.counts.unit === "reps" ? (
              <div className={styles.classTimer} aria-label="Reps" data-testid="class-reps">
                {current.counts.done}{current.counts.target !== null ? ` / ${current.counts.target}` : ""}
              </div>
            ) : (
              <>
                <div className={styles.classTimer} aria-label="Time remaining" data-testid="class-timer">
                  {formatDurationUs(Math.ceil(remainingMs / 1000) * 1_000_000)}
                </div>
                <progress aria-label="Current timer progress" max={durationMs || 1} value={durationMs - remainingMs} />
              </>
            )}
            {plan && (
              <div aria-label="How this class runs" data-testid="class-readiness">
                <p>Tracking {readiness?.profile}: {plan.timed} timed · {plan.auto} counted by tracking · {plan.manual} counted by you</p>
                {plan.reasons.map((r) => <p key={r} className={styles.muted}>{r}</p>)}
              </div>
            )}
            <p className={styles.nextMove} aria-live="polite">
              {phase === "countdown" && itemTitle ? `First · ${itemTitle}` : null}
              {phase === "active" && (durationMs === 0 || remainingMs <= previewMs) && next ? `Next · ${next}` : null}
            </p>
            {list.length > 0 && <progress aria-label="Workout progress" max={list.length} value={index} />}
            <div className={styles.transport}>
              {phase === "ready" && <Button variant="primary" aria-keyshortcuts="P" disabled={!connected || status.pending || !definition.data} onClick={() => void command(training.session_id, { command: "start" })}>Start class</Button>}
              {manual && <Button variant="primary" aria-keyshortcuts="Enter" disabled={!connected || status.pending} onClick={() => void command(training.session_id, { command: "count_rep" })}>Count rep</Button>}
              {phase === "active" && <Button aria-keyshortcuts="P" disabled={!connected || status.pending} onClick={() => void command(training.session_id, { command: "pause" })}>Pause class</Button>}
              {phase === "paused" && <Button variant="primary" aria-keyshortcuts="P" disabled={!connected || status.pending} onClick={() => void command(training.session_id, { command: "resume" })}>Resume class</Button>}
              <Button onClick={() => {
                if (connected && !music && phase === "active") void audio.current?.play().catch(() => {});
                setMusic(!music);
              }}>{music ? "Mute music" : "Play music"}</Button>
              {phase === "resting" && <Button disabled={!connected || status.pending} onClick={() => void command(training.session_id, { command: "extend_rest" })}>More rest (+30 s)</Button>}
              {(phase === "active" || phase === "resting" || phase === "paused") && <Button disabled={!connected || status.pending} onClick={() => void command(training.session_id, { command: "report_pain" })}>Pain: stop exercise</Button>}
              <Button disabled={!connected || status.pending} onClick={() => void command(training.session_id, { command: "end" })}>End class</Button>
              <Button onClick={() => setVoice(!voice)}>{voice ? "Mute voice" : "Voice cues"}</Button>
              <Button aria-keyshortcuts="F" onClick={toggleBigScreen}>{bigScreen ? "Leave big screen" : "Big screen"}</Button>
            </div>
            {phase === "paused" && <p role="status">Paused</p>}
            <p className={styles.muted} data-testid="class-recording">{recordingText(training.recording)} · voice {voice ? "on" : "off"} · music {music ? "on" : "off"}</p>
            {adaptation?.reason && <p className={styles.muted} data-testid="adaptation">{adaptation.reason}</p>}
            {(status.error || definition.error) && <p className="error" role="alert">{status.error ?? definition.error}</p>}
          </section>
          <section className={styles.card} aria-label="Class outline">
            <h2>Class outline</h2>
            <ol className={styles.classOutline}>
              {groups.map((g, i) => <li key={g} aria-current={i === groupIndex ? "step" : undefined}>{g}</li>)}
            </ol>
            {list.length > 0 && <p className={styles.muted}>Station {Math.min(index + 1, list.length)} of {list.length}</p>}
            <p className={styles.muted}>Class time · {formatDurationUs(totals.active_ms * 1000)}</p>
          </section>
        </div>
      )}
    </div>
  );
}

export function WorkoutResults({ activeMs, blocks, completed }: { activeMs: number | null; blocks: number | null; completed: boolean }) {
  return (
    <section className={styles.card} aria-label="Class results">
      <h2>{completed ? "Class complete" : "Class ended early"}</h2>
      <dl className={styles.gauges}>
        <div><dt>Class time</dt><dd data-testid="class-active-time">{activeMs !== null ? formatDurationUs(activeMs * 1000) : "Unavailable"}</dd></div>
        {blocks !== null && <div><dt>Blocks completed</dt><dd>{blocks}</dd></div>}
      </dl>
    </section>
  );
}
