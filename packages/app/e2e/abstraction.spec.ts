import { expect, type Page, test } from "@playwright/test";

const inspector = (page: Page) => page.getByTestId("inspector");
const stats = (page: Page) => page.getByTestId("stats");
const TEAM = ["Lead model", "Worker model", "Acceptance gate", "Escalation reviewer"];

/** Load the orchestration template and select the agent team with modifier clicks. */
async function selectTeam(page: Page) {
  await page.goto("/");
  await page.getByRole("button", { name: "Templates" }).click();
  await page.getByRole("dialog").getByText("Deterministic orchestration", { exact: true }).click();
  await expect(stats(page)).toHaveText(/^11 nodes · 15 connections/);
  for (const [i, label] of TEAM.entries()) {
    // Click the title: feedback edges cross some node headers.
    await page
      .getByTestId(`node-${label}`)
      .getByText(label, { exact: true })
      .first()
      .click({ modifiers: i ? ["Shift"] : [] });
  }
  await page.getByRole("button", { name: "Edit selection" }).click();
  await expect(inspector(page)).toContainText("Escalation reviewer");
}

test("make the agent team a subharness, then unpack it again", async ({ page }) => {
  await selectTeam(page);
  await inspector(page).getByTestId("choose-subharness").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("4 block(s) move into a new subharness");
  await dialog.getByLabel("Name", { exact: true }).fill("Agent team");
  await dialog.getByTestId("confirm-extract").click();

  const instance = page.getByTestId("node-Agent team");
  await expect(instance).toBeVisible();
  await expect(stats(page)).toHaveText(/^8 nodes/);
  for (const label of TEAM) await expect(page.getByTestId(`node-${label}`)).toHaveCount(0);

  // The inside is a real graph with the team and its interface nodes.
  await instance.hover();
  const before = await page.locator(".react-flow__viewport").getAttribute("style");
  await instance.getByRole("button", { name: "Drill in" }).click();
  await expect(page.getByTestId("breadcrumbs")).toContainText("Agent team");
  for (const label of TEAM) await expect(page.getByTestId(`node-${label}`)).toBeVisible();
  await page.getByRole("button", { name: "Parent graph" }).click();
  await expect(instance.getByRole("button", { name: "Edit", exact: true })).toBeVisible();
  await expect(page.locator(".react-flow__viewport")).toHaveAttribute("style", before ?? "");
  await instance.getByRole("button", { name: "Edit", exact: true }).click();
  await inspector(page).getByRole("button", { name: "Unpack here" }).click();
  await expect(stats(page)).toHaveText(/^11 nodes · 15 connections/);
  await expect(page.getByTestId("node-Agent team")).toHaveCount(0);
});

test("fold the team into one node in the view, with merged edges, and unfold", async ({ page }) => {
  await selectTeam(page);
  const edgesBefore = await page.locator(".react-flow__edge").count();
  await inspector(page).getByTestId("choose-fold").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name", { exact: true }).fill("Team");
  await dialog.getByRole("button", { name: "Group and fold" }).click();

  const folded = page.getByTestId("folded-Team");
  await expect(folded.locator('svg[data-block-icon="group"]')).toBeVisible();
  await expect(folded).toContainText("4 nodes");
  for (const label of TEAM) await expect(page.getByTestId(`node-${label}`)).toHaveCount(0);
  // Same architecture, fewer drawn edges: internal ones are hidden, parallel ones merged.
  await expect(stats(page)).toHaveText(/^11 nodes · 15 connections/);
  await expect.poll(() => page.locator(".react-flow__edge").count()).toBeLessThan(edgesBefore);

  await folded.getByRole("button", { name: "Unfold", exact: true }).click();
  await expect(folded).toHaveCount(0);
  for (const label of TEAM) await expect(page.getByTestId(`node-${label}`)).toBeVisible();
});

test("grouping a folded node with others keeps the project loadable", async ({ page }) => {
  await selectTeam(page);
  await inspector(page).getByTestId("choose-fold").click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Team");
  await page.getByRole("dialog").getByRole("button", { name: "Group and fold" }).click();
  // The selection moved to the folded node, and the Inspector follows fold state.
  await expect(inspector(page)).toContainText("Folded group");
  await inspector(page).getByRole("button", { name: "Unfold", exact: true }).click();
  await expect(inspector(page)).not.toContainText("Folded group");
  await page.getByTestId("node-Lead model").getByText("Lead model", { exact: true }).click();
  await page.getByText("Team · 4", { exact: true }).click();
  await expect(inspector(page)).toContainText("Fold into one node");
  await inspector(page).getByTestId("choose-fold").click();
  await expect(inspector(page).getByRole("button", { name: "Unfold", exact: true })).toBeVisible();

  // Folded node + another node → a new folded group with real members only.
  await page.getByRole("button", { name: "Close inspector" }).click();
  await page.getByTestId("folded-Team").click({ position: { x: 30, y: 10 } });
  await page
    .getByTestId("node-Verified result")
    .getByText("Verified result", { exact: true })
    .click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Edit selection" }).click();
  await inspector(page).getByTestId("choose-fold").click();
  await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("Outer");
  await page.getByRole("dialog").getByRole("button", { name: "Group and fold" }).click();
  await expect(page.getByTestId("folded-Outer")).toContainText("5 nodes");

  // Wait for the debounced autosave to store the new group, then load it from IndexedDB.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<string>((resolve) => {
            const open = indexedDB.open("harness-sketchpad");
            open.onsuccess = () => {
              const all = open.result.transaction("projects").objectStore("projects").getAll();
              all.onsuccess = () => resolve(all.result.map((r: { json: string }) => r.json).join("\n"));
            };
          }),
      ),
    )
    .toContain('"name": "Outer"');
  await page.reload();
  await expect(stats(page)).toHaveText(/^11 nodes · 15 connections · 0 relations · 2 groups/);
  await expect(page.getByTestId("folded-Outer")).toBeVisible();
});

test("refuses duplicate interface port names", async ({ page }) => {
  await selectTeam(page);
  await inspector(page).getByTestId("choose-subharness").click();
  const dialog = page.getByRole("dialog");
  const ports = dialog.getByLabel(/^Port name for/);
  await expect(ports).toHaveCount(3);
  await ports.nth(0).fill("task");
  await ports.nth(1).fill("task");
  await expect(dialog.getByRole("alert")).toContainText("task");
  await expect(dialog.getByTestId("confirm-extract")).toBeDisabled();
  await ports.nth(1).fill("review");
  await expect(dialog.getByTestId("confirm-extract")).toBeEnabled();
});
