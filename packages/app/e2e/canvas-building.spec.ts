import { expect, type Page, test } from "@playwright/test";

const node = (page: Page, label: string) => page.getByTestId(`node-${label}`);
const stats = (page: Page) => page.getByTestId("stats");
const picker = (page: Page) => page.getByRole("dialog", { name: /^(Add a block|Add connected block|Insert a block|Choose ports)/ });

async function choose(page: Page, name: string) {
  const search = picker(page).getByRole("textbox", { name: "Find a block" });
  await search.fill(name);
  await picker(page).getByRole("button", { name, exact: true }).click();
}

async function start(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Close building blocks" }).click();
  await page.getByTestId("canvas").focus();
  await page.keyboard.press("Tab");
  await choose(page, "Trigger / Input");
  await node(page, "Trigger / Input").getByRole("button", { name: "Add after event" }).click();
  await expect(picker(page).getByRole("button", { name: "Trigger / Input", exact: true })).toHaveCount(0);
  await choose(page, "Agent Loop");
  await expect(stats(page)).toHaveText(/^2 nodes · 1 connections/);
}

/** Select the line without relying on its label or clickable bounding-box centre. */
async function selectFirstEdge(page: Page) {
  const edge = page.locator(".react-flow__edge").first();
  let point: { x: number; y: number } | undefined;
  await expect
    .poll(async () => {
      point =
        (await edge.locator(".react-flow__edge-path").evaluate((path: SVGPathElement) => {
          const matrix = path.getScreenCTM();
          if (!matrix) return null;
          for (const fraction of [0.5, 0.35, 0.65, 0.25, 0.75]) {
            const { x, y } = path.getPointAtLength(path.getTotalLength() * fraction).matrixTransform(matrix);
            if (document.elementFromPoint(x, y)?.closest(".react-flow__edge") === path.closest(".react-flow__edge")) return { x, y };
          }
          return null;
        })) ?? undefined;
      return point !== undefined;
    })
    .toBe(true);
  if (!point) throw new Error("No selectable point on the edge");
  await page.mouse.click(point.x, point.y);
  await expect(edge).toHaveClass(/selected/);
  return edge;
}

test("build a branch directly on the canvas and only open the inspector to edit", async ({ page }) => {
  await start(page);
  await expect(page.getByTestId("inspector")).toHaveCount(0);
  await node(page, "Agent Loop").getByRole("button", { name: "Add after done" }).click();
  await choose(page, "Quality Gate");
  const gate = node(page, "Quality Gate");
  await expect(gate.getByRole("button", { name: "Add after pass" })).toBeVisible();
  await gate.getByRole("button", { name: "Add after fail" }).click();
  await expect(picker(page)).toContainText("Quality Gate · fail");
  await choose(page, "Output / Response");
  await expect(stats(page)).toHaveText(/^4 nodes · 3 connections/);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stats(page)).toHaveText(/^3 nodes · 2 connections/);

  await gate.getByText("Quality Gate", { exact: true }).click();
  await expect(page.getByTestId("inspector")).toHaveCount(0);
  await gate.getByRole("button", { name: "Edit", exact: true }).click();
  const inspector = page.getByTestId("inspector");
  const criteria = inspector.getByRole("textbox", { name: "Acceptance criteria" });
  await criteria.fill("All required checks pass");
  await criteria.press("Tab");
  await expect(inspector.getByRole("region", { name: "Component explanation" })).toContainText("All required checks pass");
  await page.getByRole("button", { name: "Close inspector" }).click();
  await expect(inspector).toHaveCount(0);
  await expect(gate.getByRole("button", { name: "Add after fail" })).toBeVisible();
});

test("insert a block on an existing connection and undo exactly once", async ({ page }) => {
  await start(page);
  const first = await selectFirstEdge(page);
  const id = await first.getAttribute("data-id");
  await page.getByRole("button", { name: "Insert block on connection" }).click();
  await expect(picker(page).getByRole("button", { name: "Output / Response", exact: true })).toHaveCount(0);
  await choose(page, "Quality Gate");
  await expect(picker(page)).toContainText("Choose ports");
  await picker(page).getByRole("button", { name: "input → pass", exact: true }).click();
  await expect(stats(page)).toHaveText(/^3 nodes · 2 connections/);
  await expect(page.getByTestId("inspector")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(stats(page)).toHaveText(/^2 nodes · 1 connections/);
  await expect(page.locator(".react-flow__edge")).toHaveAttribute("data-id", id ?? "");
});

test("Space-drag pans even when the pointer starts on a block", async ({ page }) => {
  await start(page);
  const canvas = page.getByTestId("canvas");
  const trigger = node(page, "Trigger / Input");
  const viewport = page.locator(".react-flow__viewport");
  const beforeView = await viewport.getAttribute("style");
  const wrapper = trigger.locator("xpath=..");
  const beforeNode = await wrapper.getAttribute("style");
  const bounds = await trigger.boundingBox();
  if (!bounds) throw new Error("Trigger not present");
  await canvas.focus();
  await page.keyboard.down("Space");
  await expect(canvas).toHaveAttribute("data-panning", "true");
  await page.mouse.move(bounds.x + 70, bounds.y + 16);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 160, bounds.y + 76, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up("Space");
  await expect(viewport).not.toHaveAttribute("style", beforeView ?? "");
  const transform = (style: string | null) => style?.match(/transform: [^;]+/)?.[0] ?? "";
  expect(transform(await wrapper.getAttribute("style"))).toBe(transform(beforeNode));
});

test("an incompatible reconnection explains the mismatch and leaves the existing edge intact", async ({ page }) => {
  await start(page);
  const edge = page.locator(".react-flow__edge").first();
  await edge.press("Enter");
  await expect(edge).toHaveClass(/selected/);
  const startBox = await edge.locator(".react-flow__edgeupdater-target").boundingBox();
  if (!startBox) throw new Error("Target endpoint not present");
  await page.mouse.move(startBox.x + startBox.width / 2, startBox.y + startBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(startBox.x - 45, startBox.y - 25, { steps: 8 });
  const context = node(page, "Agent Loop").locator('.react-flow__handle[title="context : context"]');
  await expect(context).toHaveClass(/incompatible/);
  const drop = await context.boundingBox();
  if (!drop) throw new Error("Context input not present");
  await page.mouse.move(drop.x + drop.width / 2, drop.y + drop.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect(page.getByText("Incompatible ports: event → context. Original connection kept.")).toBeVisible();
  await expect(stats(page)).toHaveText(/^2 nodes · 1 connections/);
  await node(page, "Trigger / Input").getByText("Trigger / Input", { exact: true }).dblclick();
  await expect(page.getByRole("region", { name: "Component explanation" })).toContainText("Agent Loop · task");
});

test("reconnect a selected edge without replacing its identity", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Add block", exact: true }).click();
  await choose(page, "Quality Gate");
  const gate = node(page, "Quality Gate");
  const gateBox = await gate.boundingBox();
  if (!gateBox) throw new Error("Gate not present");
  await page.mouse.move(gateBox.x + 50, gateBox.y + 16);
  await page.mouse.down();
  await page.mouse.move(gateBox.x + 50, gateBox.y + 206, { steps: 12 });
  await page.mouse.up();
  await expect.poll(async () => (await gate.boundingBox())?.y).toBeGreaterThan(gateBox.y + 120);
  const edge = page.locator(".react-flow__edge").first();
  await edge.press("Enter");
  await expect(edge).toHaveClass(/selected/);
  const identity = await edge.getAttribute("data-id");
  const updater = edge.locator(".react-flow__edgeupdater-target");
  const box = await updater.boundingBox();
  if (!box) throw new Error("Target endpoint not present");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 30, box.y + 30, { steps: 6 });
  const input = gate.locator(".react-flow__handle.target.port");
  await expect(input).toBeVisible();
  const target = await input.boundingBox();
  if (!target) throw new Error("New input not present");
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 14 });
  await page.mouse.up();
  await expect(stats(page)).toHaveText(/^3 nodes · 1 connections/);

  await expect(edge).toHaveAttribute("data-id", identity ?? "");

  await node(page, "Trigger / Input").getByText("Trigger / Input", { exact: true }).dblclick();
  await expect(page.getByRole("region", { name: "Component explanation" })).toContainText("Quality Gate · input");
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await node(page, "Trigger / Input").getByText("Trigger / Input", { exact: true }).dblclick();
  await expect(page.getByRole("region", { name: "Component explanation" })).toContainText("Agent Loop · task");
});
