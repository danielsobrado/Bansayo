import { useEffect, useMemo, useRef, useState } from "react";
import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type NodeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import type { ExerciseStep, Step, StepSide, WorkoutV2 } from "@contracts";
import { useAction } from "../../engine/hooks";
import { trainingActions } from "../../engine/trainingActions";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Select } from "../../ui/Select";
import { nameOf, useContentIndex } from "./common";
import {
  checkWorkout, emptyWorkout, exampleWorkout, findStep, freshId, insertStep, isContainer, MAX_FILE_BYTES, MAX_REPEATS,
  moveStep, phoneSteps, readWorkout, removeStep, replaceStep, toGraph, type WorkoutNode,
} from "./workoutFlow";
import { stations } from "./workoutStations";
import styles from "./workoutBuilder.module.css";

const DRAFT_KEY = "bansayo.workout.draft.v2";
/** The first builder's graph draft; converted once if no v2 draft exists. */
const LEGACY_DRAFT_KEY = "bansayo.workout.draft.v1";
const edgeOptions = { markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } };
const sideOptions = [
  { value: "", label: "Not sided" }, { value: "left", label: "Left" }, { value: "right", label: "Right" },
  { value: "alternate", label: "Alternate" }, { value: "both", label: "Both (left, then right)" },
];
type Exercise = Extract<Step, { type: "exercise" }>;

function loadDraft(): WorkoutV2 {
  for (const key of [DRAFT_KEY, LEGACY_DRAFT_KEY]) {
    try {
      const json = localStorage.getItem(key);
      if (json) return readWorkout(json);
    } catch {
      // A stale or inaccessible draft should not block the editor.
    }
  }
  return exampleWorkout();
}

function download(name: string, suffix: string, body: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workout"}${suffix}`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function targetText(s: Exercise) {
  const target = "reps" in s.target ? `${s.target.reps} reps` : `${s.target.duration_s} s`;
  return (s.sets ?? 1) > 1 ? `${s.sets} × ${target}` : target;
}

export function WorkoutBuilder() {
  const index = useContentIndex();
  const [workout, setWorkout] = useState(loadDraft);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [view, setView] = useState<"sequence" | "graph">("sequence");
  const [fileError, setFileError] = useState("");
  const [notice, setNotice] = useState("");
  const [saved, setSaved] = useState<WorkoutV2 | null>(null);
  const [save, saving] = useAction(trainingActions.saveWorkout);
  const [create, creating] = useAction(trainingActions.createSession);
  const input = useRef<HTMLInputElement>(null);
  const selected = findStep(workout.steps, selectedId);
  const problem = useMemo(() => checkWorkout(workout), [workout]);
  const count = useMemo(() => stations(workout).length, [workout]);
  const graph = useMemo(() => toGraph(workout.steps), [workout.steps]);
  const exerciseOptions = useMemo(() => [
    { value: "", label: "Choose…" },
    ...(index?.entries ?? [])
      .filter((e) => (e.kind === "exercises" || e.kind === "techniques") && e.valid)
      .map((e) => ({ value: e.id, label: e.names.display }))
      .sort((a, b) => a.label.localeCompare(b.label)),
  ], [index]);

  useEffect(() => {
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(workout)); } catch { /* Export still works. */ }
  }, [workout]);

  function show(next: WorkoutV2) {
    setWorkout(next);
    setSelectedId(null);
    setFileError("");
    setNotice("");
    setSaved(null);
  }
  const edit = (steps: Step[]) => { setWorkout((w) => ({ ...w, steps })); setSaved(null); };
  const update = (step: Step) => edit(replaceStep(workout.steps, step));

  function add(type: Step["type"]) {
    const id = freshId(workout.steps, type === "exercise" ? "exercise" : type);
    const step: Step = type === "exercise" ? { type, id, exercise: "", target: { reps: 10 } }
      : type === "rest" ? { type, id, duration_s: 30 }
      : type === "repeat" ? { type, id, count: 3, steps: [] }
      : { type, id, title: "Block", steps: [] };
    edit(insertStep(workout.steps, selectedId, step));
    setSelectedId(id);
  }

  async function openFile(file: File) {
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error("Choose a Bansayo workout JSON file under 128 KB.");
      show(readWorkout(await file.text()));
    } catch (error) {
      setFileError(error instanceof SyntaxError ? "The file does not contain valid JSON." : (error as Error).message);
    }
  }

  async function saveToEngine() {
    const r = await save({ ...workout, names: { ...workout.names, display: workout.names.display.trim() } });
    if (!r.ok) return;
    setWorkout(r.data);
    setSaved(r.data);
    setNotice(`Saved as ${r.data.id}, version ${r.data.version}. It is listed under Train.`);
  }

  function exportPhone() {
    const steps = phoneSteps(workout);
    if (!steps) return;
    download(workout.names.display, ".bansayo.json", { kind: "bansayo.workout", version: 1, name: workout.names.display.trim(), steps });
    setNotice("Send this file to your phone and open Solo training → Import workout.");
  }

  function row(s: Step, list: Step[], i: number, depth: number) {
    const label = s.type === "exercise" ? `${s.exercise ? nameOf(index, s.exercise) : "Choose an exercise"}${s.side ? ` · ${s.side}` : ""} · ${targetText(s)}`
      : s.type === "rest" ? `Rest · ${s.duration_s} s`
      : s.type === "repeat" ? `Repeat × ${s.count}` : s.title;
    return (
      <li key={s.id}>
        <div className={styles.row} data-selected={s.id === selectedId} data-kind={s.type} style={{ paddingInlineStart: `calc(${depth} * var(--space-24))` }}>
          <button type="button" className={styles.rowLabel} aria-pressed={s.id === selectedId} onClick={() => setSelectedId(s.id)}>{label}</button>
          <Button aria-label={`Move ${label} up`} disabled={i === 0} onClick={() => edit(moveStep(workout.steps, s.id, -1))}>↑</Button>
          <Button aria-label={`Move ${label} down`} disabled={i === list.length - 1} onClick={() => edit(moveStep(workout.steps, s.id, 1))}>↓</Button>
        </div>
        {isContainer(s) && <ol className={styles.sequence}>{s.steps.map((c, j) => row(c, s.steps, j, depth + 1))}</ol>}
      </li>
    );
  }

  return (
    <div className={styles.builder}>
      <div className={styles.toolbar}>
        <Field label="Workout name" maxLength={80} value={workout.names.display}
          onChange={(e) => { const display = e.target.value; setWorkout((w) => ({ ...w, names: { ...w.names, display } })); setSaved(null); }} />
        <div className={styles.actions}>
          <Button onClick={() => show(emptyWorkout())}>New workout</Button>
          <Button onClick={() => input.current?.click()}>Open JSON</Button>
          <input hidden ref={input} type="file" accept=".json,application/json" onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) void openFile(file);
            event.currentTarget.value = "";
          }} />
          <Button disabled={problem !== null} onClick={() => download(workout.names.display, ".workout.json", workout)}>Export JSON</Button>
          {phoneSteps(workout) && <Button disabled={problem !== null} onClick={exportPhone}>Export for phone</Button>}
          <Button variant="primary" disabled={problem !== null || saving.pending} onClick={() => void saveToEngine()}>Save</Button>
          {saved && <Button variant="primary" disabled={creating.pending} onClick={() => void create({ plan: { kind: "workout", workout: saved.id } })
            .then((r) => { if (r.ok) location.hash = "#/train/live"; })}>Train now</Button>}
        </div>
      </div>
      <div className={styles.actions} role="group" aria-label="View">
        <Button aria-pressed={view === "sequence"} onClick={() => setView("sequence")}>Sequence</Button>
        <Button aria-pressed={view === "graph"} onClick={() => setView("graph")}>Graph</Button>
      </div>
      <div className={styles.editor}>
        {view === "sequence" ? (
          <div className={styles.canvas} role="region" aria-label="Workout steps">
            {workout.steps.length === 0 ? <p className={styles.empty}>Add a step to begin.</p>
              : <ol className={styles.sequence}>{workout.steps.map((s, i) => row(s, workout.steps, i, 0))}</ol>}
          </div>
        ) : (
          <div className={styles.canvas} role="region" aria-label="Workout graph">
            <ReactFlow nodes={graph.nodes.map((n) => ({ ...n, selected: n.id === selectedId }))} edges={graph.edges} nodeTypes={nodeTypes}
              defaultEdgeOptions={edgeOptions} nodesConnectable={false} nodesDraggable={false} onNodeClick={(_, n) => setSelectedId(n.data.step ? n.id : null)}
              fitView fitViewOptions={{ padding: 0.24, maxZoom: 1.15 }}>
              <Background gap={24} color="var(--line)" />
              <Controls showInteractive={false} />
            </ReactFlow>
          </div>
        )}
        <aside className={styles.sidebar} aria-label="Step properties">
          <div className={styles.actions}>
            <Button onClick={() => add("exercise")}>Add exercise</Button>
            <Button onClick={() => add("rest")}>Add rest</Button>
            <Button onClick={() => add("repeat")}>Add repeat</Button>
            <Button onClick={() => add("group")}>Add group</Button>
          </div>
          <p>New steps go after the selected step, or inside a selected repeat or group.</p>
          {selected && <StepProperties step={selected} options={exerciseOptions} onChange={update} />}
          {selected && <Button variant="danger" onClick={() => { edit(removeStep(workout.steps, selected.id)); setSelectedId(null); }}>Delete step</Button>}
          <p className={styles.validation} role="status">{problem ?? `${count} stations · Ready to save`}</p>
        </aside>
      </div>
      {(fileError || saving.error || creating.error) && <p className="error" role="alert">{fileError || saving.error || creating.error}</p>}
      {notice && <p className={styles.notice} role="status">{notice}</p>}
    </div>
  );
}

function StepProperties({ step, options, onChange }: { step: Step; options: { value: string; label: string }[]; onChange: (s: Step) => void }) {
  const number = (v: string) => Math.max(0, Math.floor(Number(v) || 0));
  if (step.type === "rest") {
    return <Field label="Rest (seconds)" type="number" min={1} max={600} value={step.duration_s || ""} onChange={(e) => onChange({ ...step, duration_s: number(e.target.value) })} />;
  }
  if (step.type === "repeat") {
    return <Field label="Repeat (times)" type="number" min={1} max={MAX_REPEATS} value={step.count || ""} onChange={(e) => onChange({ ...step, count: number(e.target.value) })} />;
  }
  if (step.type === "group") {
    return <Field label="Group title" maxLength={80} value={step.title} onChange={(e) => onChange({ ...step, title: e.target.value })} />;
  }
  const byTime = "duration_s" in step.target;
  const amount = byTime ? (step.target as { duration_s: number }).duration_s : (step.target as { reps: number }).reps;
  const set = (patch: Partial<ExerciseStep>) => {
    const next = { ...step, ...patch };
    for (const k of ["side", "sets", "rest_s"] as const) if (next[k] === undefined || next[k] === 0) delete next[k];
    onChange(next);
  };
  return (
    <>
      <Select label="Exercise" value={step.exercise} options={options} onChange={(e) => set({ exercise: e.target.value })} />
      <Select label="Side" value={step.side ?? ""} options={sideOptions} onChange={(e) => set({ side: (e.target.value || undefined) as StepSide | undefined })} />
      <Select label="Target" value={byTime ? "duration" : "reps"} options={[{ value: "reps", label: "Repetitions" }, { value: "duration", label: "Time (seconds)" }]}
        onChange={(e) => set({ target: e.target.value === "duration" ? { duration_s: 30 } : { reps: 10 } })} />
      <Field label={byTime ? "Seconds" : "Repetitions"} type="number" min={1} value={amount || ""}
        onChange={(e) => set({ target: byTime ? { duration_s: number(e.target.value) } : { reps: number(e.target.value) } })} />
      <Field label="Sets" type="number" min={1} max={20} value={step.sets ?? 1} onChange={(e) => set({ sets: number(e.target.value) || 1 })} />
      {(step.sets ?? 1) > 1 && <Field label="Rest between sets (seconds)" type="number" min={0} value={step.rest_s ?? 0} onChange={(e) => set({ rest_s: number(e.target.value) })} />}
    </>
  );
}

function FlowNode({ type, data, selected }: NodeProps<WorkoutNode>) {
  const s = data.step;
  const label = !s ? (type === "start" ? "Start" : "Finish")
    : s.type === "exercise" ? `${s.exercise.split(".").pop() ?? ""} · ${targetText(s)}`
    : s.type === "rest" ? `Rest ${s.duration_s} s` : s.type === "repeat" ? `Repeat ×${s.count}` : s.title;
  return (
    <div className={styles.node} data-kind={type} data-selected={selected}>
      {type !== "start" && <Handle type="target" position={Position.Left} id="in" aria-label="Input" />}
      <strong>{label}</strong>
      {s && isContainer(s) && (
        <div className={styles.ports}>
          <span>Body</span><span>Return</span><span>Next</span>
          <Handle type="source" position={Position.Bottom} id="body" style={{ left: "18%" }} aria-label="Body" />
          <Handle type="target" position={Position.Bottom} id="repeat" style={{ left: "50%" }} aria-label="Return" />
        </div>
      )}
      {type !== "finish" && <Handle type="source" position={Position.Right} id="next" aria-label="Next" />}
    </div>
  );
}

const nodeTypes = { start: FlowNode, finish: FlowNode, exercise: FlowNode, rest: FlowNode, repeat: FlowNode, group: FlowNode };
