import { useEffect, useMemo, useRef, useState } from "react";
import {
  addEdge, Background, Controls, Handle, MarkerType, Position, ReactFlow,
  useEdgesState, useNodesState,
  type Edge, type IsValidConnection, type NodeProps, type OnConnect, type ReactFlowInstance,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import { Button } from "../../ui/Button";
import { Field } from "../../ui/Field";
import { Select } from "../../ui/Select";
import {
  compileWorkout, emptyWorkout, exampleWorkout, makeNode, MAX_FILE_BYTES, MAX_NODES, MAX_REPEATS,
  movements, readWorkout, snapshot, validConnection, type Movement, type WorkoutFlow, type WorkoutNode,
} from "./workoutFlow";
import styles from "./workoutBuilder.module.css";

const DRAFT_KEY = "bansayo.workout.draft.v1";
const moveOptions = Object.entries(movements).map(([value, label]) => ({ value, label }));
const edgeOptions = { markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } };

function FlowNode({ type, data, selected }: NodeProps<WorkoutNode>) {
  const label = type === "movement" ? movements[data.move ?? "jab"] : type === "loop" ? `Repeat ×${data.repeats}` : type === "start" ? "Start" : "Finish";
  return (
    <div className={styles.node} data-kind={type} data-selected={selected}>
      {type !== "start" && <Handle type="target" position={Position.Left} id="in" aria-label="Input" />}
      <strong>{label}</strong>
      {type === "loop" && (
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

const nodeTypes = { start: FlowNode, movement: FlowNode, loop: FlowNode, finish: FlowNode };

function loadDraft() {
  try {
    const json = localStorage.getItem(DRAFT_KEY);
    if (json) return readWorkout(json);
  } catch {
    // A stale or inaccessible draft should not block the editor.
  }
  return exampleWorkout();
}

export function WorkoutBuilder() {
  const [initial] = useState(loadDraft);
  const [name, setName] = useState(initial.name);
  const [nodes, setNodes, onNodesChange] = useNodesState(initial.nodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges);
  const [fileError, setFileError] = useState("");
  const [fileNotice, setFileNotice] = useState("");
  const [opening, setOpening] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const canvas = useRef<ReactFlowInstance<WorkoutNode, Edge>>(null);
  const selected = nodes.find(node => node.selected);
  const selectedEdge = edges.some(edge => edge.selected);
  const flow = useMemo(() => snapshot(name, nodes, edges), [name, nodes, edges]);
  const validation = useMemo(() => {
    try {
      return { steps: compileWorkout(flow), error: "" };
    } catch (error) {
      return { steps: null, error: (error as Error).message };
    }
  }, [flow]);

  useEffect(() => {
    if (nodes.some(node => node.dragging)) return;
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify(flow)); } catch { /* Export still works. */ }
  }, [flow, nodes]);

  function showFlow(next: WorkoutFlow) {
    setName(next.name);
    setNodes(next.nodes);
    setEdges(next.edges);
    setFileError("");
    setFileNotice("");
    void canvas.current?.fitView({ nodes: next.nodes, padding: 0.24, maxZoom: 1.15 });
  }

  async function openFile(file: File) {
    setOpening(true);
    setFileError("");
    setFileNotice("");
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error("Choose a Bansayo workout JSON file under 128 KB.");
      const next = readWorkout(await file.text());
      compileWorkout(next);
      showFlow(next);
    } catch (error) {
      setFileError(error instanceof SyntaxError ? "The file does not contain valid JSON." : (error as Error).message);
    } finally {
      setOpening(false);
    }
  }

  function saveFile() {
    if (!validation.steps) return;
    const json = JSON.stringify({ ...flow, name: name.trim(), steps: validation.steps }, null, 2);
    const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "workout"}.bansayo.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setFileError("");
    setFileNotice("Send this file to your phone and open Solo training → Import workout.");
  }

  function addNode(type: "movement" | "loop") {
    let x = 0;
    let y = 110;
    while (nodes.some(node => Math.abs(node.position.x - x) < 185 && Math.abs(node.position.y - y) < 82)) {
      x += 220;
      if (x > 660) { x = 0; y += 110; }
    }
    const node = makeNode(crypto.randomUUID(), type, x, y, type === "loop" ? { repeats: 10 } : { move: "jab" });
    setNodes(current => [...current.map(item => ({ ...item, selected: false })), { ...node, selected: true }]);
    setEdges(current => current.map(edge => ({ ...edge, selected: false })));
    void canvas.current?.fitView({ padding: 0.24, maxZoom: 1.15 });
  }

  function updateSelected(data: WorkoutNode["data"]) {
    setNodes(current => current.map(node => node.id === selected?.id ? { ...node, data } : node));
  }

  function removeSelected() {
    const removed = new Set(nodes.filter(node => node.selected && node.deletable).map(node => node.id));
    setNodes(current => current.filter(node => !removed.has(node.id)));
    setEdges(current => current.filter(edge => !edge.selected && !removed.has(edge.source) && !removed.has(edge.target)));
  }

  const canConnect: IsValidConnection<Edge> = connection => {
    const source = nodes.find(node => node.id === connection.source);
    const target = nodes.find(node => node.id === connection.target);
    return Boolean(validConnection(source, target, connection)) && !edges.some(edge => (
      (edge.source === connection.source && edge.sourceHandle === connection.sourceHandle)
      || (edge.target === connection.target && edge.targetHandle === connection.targetHandle)
    ));
  };
  const connect: OnConnect = connection => {
    if (canConnect(connection)) setEdges(current => addEdge({ ...connection, id: crypto.randomUUID() }, current));
  };

  return (
    <div className={styles.builder}>
      <div className={styles.toolbar}>
        <Field label="Workout name" maxLength={80} value={name} onChange={event => setName(event.target.value)} />
        <div className={styles.actions}>
          <Button disabled={opening} onClick={() => showFlow(emptyWorkout())}>New workout</Button>
          <Button disabled={opening} onClick={() => input.current?.click()}>Open JSON</Button>
          <input hidden ref={input} type="file" accept=".json,application/json" onChange={event => {
            const file = event.currentTarget.files?.[0];
            if (file) void openFile(file);
            event.currentTarget.value = "";
          }} />
          <Button variant="primary" disabled={!validation.steps} onClick={saveFile}>Save JSON</Button>
        </div>
      </div>
      <div className={styles.editor}>
        <div className={styles.canvas} aria-label="Workout graph" role="region">
          <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} defaultEdgeOptions={edgeOptions}
            onInit={instance => { canvas.current = instance; }} onNodesChange={onNodesChange} onEdgesChange={onEdgesChange}
            onConnect={connect} isValidConnection={canConnect} fitView fitViewOptions={{ padding: 0.24, maxZoom: 1.15 }}>
            <Background gap={24} color="var(--line)" />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>
        <aside className={styles.sidebar} aria-label="Workflow controls">
          <div className={styles.actions}>
            <Button disabled={nodes.length >= MAX_NODES} onClick={() => addNode("movement")}>Add movement</Button>
            <Button disabled={nodes.length >= MAX_NODES} onClick={() => addNode("loop")}>Add loop</Button>
          </div>
          {selected?.type === "movement" && <Select label="Movement" value={selected.data.move} options={moveOptions}
            onChange={event => updateSelected({ move: event.target.value as Movement })} />}
          {selected?.type === "loop" && <Field label="Repeats" type="number" min={1} max={MAX_REPEATS} value={selected.data.repeats || ""}
            onChange={event => updateSelected({ repeats: Number(event.target.value) })} />}
          {(selected?.deletable || selectedEdge) && <Button variant="danger" onClick={removeSelected}>Delete selected</Button>}
          <p>Drag from an output to an input. Connect a loop’s Body to its first movement and its last movement back to Return. Next continues after the loop.</p>
          <p className={styles.validation} role="status">
            {validation.steps ? `${validation.steps.length} movements · Ready to save` : validation.error}
          </p>
        </aside>
      </div>
      {fileError && <p className="error" role="alert">{fileError}</p>}
      {fileNotice && <p className={styles.notice} role="status">{fileNotice}</p>}
    </div>
  );
}
