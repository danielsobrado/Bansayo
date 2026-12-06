import { describe, expect, it } from "vitest";
import { compileWorkout, exampleWorkout, makeNode, readWorkout, snapshot } from "./workoutFlow";

describe("workout workflows", () => {
  it("round-trips the editor graph and runs the example as ten full combinations", () => {
    const example = exampleWorkout();
    const graph = snapshot(example.name, example.nodes, example.edges);
    const steps = Array.from({ length: 10 }, () => ["jab", "cross", "right_teep"]).flat();
    const reopened = readWorkout(JSON.stringify({ ...graph, steps }));
    expect(snapshot(reopened.name, reopened.nodes, reopened.edges)).toEqual(graph);
    expect(compileWorkout(reopened)).toEqual(steps);
  });

  it("runs the inner loop fully on each outer repeat", () => {
    const flow = exampleWorkout();
    flow.nodes.push(makeNode("inner", "loop", 20, 20, { repeats: 2 }));
    flow.edges = flow.edges.map(edge => {
      if (edge.source === "jab") return { ...edge, target: "inner" };
      if (edge.source === "cross") return { ...edge, target: "inner", targetHandle: "repeat" };
      return edge;
    });
    flow.edges.push(
      { id: "inner-body", source: "inner", sourceHandle: "body", target: "cross", targetHandle: "in" },
      { id: "inner-next", source: "inner", sourceHandle: "next", target: "teep", targetHandle: "in" },
    );
    expect(compileWorkout(flow)).toEqual(Array.from({ length: 10 }, () => ["jab", "cross", "cross", "right_teep"]).flat());
    flow.nodes.find(node => node.id === "inner")!.data.repeats = 100;
    expect(() => compileWorkout(flow)).toThrow("at most 1000 movements");
  });

  it("rejects missing returns and extra connections from one handle", () => {
    const flow = exampleWorkout();
    const end = flow.edges.pop()!;
    expect(() => compileWorkout(flow)).toThrow("loop body to Return");
    flow.edges.push(end, { ...end, id: "another", target: "finish", targetHandle: "in" });
    expect(() => compileWorkout(flow)).toThrow("Each handle accepts one connection");
  });
});
