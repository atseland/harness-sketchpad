import { BLOCKS } from "@harness/core";
import { Bot, BrainCircuit, Database, GitBranch, ListChecks, ShieldCheck, UserCheck, Workflow } from "lucide-react";
import { describe, expect, it } from "vitest";
import { BLOCK_ICONS, blockIconFamily } from "./block-icons";

describe("block icon language", () => {
  it("assigns a visual family to every catalog block, including hidden interface nodes", () => {
    expect(BLOCKS.filter(({ id }) => blockIconFamily(id) === "unknown")).toEqual([]);
    expect(blockIconFamily(undefined)).toBe("unknown");
    expect(blockIconFamily("constructor")).toBe("unknown");
  });

  it("keeps model, agent, storage and decision shapes distinct, even within the same role", () => {
    const icon = (type: string) => BLOCK_ICONS[blockIconFamily(type)];
    expect(icon("model")).toBe(BrainCircuit);
    expect(icon("model_gateway")).toBe(BrainCircuit);
    expect(icon("agent")).toBe(Bot);
    expect(icon("state")).toBe(Database);
    expect(icon("db")).toBe(Database);
    expect(icon("gate")).toBe(ListChecks);
    expect(icon("approval")).toBe(UserCheck);
    expect(icon("policy")).toBe(ShieldCheck);
    expect(icon("router")).toBe(GitBranch);
    expect(icon("subharness")).toBe(Workflow);
  });
});
