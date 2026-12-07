import { fileURLToPath } from "node:url";
import { expect, type Locator, type Page, test } from "@playwright/test";

const fixture = fileURLToPath(new URL("../../core/test/fixtures/mixed.harness.json", import.meta.url));

const stats = (page: Page) => page.getByTestId("stats");
const node = (page: Page, label: string) => page.getByTestId(`node-${label}`);
const outPort = (n: Locator, index = 0) => n.locator(".react-flow__handle.source.port").nth(index);
const inPort = (n: Locator, index = 0) => n.locator(".react-flow__handle.target.port").nth(index);

/** A locator's box once the camera has stopped moving (fit-to-view animates after a drop). */
async function settledBox(page: Page, l: Locator) {
  let last = "";
  for (let i = 0; i < 40; i++) {
    const box = await l.boundingBox();
    const key = JSON.stringify(box);
    if (box && key === last) return box;
    last = key;
    await page.waitForTimeout(60);
  }
  throw new Error("element never settled");
}

/** Drag a library block onto the canvas with real HTML5 drag-and-drop. */
async function dropBlock(page: Page, type: string, at: { x: number; y: number }) {
  await page.getByTestId(`library-${type}`).dragTo(page.getByTestId("canvas"), { targetPosition: at });
}

/**
 * Start a connection drag from an output port. Ports appear when the node is hovered, and every
 * node shows its ports once a connection is in progress, so targets are measured after that.
 */
async function startDrag(page: Page, from: Locator) {
  const card = from.locator("xpath=ancestor::*[contains(@class,'hnode')]");
  await settledBox(page, card);
  await card.hover();
  const a = await from.boundingBox();
  if (!a) throw new Error("source handle not visible");
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 40, a.y + 20, { steps: 4 });
}

/** Press on one handle and release on another, moving in steps so React Flow sees a connection drag. */
async function dragBetween(page: Page, from: Locator, to: Locator) {
  await startDrag(page, from);
  const b = await to.boundingBox();
  if (!b) throw new Error("target handle not visible");
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 12 });
  await page.mouse.up();
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(stats(page)).toHaveText(/^0 nodes · 0 connections/);
});

test("drag blocks from the library and connect compatible ports", async ({ page }) => {
  await dropBlock(page, "trigger", { x: 60, y: 260 });
  await dropBlock(page, "agent", { x: 420, y: 260 });
  await expect(stats(page)).toHaveText(/^2 nodes · 0 connections/);

  const trigger = node(page, "Trigger / Input");
  const agent = node(page, "Agent Loop");
  await expect(trigger).toBeVisible();
  await expect(agent).toBeVisible();

  // event → task (any): compatible.
  await dragBetween(page, outPort(trigger), inPort(agent, 0));
  await expect(stats(page)).toHaveText(/^2 nodes · 1 connections/);
  await expect(page.locator(".react-flow__edge")).toHaveCount(1);
  await trigger.getByText("Trigger / Input", { exact: true }).dblclick();
  const guide = page.getByRole("region", { name: "Component explanation" });
  await guide.getByRole("button", { name: "Agent Loop · task" }).click();
  await expect(guide).toContainText("Stop criteria: not specified.");

  // Undo removes the connection, redo restores it.
  await page.keyboard.press("ControlOrMeta+z");
  await expect(stats(page)).toHaveText(/^2 nodes · 0 connections/);
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await expect(stats(page)).toHaveText(/^2 nodes · 1 connections/);
});

test("block icons stay consistent across the library, canvas and inspector", async ({ page }) => {
  for (const [type, label, family] of [
    ["state", "State Store", "storage"],
    ["model", "LLM / Model", "model"],
    ["gate", "Quality Gate", "check"],
    ["approval", "Human Approval", "review"],
  ] as const) {
    const item = page.getByTestId(`library-${type}`);
    const icon = `svg[data-block-icon="${family}"]`;
    await expect(item.locator(icon)).toBeVisible();
    await item.click();
    const added = node(page, label);
    await expect(added.locator(icon)).toBeVisible();
    await added.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(page.getByTestId("inspector").locator(icon)).toBeVisible();
    await page.getByRole("button", { name: "Close inspector" }).click();
  }
});

test("the inspector separates type guidance from editable criteria and project notes", async ({ page }) => {
  await page.getByTestId("library-gate").click();
  await node(page, "Quality Gate").getByRole("button", { name: "Edit", exact: true }).click();
  const inspector = page.getByTestId("inspector");
  const guide = inspector.getByRole("region", { name: "Component explanation" });
  await expect(guide).toContainText("How it works");
  await expect(guide).toContainText("Acceptance criteria: not specified.");
  await expect(guide).toContainText("No outgoing connection is drawn for “fail”.");
  const criteria = inspector.getByRole("textbox", { name: "Acceptance criteria" });
  await criteria.fill("Both checks pass");
  await criteria.press("Tab");
  await expect(guide).toContainText("Acceptance criteria: Both checks pass");
  const note = inspector.getByRole("textbox", { name: "Project note" });
  await note.fill("Keep for the release review.");
  await note.press("Tab");
  await expect(guide).not.toContainText("Keep for the release review.");
});

test("ports stay hidden until a node is hovered or selected", async ({ page }) => {
  await dropBlock(page, "agent", { x: 420, y: 260 });
  const agent = node(page, "Agent Loop");
  // A dropped block is selected; clear the selection and move the pointer away.
  await page.keyboard.press("Escape");
  await page.mouse.move(10, 600);
  await expect(agent.locator(".ports")).toBeHidden();
  await agent.hover();
  await expect(agent.locator(".ports")).toBeVisible();
  await agent.getByText("Agent Loop", { exact: true }).click();
  await page.mouse.move(10, 600);
  await expect(agent.locator(".ports")).toBeVisible();
});

test("incompatible ports are dimmed and refuse the connection", async ({ page }) => {
  await dropBlock(page, "trigger", { x: 60, y: 260 });
  await dropBlock(page, "agent", { x: 420, y: 260 });
  const trigger = node(page, "Trigger / Input");
  const agent = node(page, "Agent Loop");

  // event → context: incompatible types.
  const context = inPort(agent, 1);
  await startDrag(page, outPort(trigger));
  const to = await context.boundingBox();
  if (!to) throw new Error("handle not visible");
  await page.mouse.move(to.x - 40, to.y, { steps: 8 });
  await expect(context).toHaveClass(/incompatible/);
  await expect(inPort(agent, 0)).not.toHaveClass(/incompatible/);
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 4 });
  await page.mouse.up();

  await expect(stats(page)).toHaveText(/^2 nodes · 0 connections/);
});

test("dragging a node moves it as one undo step", async ({ page }) => {
  await dropBlock(page, "trigger", { x: 200, y: 260 });
  const trigger = node(page, "Trigger / Input");
  const before = await settledBox(page, trigger);

  await trigger.hover({ position: { x: 60, y: 14 } });
  await page.mouse.down();
  await page.mouse.move(before.x + 240, before.y + 120, { steps: 10 });
  await page.mouse.up();

  const after = await trigger.boundingBox();
  expect(after?.x).toBeGreaterThan(before.x + 100);

  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(async () => (await trigger.boundingBox())?.x).toBeCloseTo(before.x, 0);
});

test("opens a .harness.json file as a separate project", async ({ page }) => {
  const chooser = page.waitForEvent("filechooser");
  // The File System Access picker can't be automated; force the <input type=file> fallback.
  await page.evaluate(() => {
    delete (window as { showOpenFilePicker?: unknown }).showOpenFilePicker;
  });
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await (await chooser).setFiles(fixture);

  await expect(page.getByText("Imported mixed.harness.json")).toBeVisible();
  await expect(stats(page)).toHaveText(/^23 nodes · 31 connections/);
  await expect(node(page, "Agent Loop")).toBeVisible();
  await expect(node(page, "OpenCode")).toBeVisible();
});
