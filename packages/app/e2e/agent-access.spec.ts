import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";

const cli = fileURLToPath(new URL("../../cli/bin/harness.mjs", import.meta.url));
const run = promisify(execFile);
const execute = (url: string, key: string, ...args: string[]) =>
  run(process.execPath, [cli, "live", ...args], {
    env: { ...process.env, HARNESS_URL: url, HARNESS_SESSION: key },
  });

test("an opt-in CLI session can inspect and propose; edits require review and undo as a batch", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  const url = new URL(page.url()).origin;
  const dir = await mkdtemp(join(tmpdir(), "harness-agent-"));
  try {
    await page.getByTestId("library-trigger").click();
    await page.getByRole("button", { name: "Agent access", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Agent access" });
    await dialog.getByRole("button", { name: "Open local session" }).click();
    await dialog.getByRole("button", { name: "Copy session key" }).click();
    const key = await page.evaluate(() => navigator.clipboard.readText());
    expect(key).toMatch(/^[\w-]{43}$/);
    const result = async (...args: string[]) => JSON.parse((await execute(url, key, ...args)).stdout);
    const forbidden = await fetch(`${url}/__harness_live/v1/resolve`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, Origin: url, "X-Harness-Editor": "1", "Content-Type": "application/json" },
      body: JSON.stringify({ id: "not-a-proposal", state: "applied" }),
    });
    expect(forbidden.status).toBe(401);
    const proposalFile = join(dir, "proposal.json");
    const submit = async (data: unknown) => {
      await writeFile(proposalFile, JSON.stringify(data));
      return result("propose", proposalFile);
    };
    const summary = await result("summary");
    expect(summary.data).toMatchObject({ activeGraph: "root", graphs: [{ id: "root", nodes: 1 }] });
    expect(JSON.stringify(summary)).not.toContain("Trigger / Input");
    const graph = await result("graph");
    const trigger = graph.data.blocks[0].id;
    expect((await result("node", trigger)).data.outputs[0].name).toBe("event");
    expect((await result("node")).data.id).toBe(trigger);

    const one = {
      version: 1,
      baseRevision: graph.revision,
      graphId: "root",
      title: "Review before publishing",
      operations: [
        {
          op: "add_block",
          as: "review",
          type: "approval",
          x: 550,
          y: 160,
          label: "Publish approval",
          config: { condition: "Before release" },
        },
        { op: "connect", from: { node: trigger, port: "event" }, to: { node: "review", port: "input" } },
      ],
    };
    expect(await submit(one)).toMatchObject({ state: "pending" });
    await expect(dialog).toContainText("Review before publishing");
    await expect(dialog).toContainText("Before release");
    await expect(page.getByTestId("node-Publish approval")).toHaveCount(0);
    await dialog.getByRole("button", { name: "Apply changes" }).click();
    await expect(dialog).toContainText("Last proposal: Review before publishing · applied.");
    await expect.poll(async () => (await result("graph")).data.connections).toBe(1);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("node-Publish approval")).toBeVisible();
    await page.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(page.getByTestId("node-Publish approval")).toHaveCount(0);
    await expect.poll(async () => (await result("graph")).data.connections).toBe(0);
    await expect(submit(one)).rejects.toMatchObject({ stderr: expect.stringContaining("Editor revision changed") });

    const latest = await result("status");
    await submit({ ...one, baseRevision: latest.revision, title: "Do not publish this" });
    await page.getByRole("button", { name: "Agent access", exact: true }).click();
    await expect(dialog).toContainText("Do not publish this");
    await dialog.getByRole("button", { name: "Reject proposal" }).click();
    await expect(dialog).toContainText("Last proposal: Do not publish this · rejected.");
    expect((await result("graph")).data.connections).toBe(0);
    await page.keyboard.press("Escape");
    await submit({ ...one, baseRevision: latest.revision, title: "Superseded by a local edit" });
    await page.getByTestId("library-output").click();
    await expect.poll(async () => (await result("status")).outcome.state).toBe("stale");
    await page.getByRole("button", { name: "Agent access", exact: true }).click();
    await expect(dialog).toContainText("stale (the design changed)");
    await dialog.getByRole("button", { name: "Close session" }).click();
    await expect(dialog).toContainText("No active session");
    await expect
      .poll(async () => {
        try {
          await result("summary");
          return "open";
        } catch {
          return "closed";
        }
      })
      .toBe("closed");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
