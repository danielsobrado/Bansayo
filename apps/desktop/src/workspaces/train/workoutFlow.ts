import type { Edge, Node } from "@xyflow/react";
import type { ExerciseStep, Step, StepSide, WorkoutV2 } from "@contracts";
import { stations } from "./workoutStations";

/** The four strikes of the first builder; their v2 exercises (14 §8). */
export const LEGACY_MOVES = {
  jab: { exercise: "muay_thai.jab" },
  cross: { exercise: "muay_thai.cross" },
  left_teep: { exercise: "muay_thai.teep", side: "left" },
  right_teep: { exercise: "muay_thai.teep", side: "right" },
} as const satisfies Record<string, { exercise: string; side?: StepSide }>;
type LegacyMove = keyof typeof LEGACY_MOVES;

export const MAX_STEPS = 100;
export const MAX_REPEATS = 100;
export const MAX_DEPTH = 3;
const MAX_STATIONS = 1000;
export const MAX_FILE_BYTES = 128 * 1024;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

export type Container = Extract<Step, { type: "repeat" | "group" }>;
export const isContainer = (s: Step): s is Container => s.type === "repeat" || s.type === "group";

/** No id yet: the engine assigns `user.workout.<name>` on the first save. */
export function emptyWorkout(): WorkoutV2 {
  return { schema: "bansayo.workout/v2", id: "", version: 1, names: { display: "", aliases: [] }, steps: [] };
}

export function exampleWorkout(): WorkoutV2 {
  return {
    ...emptyWorkout(),
    names: { display: "Jab, Cross, Right Teep", aliases: [] },
    steps: [{
      type: "repeat", id: "loop", count: 10, steps: [
        { type: "exercise", id: "jab", exercise: "muay_thai.jab", target: { reps: 1 } },
        { type: "exercise", id: "cross", exercise: "muay_thai.cross", target: { reps: 1 } },
        { type: "exercise", id: "teep", exercise: "muay_thai.teep", side: "right", target: { reps: 1 } },
      ],
    }],
  };
}

// ---- tree editing ------------------------------------------------------------------------------

/** Calls `f` with the list holding step `id` and its index; returns a changed copy of the tree. */
function withList(steps: Step[], id: string, f: (list: Step[], i: number) => void): Step[] {
  const copy = steps.map((s) => (isContainer(s) ? { ...s, steps: withList(s.steps, id, f) } : s));
  const i = copy.findIndex((s) => s.id === id);
  if (i >= 0) f(copy, i);
  return copy;
}

export function findStep(steps: Step[], id: string | null): Step | undefined {
  for (const s of steps) {
    if (s.id === id) return s;
    const inner = isContainer(s) ? findStep(s.steps, id) : undefined;
    if (inner) return inner;
  }
  return undefined;
}

export const replaceStep = (steps: Step[], step: Step) => withList(steps, step.id, (list, i) => { list[i] = step; });
export const removeStep = (steps: Step[], id: string) => withList(steps, id, (list, i) => { list.splice(i, 1); });
export const moveStep = (steps: Step[], id: string, by: -1 | 1) => withList(steps, id, (list, i) => {
  const j = i + by;
  if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j]!, list[i]!];
});

/** Inside the selected repeat or group, after any other selected step, else at the end. */
export function insertStep(steps: Step[], selected: string | null, step: Step): Step[] {
  const at = findStep(steps, selected);
  if (!at) return [...steps, step];
  if (isContainer(at)) return replaceStep(steps, { ...at, steps: [...at.steps, step] });
  return withList(steps, at.id, (list, i) => { list.splice(i + 1, 0, step); });
}

export function allIds(steps: Step[]): string[] {
  return steps.flatMap((s) => [s.id, ...(isContainer(s) ? allIds(s.steps) : [])]);
}

/** `base`, or `base_2`, `base_3`… : the first id not in the tree. */
export function freshId(steps: Step[], base: string): string {
  const used = new Set(allIds(steps));
  const clean = base.replace(/[^A-Za-z0-9_-]+/g, "_").slice(0, 90) || "step";
  for (let n = 1; ; n++) if (!used.has(n === 1 ? clean : `${clean}_${n}`)) return n === 1 ? clean : `${clean}_${n}`;
}

/** Quick feedback while editing; the engine validates for real on save (14 §5). */
export function checkWorkout(w: WorkoutV2): string | null {
  const name = w.names.display.trim();
  if (!name || name.length > 80) return "Enter a workout name (up to 80 characters).";
  if (w.steps.length === 0) return "Add at least one step.";
  const ids = allIds(w.steps);
  if (ids.some((id) => !ID.test(id)) || new Set(ids).size !== ids.length) return "Give each step a unique id.";
  function level(steps: Step[], depth: number): string | null {
    if (steps.length === 0) return "Add a step to each repeat and group.";
    if (steps.length > MAX_STEPS) return `Use at most ${MAX_STEPS} steps per level.`;
    for (const s of steps) {
      if (s.type === "exercise") {
        if (!s.exercise) return "Choose an exercise for each exercise step.";
        const n = "reps" in s.target ? s.target.reps : s.target.duration_s;
        if (!Number.isInteger(n) || n < 1) return "Give each exercise a target of at least 1.";
      } else if (s.type === "rest") {
        if (!Number.isInteger(s.duration_s) || s.duration_s < 1) return "Give each rest at least 1 second.";
      } else {
        if (depth >= MAX_DEPTH) return `Nest repeats and groups at most ${MAX_DEPTH} deep.`;
        if (s.type === "repeat" && (!Number.isInteger(s.count) || s.count < 1 || s.count > MAX_REPEATS)) {
          return `Set each repeat to 1–${MAX_REPEATS} times.`;
        }
        const inner = level(s.steps, depth + 1);
        if (inner) return inner;
      }
    }
    return null;
  }
  return level(w.steps, 0) ?? (stations(w).length > MAX_STATIONS ? `Use at most ${MAX_STATIONS} stations per workout.` : null);
}

/** The phone's current importer takes a plain strike list; `null` when the workout needs more. */
export function phoneSteps(w: WorkoutV2): LegacyMove[] | null {
  const moves: LegacyMove[] = [];
  function walk(steps: Step[]): boolean {
    for (const s of steps) {
      if (s.type === "repeat") {
        for (let i = 0; i < s.count; i++) if (!walk(s.steps)) return false;
      } else if (s.type === "group") {
        if (!walk(s.steps)) return false;
      } else if (s.type === "rest" || !("reps" in s.target) || s.target.reps !== 1 || (s.sets ?? 1) !== 1) {
        return false;
      } else {
        const move = (Object.keys(LEGACY_MOVES) as LegacyMove[]).find((m) => {
          const l: { exercise: string; side?: StepSide } = LEGACY_MOVES[m];
          return l.exercise === s.exercise && l.side === s.side;
        });
        if (!move) return false;
        moves.push(move);
      }
    }
    return true;
  }
  return walk(w.steps) && moves.length > 0 && moves.length <= MAX_STATIONS ? moves : null;
}

// ---- graph view --------------------------------------------------------------------------------

export type NodeKind = "start" | "finish" | Step["type"] | "movement" | "loop";
export type WorkoutNode = Node<{ step?: Step; move?: LegacyMove; repeats?: number }, NodeKind> & { type: NodeKind };
type WorkoutEdge = Pick<Edge, "id" | "source" | "target" | "sourceHandle" | "targetHandle">;
export interface WorkoutGraph {
  nodes: WorkoutNode[];
  edges: WorkoutEdge[];
}
const COLUMN = 220;
const ROW = 130;

/**
 * The tree as a graph: steps chained by `next`, a repeat or group's body hanging off its `body`
 * handle, the body's last step returning to its `repeat` handle. Start and Finish frame the
 * top level. This is the first builder's port scheme, so `fromGraph` reads both.
 */
export function toGraph(steps: Step[]): WorkoutGraph {
  const nodes: WorkoutNode[] = [];
  const edges: WorkoutEdge[] = [];
  const node = (id: string, type: NodeKind, x: number, y: number, step?: Step) =>
    nodes.push({ id, type, position: { x: x * COLUMN, y: y * ROW }, data: step ? { step } : {}, draggable: false });
  const edge = (source: string, sourceHandle: string, target: string, targetHandle: string) =>
    edges.push({ id: `${source}-${sourceHandle}`, source, sourceHandle, target, targetHandle });
  /** Lays out a chain from column `x` on row `y`; returns the first free column. */
  function chain(list: Step[], from: [string, string], x: number, y: number, back: [string, string]): number {
    let prev = from;
    for (const s of list) {
      node(s.id, s.type, x, y, s);
      edge(prev[0], prev[1], s.id, "in");
      prev = [s.id, "next"];
      x = isContainer(s) ? Math.max(x + 1, chain(s.steps, [s.id, "body"], x, y + 1, [s.id, "repeat"])) : x + 1;
    }
    edge(prev[0], prev[1], back[0], back[1]);
    return x;
  }
  node("start", "start", 0, 0);
  node("finish", "finish", chain(steps, ["start", "next"], 1, 0, ["finish", "in"]), 0);
  return { nodes, edges };
}

/** Reads a graph back into steps: this view's own and the first builder's `movement`/`loop`. */
export function fromGraph({ nodes: list, edges }: WorkoutGraph): Step[] {
  const nodes = new Map(list.map((n) => [n.id, n]));
  const start = list.filter((n) => n.type === "start");
  if (nodes.size !== list.length || nodes.size > MAX_STEPS || start.length !== 1 || list.filter((n) => n.type === "finish").length !== 1) {
    throw new Error("Use one Start, one Finish, at most 100 nodes and unique ids.");
  }
  const next = new Map<string, WorkoutEdge>();
  for (const e of edges) {
    const key = `${e.source}:${e.sourceHandle}`;
    if (next.has(key)) throw new Error("Each handle accepts one connection.");
    next.set(key, e);
  }
  const visited = new Set([start[0]!.id]);
  function walk(from: string, loop?: string): Step[] {
    const steps: Step[] = [];
    for (let e = next.get(from); e; e = next.get(`${e.target}:next`)) {
      if (loop === e.target && e.targetHandle === "repeat") return steps;
      const n = nodes.get(e.target);
      if (!n || e.targetHandle !== "in" || visited.has(n.id)) throw new Error("Connect each loop body back to its own Return handle.");
      visited.add(n.id);
      if (n.type === "finish" && !loop) return steps;
      const step = n.data.step;
      if (n.type === "movement") {
        const move = n.data.move && Object.hasOwn(LEGACY_MOVES, n.data.move) ? LEGACY_MOVES[n.data.move] : null;
        if (!move) throw new Error("Choose a movement for each movement node.");
        const exercise: ExerciseStep & { type: "exercise" } = { type: "exercise", id: n.id, exercise: move.exercise, target: { reps: 1 } };
        if ("side" in move) exercise.side = move.side;
        steps.push(exercise);
      } else if (n.type === "loop") {
        steps.push({ type: "repeat", id: n.id, count: n.data.repeats ?? 0, steps: walk(`${n.id}:body`, n.id) });
      } else if (step && step.type === n.type && step.id === n.id) {
        steps.push(isContainer(step) ? { ...step, steps: walk(`${n.id}:body`, n.id) } : step);
      } else {
        throw new Error("This graph has a node the workout cannot use.");
      }
    }
    throw new Error(loop ? "Connect the last node in each loop body to Return." : "Connect Start through your workout to Finish.");
  }
  const steps = walk(`${start[0]!.id}:next`);
  if (visited.size !== nodes.size) throw new Error("Connect every node to the workout or remove unused nodes.");
  return steps;
}

// ---- files ---------------------------------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A v2 workout, or a first-builder graph (`kind: bansayo.workout`, `version: 1`) converted to one. */
export function readWorkout(json: string): WorkoutV2 {
  const invalid = () => new Error("This file is not a supported Bansayo workout.");
  const value: unknown = JSON.parse(json);
  if (!isRecord(value)) throw invalid();
  if (value.schema === "bansayo.workout/v2") {
    if (typeof value.id !== "string" || !isRecord(value.names) || typeof value.names.display !== "string" || !Array.isArray(value.steps)) throw invalid();
    return value as unknown as WorkoutV2;
  }
  if (value.kind !== "bansayo.workout" || value.version !== 1 || typeof value.name !== "string" || value.name.length > 80
    || !Array.isArray(value.nodes) || !Array.isArray(value.edges) || value.edges.length > MAX_STEPS * 2) throw invalid();
  const nodes = value.nodes.map((n: unknown) => {
    if (!isRecord(n) || typeof n.id !== "string" || !ID.test(n.id) || !isRecord(n.data)) throw invalid();
    const type = n.type;
    if (type !== "start" && type !== "finish" && type !== "movement" && type !== "loop") throw invalid();
    const move = typeof n.data.move === "string" ? n.data.move as LegacyMove : undefined;
    const repeats = typeof n.data.repeats === "number" ? n.data.repeats : undefined;
    return { id: n.id, type, position: { x: 0, y: 0 }, data: { move, repeats } } as WorkoutNode;
  });
  const edges = value.edges.map((e: unknown) => {
    if (!isRecord(e) || typeof e.source !== "string" || typeof e.target !== "string"
      || typeof e.sourceHandle !== "string" || typeof e.targetHandle !== "string") throw invalid();
    return { id: `${e.source}-${e.sourceHandle}`, source: e.source, target: e.target, sourceHandle: e.sourceHandle, targetHandle: e.targetHandle };
  });
  return { ...emptyWorkout(), names: { display: value.name, aliases: [] }, steps: fromGraph({ nodes, edges }) };
}
