import type { Edge, Node } from "@xyflow/react";

export const movements = {
  jab: "Jab",
  cross: "Cross",
  left_teep: "Left teep",
  right_teep: "Right teep",
} as const;

export type Movement = keyof typeof movements;
export type NodeKind = "start" | "movement" | "loop" | "finish";
export type WorkoutNode = Node<{ move?: Movement; repeats?: number }, NodeKind> & { type: NodeKind };
type WorkoutEdge = Pick<Edge, "id" | "source" | "target" | "sourceHandle" | "targetHandle">;
export interface WorkoutFlow {
  kind: "bansayo.workout";
  version: 1;
  name: string;
  nodes: WorkoutNode[];
  edges: WorkoutEdge[];
}

export const MAX_NODES = 100;
export const MAX_REPEATS = 100;
const MAX_STEPS = 1000;
export const MAX_FILE_BYTES = 128 * 1024;

export function snapshot(name: string, nodes: WorkoutNode[], edges: WorkoutEdge[]): WorkoutFlow {
  return {
    kind: "bansayo.workout", version: 1, name,
    nodes: nodes.map(({ id, type, position, data }) => ({ id, type, position, data })),
    edges: edges.map(({ id, source, target, sourceHandle, targetHandle }) => ({ id, source, target, sourceHandle, targetHandle })),
  };
}

export function makeNode(id: string, type: NodeKind, x: number, y: number, data: WorkoutNode["data"] = {}): WorkoutNode {
  return { id, type, position: { x, y }, data, deletable: type !== "start" && type !== "finish" };
}

export function emptyWorkout(): WorkoutFlow {
  return {
    kind: "bansayo.workout", version: 1, name: "",
    nodes: [makeNode("start", "start", 0, 0), makeNode("finish", "finish", 460, 0)], edges: [],
  };
}

export function exampleWorkout(): WorkoutFlow {
  const nodes = [
    makeNode("start", "start", 0, 0),
    makeNode("loop", "loop", 225, 0, { repeats: 10 }),
    makeNode("finish", "finish", 685, 0),
    makeNode("jab", "movement", 110, 220, { move: "jab" }),
    makeNode("cross", "movement", 335, 220, { move: "cross" }),
    makeNode("teep", "movement", 560, 220, { move: "right_teep" }),
  ];
  const edge = (source: string, target: string, sourceHandle = "next", targetHandle = "in"): WorkoutEdge =>
    ({ id: `${source}-${sourceHandle}`, source, target, sourceHandle, targetHandle });
  return {
    kind: "bansayo.workout", version: 1, name: "Jab, Cross, Right Teep", nodes,
    edges: [
      edge("start", "loop"), edge("loop", "finish"), edge("loop", "jab", "body"),
      edge("jab", "cross"), edge("cross", "teep"), edge("teep", "loop", "next", "repeat"),
    ],
  };
}

export function validConnection(source: WorkoutNode | undefined, target: WorkoutNode | undefined, edge: Omit<WorkoutEdge, "id">) {
  return source && target && source.id !== target.id && source.type !== "finish" && target.type !== "start"
    && (edge.sourceHandle === "next" || (source.type === "loop" && edge.sourceHandle === "body"))
    && (edge.targetHandle === "in" || (target.type === "loop" && edge.targetHandle === "repeat"));
}

/** Follow each loop body once to validate its return edge, then expand its repetitions. */
export function compileWorkout(flow: WorkoutFlow): Movement[] {
  if (!flow.name.trim() || flow.name.length > 80) throw new Error("Enter a workout name (up to 80 characters).");
  if (flow.nodes.length > MAX_NODES) throw new Error(`Use at most ${MAX_NODES} nodes.`);
  const nodes = new Map(flow.nodes.map(node => [node.id, node]));
  const start = flow.nodes.filter(node => node.type === "start");
  const finish = flow.nodes.filter(node => node.type === "finish");
  if (nodes.size !== flow.nodes.length || start.length !== 1 || finish.length !== 1) {
    throw new Error("Use one Start, one Finish, and unique nodes.");
  }

  const outgoing = new Map<string, WorkoutEdge>();
  const incoming = new Set<string>();
  for (const edge of flow.edges) {
    const out = `${edge.source}:${edge.sourceHandle}`;
    const into = `${edge.target}:${edge.targetHandle}`;
    if (!validConnection(nodes.get(edge.source), nodes.get(edge.target), edge) || outgoing.has(out) || incoming.has(into)) {
      throw new Error("Each handle accepts one connection. Use a loop’s Return handle for the return edge.");
    }
    outgoing.set(out, edge);
    incoming.add(into);
  }

  const visited = new Set([start[0]!.id]);
  function walk(first: WorkoutEdge | undefined, loopId?: string): Movement[] {
    const steps: Movement[] = [];
    for (let edge = first; edge;) {
      if (loopId === edge.target && edge.targetHandle === "repeat") return steps;
      const node = nodes.get(edge.target)!;
      if (edge.targetHandle === "repeat" || visited.has(node.id)) {
        throw new Error("Connect each loop body back to its own Return handle.");
      }
      visited.add(node.id);
      if (node.type === "finish" && !loopId) return steps;
      if (node.type === "movement") {
        if (!node.data.move || !Object.hasOwn(movements, node.data.move)) throw new Error("Choose a movement for each movement node.");
        steps.push(node.data.move);
      } else if (node.type === "loop") {
        const repeats = node.data.repeats ?? 0;
        if (!Number.isInteger(repeats) || repeats < 1 || repeats > MAX_REPEATS) {
          throw new Error(`Set each loop to 1–${MAX_REPEATS} repeats.`);
        }
        const body = walk(outgoing.get(`${node.id}:body`), node.id);
        if (!body.length) throw new Error("Add a movement to each loop body.");
        if (steps.length + body.length * repeats > MAX_STEPS) throw new Error(`Use at most ${MAX_STEPS} movements per workout.`);
        for (let i = 0; i < repeats; i++) steps.push(...body);
      }
      if (steps.length > MAX_STEPS) throw new Error(`Use at most ${MAX_STEPS} movements per workout.`);
      edge = outgoing.get(`${node.id}:next`);
    }
    throw new Error(loopId ? "Connect the last node in each loop body to Return." : "Connect Start through your workout to Finish.");
  }

  const steps = walk(outgoing.get(`${start[0]!.id}:next`));
  if (visited.size !== nodes.size) throw new Error("Connect every node to the workout or remove unused nodes.");
  if (!steps.length) throw new Error("Add at least one movement.");
  return steps;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value);
const coordinate = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

export function readWorkout(json: string): WorkoutFlow {
  const invalid = () => new Error("This file is not a supported Bansayo workout.");
  const value: unknown = JSON.parse(json);
  if (!isRecord(value) || value.kind !== "bansayo.workout" || value.version !== 1 || typeof value.name !== "string"
    || value.name.length > 80 || !Array.isArray(value.nodes) || value.nodes.length > MAX_NODES
    || !Array.isArray(value.edges) || value.edges.length > MAX_NODES * 2) throw invalid();

  const nodes = value.nodes.map((node: unknown) => {
    if (!isRecord(node) || !isId(node.id) || !isRecord(node.position) || !isRecord(node.data)
      || !coordinate(node.position.x) || !coordinate(node.position.y)) throw invalid();
    const { id, type, position: { x, y }, data } = node;
    if (type === "start" || type === "finish") return makeNode(id, type, x, y);
    if (type === "movement" && typeof data.move === "string" && Object.hasOwn(movements, data.move)) {
      return makeNode(id, type, x, y, { move: data.move as Movement });
    }
    if (type === "loop" && typeof data.repeats === "number") return makeNode(id, type, x, y, { repeats: data.repeats });
    throw invalid();
  });
  const edges = value.edges.map((edge: unknown) => {
    if (!isRecord(edge)) throw invalid();
    const { id, source, target, sourceHandle, targetHandle } = edge;
    if (!isId(id) || !isId(source) || !isId(target) || (sourceHandle !== "next" && sourceHandle !== "body")
      || (targetHandle !== "in" && targetHandle !== "repeat")) throw invalid();
    return { id, source, target, sourceHandle, targetHandle };
  });
  if (new Set(edges.map(edge => edge.id)).size !== edges.length) throw invalid();
  return { kind: "bansayo.workout", version: 1, name: value.name, nodes, edges };
}
