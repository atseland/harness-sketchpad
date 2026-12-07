import { expect, type Page, test } from "@playwright/test";

const inspector = (page: Page) => page.getByTestId("inspector");

test("a shared gateway is placed once, needed by a subharness and bound per instance", async ({ page }) => {
  await page.goto("/");

  // A shared component on the root graph.
  await page.getByTestId("new-component").click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Main gateway");
  await page.getByRole("button", { name: "Create and place here" }).click();
  const gateway = page.getByTestId("shared-Main gateway");
  await expect(gateway.locator('svg[data-block-icon="model"]')).toBeVisible();
  // Drag it out of the way so the instance inserted next doesn't cover it; the move must persist.
  const box = await gateway.boundingBox();
  if (!box) throw new Error("placement not visible");
  await page.mouse.move(box.x + 40, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + 260, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await gateway.boundingBox())?.y ?? 0).toBeGreaterThan(box.y + 200);

  // A subharness that declares a need for a model gateway.
  await page.getByRole("button", { name: "New subharness" }).click();
  await page.getByLabel("New subharness name").fill("Agent");
  await page.getByRole("button", { name: "Create + insert" }).click();
  await expect(page.getByTestId("breadcrumbs")).toContainText("Agent");
  await page.getByTestId("new-need").click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("LLM gateway");
  await page.getByRole("button", { name: "Declare and place here" }).click();
  const need = page.getByTestId("shared-LLM gateway");
  await expect(need.locator('svg[data-block-icon="model"]')).toBeVisible();
  await expect(need).toContainText("Need");

  // Back on the root, the instance shows the unbound need until it is bound.
  await page.getByRole("button", { name: "Parent graph" }).click();
  const instance = page.getByTestId("node-Agent");
  await expect(instance.getByTestId("needs-badge")).toHaveText("1 of 1 needs unbound");
  await instance.dblclick({ position: { x: 60, y: 14 } });
  await inspector(page).getByTestId("binding-LLM gateway").selectOption({ label: "Main gateway" });
  await expect(instance.getByTestId("needs-badge")).toHaveText("1 need bound");

  // The component knows who uses it, through the binding.
  await page.getByTestId("shared-Main gateway").click();
  await expect(inspector(page)).toContainText("Shared component · edits apply everywhere");
  await expect(inspector(page)).toContainText("binds a need");
  await expect(inspector(page).getByRole("region", { name: "Component explanation" })).toContainText(
    "This placement refers to the shared component “Main gateway”.",
  );

  // Binding is one undo step.
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+z");
  await expect(instance.getByTestId("needs-badge")).toHaveText("1 of 1 needs unbound");
});

test("make an existing node shared and place it in another graph", async ({ page }) => {
  await page.goto("/");
  await page.getByTestId("library-trace").click();
  const trace = page.getByTestId("node-Trace / Logging");
  await expect(trace).toBeVisible();
  await trace.getByRole("button", { name: "Edit", exact: true }).click();
  await inspector(page).getByRole("button", { name: "Make shared component" }).click();
  await expect(page.getByTestId("shared-Trace / Logging")).toBeVisible();
  await expect(trace).toHaveCount(0);

  // Place the same component in a subharness from the library.
  await page.getByRole("button", { name: "New subharness" }).click();
  await page.getByLabel("New subharness name").fill("Worker");
  await page.getByRole("button", { name: "Create + insert" }).click();
  await page.getByTestId(/^library-component:/).click();
  const placed = page.getByTestId("shared-Trace / Logging");
  await expect(placed).toBeVisible();
  await expect(placed).toContainText("2 graphs");
});
