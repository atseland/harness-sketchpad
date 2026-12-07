import "fake-indexeddb/auto";
import { connect, createBlock, instancesOf, newProject, ROOT_ID } from "@harness/core";
import { beforeEach, describe, expect, it } from "vitest";
import { expandFoldIds, foldId } from "@/canvas/flow-model";
import {
  addAgent,
  addItem,
  addPackage,
  assignBlock,
  createSubharness,
  editAgent,
  editPackage,
  extractSelection,
  makeUnique,
  newNeed,
  newSharedComponent,
  removeAgent,
  removePackage,
  removeSelection,
  setProjectTarget,
  shareSelectedNode,
  tidySelection,
  unpackInstance,
} from "./actions";
import { activeGraph, foldedLayers, materialize, redo, setFolded, undo, useEditor } from "./editor";
import { beginSession, db, loadActiveProject, persist } from "./persistence";

const s = () => useEditor.getState();

beforeEach(async () => {
  s().replaceProject(newProject());
  await db.projects.clear();
  await db.meta.clear();
  localStorage.clear();
});

describe("editor store", () => {
  it("records one undo step per edit and leaves UI state out of history", () => {
    const n = createBlock("trigger", 0, 0);
    s().edit((_p, g) => {
      g.nodes.push(n);
    });
    s().setUi({ leftOpen: false, viewMode: "Security" });
    s().select({ kind: "node", id: n.id });
    expect(useEditor.temporal.getState().pastStates).toHaveLength(1);

    undo();
    expect(activeGraph(s()).nodes).toHaveLength(0);
    expect(s().selection).toBeNull();
    redo();
    expect(activeGraph(s()).nodes.map((x) => x.id)).toEqual([n.id]);
  });

  it("returns to the root when undo removes the open subgraph", () => {
    let defId = "";
    s().edit((p) => {
      const g = { ...p.root, id: "sub-1", name: "Sub", nodes: [], edges: [], relations: [], layers: [] };
      p.subgraphs.push(g);
      defId = g.id;
    });
    s().activate(defId);
    expect(s().activeId).toBe(defId);
    undo();
    expect(s().activeId).toBe(ROOT_ID);
  });

  it("tidies only selected nodes as one undo step", async () => {
    const a = createBlock("trigger", 55, 95);
    const b = createBlock("agent", 685, 420);
    const untouched = createBlock("memory", 665, 710);
    s().edit((_p, g) => {
      g.nodes.push(a, b, untouched);
      connect(g, { node: a.id, port: a.outputs[0]?.id ?? "" }, { node: b.id, port: b.inputs[0]?.id ?? "" });
    });
    s().select({ kind: "node", id: b.id }, [a.id, b.id]);
    await tidySelection();
    const g = activeGraph(s());
    expect(g.nodes.find((n) => n.id === b.id)?.y).not.toBe(420);
    expect(g.nodes.find((n) => n.id === untouched.id)).toMatchObject({ x: 665, y: 710 });
    expect(Math.min(...g.nodes.filter((n) => n.id !== untouched.id).map((n) => n.x))).toBe(55);
    undo();
    expect(activeGraph(s()).nodes).toEqual([a, b, untouched]);
  });

  it("writes per-graph camera views back on materialize without touching history", () => {
    s().setUi({ views: { [ROOT_ID]: { x: 12, y: 34, zoom: 0.5 } } });
    expect(useEditor.temporal.getState().pastStates).toHaveLength(0);
    expect(materialize(s()).root.view).toEqual({ x: 12, y: 34, zoom: 0.5 });
    expect(s().project.root.view).not.toEqual({ x: 12, y: 34, zoom: 0.5 });
  });
});

describe("persistence", () => {
  it("saves, skips unchanged saves and restores the active project", async () => {
    const p = s().project;
    await beginSession(p.projectId);
    expect(await persist(p)).toBe("saved");
    expect(await persist(p)).toBe("unchanged");
    const restored = await loadActiveProject();
    expect(restored?.projectId).toBe(p.projectId);
  });

  it("refuses to overwrite a project another tab saved in between", async () => {
    const p = s().project;
    await beginSession(p.projectId);
    expect(await persist(p)).toBe("saved");
    await db.projects.update(p.projectId, { revision: 99 });
    const changed = structuredClone(p);
    changed.root.name = "Changed here";
    expect(await persist(changed)).toBe("conflict");
    expect((await db.projects.get(p.projectId))?.revision).toBe(99);
  });
});

describe("shared components through the store (Immer drafts)", () => {
  it("shares a node, places components and declares needs, each one undo step", () => {
    const n = createBlock("trace", 0, 0);
    s().edit((_p, g) => {
      g.nodes.push(n);
    });
    s().select({ kind: "node", id: n.id });
    shareSelectedNode();
    expect(s().project.components.map((c) => c.type)).toEqual(["trace"]);
    expect(activeGraph(s()).nodes).toHaveLength(0);
    const traceId = s().project.components[0]?.id ?? "";

    newSharedComponent("model_gateway", "Main gateway", { x: 0, y: 200 });
    createSubharness("Agent", { x: 300, y: 0 });
    expect(s().activeId).not.toBe(ROOT_ID);
    newNeed("model_gateway", "LLM gateway", true, { x: 0, y: 0 });
    addItem(`component:${traceId}`, { x: 0, y: 300 });
    expect(activeGraph(s()).shared.map((r) => r.kind)).toEqual(["need", "component"]);

    undo();
    expect(activeGraph(s()).shared.map((r) => r.kind)).toEqual(["need"]);
  });
});

describe("abstraction: fold and make subharness", () => {
  const team = () => {
    const nodes = ["trigger", "planner", "worker", "output"].map((t, i) => createBlock(t, i * 300, 0));
    s().edit((_p, g) => {
      g.nodes.push(...nodes);
      for (let i = 0; i < 3; i++) {
        const a = g.nodes[i];
        const b = g.nodes[i + 1];
        if (!a || !b) continue;
        const from = a.outputs[0];
        const to = b.inputs[0];
        if (from && to) connect(g, { node: a.id, port: from.id }, { node: b.id, port: to.id }, "flow");
      }
      g.layers.push({ id: "team", name: "Team", color: "#fff", members: [nodes[1]?.id ?? "", nodes[2]?.id ?? ""] });
    });
    return nodes;
  };

  it("folds as view state only, outside undo, and saves it with the file", () => {
    team();
    const steps = useEditor.temporal.getState().pastStates.length;
    setFolded("team", true);
    expect(foldedLayers(s())).toEqual(["team"]);
    expect(useEditor.temporal.getState().pastStates).toHaveLength(steps);
    expect(materialize(s()).root.view?.folded).toEqual(["team"]);
    setFolded("team", false);
    expect(materialize(s()).root.view?.folded).toBeUndefined();
  });

  it("extracts a team in one undo step, then unpacks and forks it", () => {
    const [, planner, worker] = team();
    const steps = useEditor.temporal.getState().pastStates.length;
    extractSelection([planner?.id ?? "", worker?.id ?? ""], "Agent team", {});
    const g = activeGraph(s());
    const instance = g.nodes.find((n) => n.type === "subharness");
    expect(instance?.label).toBe("Agent team");
    expect(g.nodes).toHaveLength(3);
    expect(g.edges).toHaveLength(2);
    expect(s().selection).toEqual({ kind: "node", id: instance?.id });
    expect(useEditor.temporal.getState().pastStates).toHaveLength(steps + 1);

    undo();
    expect(activeGraph(s()).nodes).toHaveLength(4);
    redo();

    const id = instance?.id ?? "";
    const def = s().project.subgraphs[0];
    s().edit((p, g2) => {
      const copy = JSON.parse(JSON.stringify(g2.nodes.find((n) => n.id === id)));
      copy.id = "copy";
      g2.nodes.push(copy);
      expect(instancesOf(p, def?.id ?? "")).toHaveLength(2);
    });
    makeUnique(id);
    expect(s().project.subgraphs).toHaveLength(2);

    unpackInstance(id);
    expect(
      activeGraph(s())
        .nodes.map((n) => n.type)
        .sort(),
    ).toEqual(["output", "planner", "subharness", "trigger", "worker"]);
    expect(s().project.subgraphs).toHaveLength(1);
  });

  it("never lets a folded node's id reach the model", () => {
    const [trigger, planner, worker] = team();
    const g = activeGraph(s());
    expect(expandFoldIds(g, [foldId("team"), trigger?.id ?? "", "fold:missing", "nope"]).sort()).toEqual(
      [planner?.id, worker?.id, trigger?.id].sort(),
    );
  });

  it("moves the selection onto the folded node and off it again", () => {
    const [trigger, planner, worker] = team();
    s().select({ kind: "node", id: worker?.id ?? "" }, [trigger?.id ?? "", planner?.id ?? "", worker?.id ?? ""]);
    setFolded("team", true);
    expect(s().selection).toEqual({ kind: "node", id: foldId("team") });
    expect(s().selectedNodes).toEqual([trigger?.id, foldId("team")]);
    setFolded("team", false);
    expect(s().selection).toEqual({ kind: "node", id: trigger?.id });
    expect(s().selectedNodes).toEqual([trigger?.id]);
  });

  it("selects the group when the only selected folded node is unfolded", () => {
    team();
    setFolded("team", true);
    s().select({ kind: "node", id: foldId("team") });
    setFolded("team", false);
    expect(s().selection).toEqual({ kind: "layer", id: "team" });
  });

  it("deletes a selected folded group's members in one undo step", () => {
    team();
    setFolded("team", true);
    s().select({ kind: "node", id: foldId("team") });
    const steps = useEditor.temporal.getState().pastStates.length;
    removeSelection();
    expect(
      activeGraph(s())
        .nodes.map((n) => n.type)
        .sort(),
    ).toEqual(["output", "trigger"]);
    expect(useEditor.temporal.getState().pastStates).toHaveLength(steps + 1);
  });

  it("brings an extracted folded group back folded on undo", () => {
    const [, planner, worker] = team();
    setFolded("team", true);
    extractSelection([planner?.id ?? "", worker?.id ?? ""], "", {});
    expect(activeGraph(s()).nodes.find((n) => n.type === "subharness")?.label).toBe("Subharness");
    expect(materialize(s()).root.view?.folded).toBeUndefined();
    undo();
    expect(materialize(s()).root.view?.folded).toEqual(["team"]);
  });
});

describe("target, packages and agents", () => {
  const steps = () => useEditor.temporal.getState().pastStates.length;

  it("sets and clears the target as single undo steps", () => {
    setProjectTarget({ runtime: "pi", version: undefined });
    expect(s().project.target).toEqual({ runtime: "pi" });
    setProjectTarget({ runtime: "pi", version: "1.0.0", control: "sdk" });
    expect(steps()).toBe(2);
    setProjectTarget(undefined);
    expect(s().project.target).toBeUndefined();
    undo();
    expect(s().project.target?.control).toBe("sdk");
  });

  it("adds, edits and deletes packages; delete clears node, component and agent references", () => {
    const n = createBlock("hook", 0, 0);
    s().edit((_p, g) => {
      g.nodes.push(n);
    });
    const id = addPackage({ name: "guard", origin: "own", spec: "./extensions/guard" });
    editPackage(id, { license: "MIT" });
    editPackage(id, { license: undefined, notes: "n" });
    expect(s().project.packages?.[0]).toMatchObject({ name: "guard", notes: "n" });
    expect(s().project.packages?.[0]).not.toHaveProperty("license");
    assignBlock(n.id, { packageId: id, runsIn: "agent" });
    const agent = addAgent({ name: "dev", packages: [id] });
    expect(activeGraph(s()).nodes[0]).toMatchObject({ packageId: id, runsIn: "agent" });

    const before = steps();
    expect(removePackage(id)).toBe(2);
    expect(steps()).toBe(before + 1);
    expect(s().project.packages).toBeUndefined();
    expect(activeGraph(s()).nodes[0]?.packageId).toBeUndefined();
    expect(s().project.agents?.[0]?.packages).toEqual([]);
    undo();
    expect(activeGraph(s()).nodes[0]?.packageId).toBe(id);
    assignBlock(n.id, { packageId: null, runsIn: null });
    expect(activeGraph(s()).nodes[0]).not.toHaveProperty("runsIn");
    expect(agent).toBeTruthy();
  });

  it("adds, edits and deletes agents", () => {
    const id = addAgent({ name: "planner" });
    editAgent(id, { role: "Plans", model: "m", tools: ["read"] });
    expect(s().project.agents?.[0]).toMatchObject({ role: "Plans", model: "m", graphId: ROOT_ID });
    editAgent(id, { model: undefined });
    expect(s().project.agents?.[0]).not.toHaveProperty("model");
    removeAgent(id);
    expect(s().project.agents).toBeUndefined();
    undo();
    expect(s().project.agents).toHaveLength(1);
  });
});
