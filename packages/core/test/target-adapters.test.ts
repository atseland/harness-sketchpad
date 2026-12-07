import { describe, expect, it } from "vitest";
import {
  adapterFor,
  adapterOf,
  buildPlan,
  claudeCodeAdapter,
  codexAdapter,
  conform,
  createAgent,
  createPackage,
  isTargetImplemented,
  newProject,
  piAdapter,
  scaffold,
  setTarget,
  TargetNotImplementedError,
  targetOptions,
  validateArchitecture,
} from "../src";

describe("target registry", () => {
  it("has both adapters; no target means Pi", () => {
    expect(adapterOf("pi")).toBe(piAdapter);
    expect(adapterOf("claude-code")).toBe(claudeCodeAdapter);
    expect(adapterOf("codex")).toBe(codexAdapter);
    expect(adapterFor(undefined)).toBe(piAdapter);
    expect(isTargetImplemented("claude-code")).toBe(true);
    expect(isTargetImplemented("codex")).toBe(true);
    expect(isTargetImplemented("pi")).toBe(true);
  });

  it("fails clearly, not with a crash, for a runtime without adapter", () => {
    const p = newProject();
    setTarget(p, { runtime: "other" as never });
    const fs = { read: () => null, list: () => [] };
    for (const run of [() => buildPlan(p), () => scaffold(p), () => conform(p, fs)]) {
      expect(run).toThrow(TargetNotImplementedError);
      expect(run).toThrow(/not implemented yet/);
    }
    expect(() => validateArchitecture(p, "Implementation")).not.toThrow();
  });

  it("offers only what the target has; every value without target or adapter", () => {
    const pi = targetOptions({ runtime: "pi" });
    expect(pi.controlModes).not.toContain("headless");
    expect(pi.packageScopes).toEqual(["global", "project"]);
    expect(pi.packageSources).not.toContain("marketplace");
    const none = targetOptions(undefined);
    expect(none.controlModes).toContain("headless");
    const cc = targetOptions({ runtime: "claude-code" });
    expect(cc.controlModes).toEqual(["interactive", "sdk", "headless"]);
    expect(cc.packageSources).toEqual(["marketplace", "local"]);
    expect(cc.packageScopes).toEqual(["user", "project", "local", "managed"]);
    const cx = targetOptions({ runtime: "codex" });
    expect(cx.controlModes).toEqual(["interactive", "headless", "sdk", "rpc"]);
    expect(cx.packageScopes).toEqual(["user", "project", "managed"]);
    expect(targetOptions({ runtime: "other" as never })).toEqual(none);
  });
});

describe("Pi rejects values from other targets", () => {
  const project = () => {
    const p = newProject();
    setTarget(p, { runtime: "pi", control: "headless" });
    createPackage(p, { name: "mk", origin: "own", source: "marketplace", scope: "managed", spec: "./x" });
    createAgent(p, { name: "A", control: "headless" });
    return p;
  };
  const codes = ["pi_control_unsupported", "pi_scope_unsupported", "pi_source_unsupported"];

  it("errors in Implementation, warns in Sketch", () => {
    for (const [mode, severity] of [
      ["Implementation", "error"],
      ["Sketch", "warning"],
    ] as const) {
      const found = validateArchitecture(project(), mode).filter((i) => codes.includes(i.code));
      expect(new Set(found.map((i) => i.code))).toEqual(new Set(codes));
      expect(found.every((i) => i.severity === severity)).toBe(true);
      // target control and agent control are both reported
      expect(found.filter((i) => i.code === "pi_control_unsupported")).toHaveLength(2);
    }
  });
});
