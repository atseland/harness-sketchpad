import { expect, test } from "@playwright/test";

test("finds T3 Code capabilities and opens the cross-harness delegation blueprint", async ({ page }) => {
  await page.goto("/");
  const search = page.getByRole("textbox", { name: "Search nodes" });
  await search.fill("task_cancel");
  await expect(page.getByText("T3 Code", { exact: true })).toBeVisible();
  await expect(page.getByTestId("library-t3_task_followup")).toBeVisible();

  await search.fill("T3 Code");
  await page.getByTestId("library-ref:t3-code").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("alternatives, not parallel branches");
  await dialog.getByRole("button", { name: "Insert + open architecture" }).click();
  await expect(page.getByTestId("breadcrumbs")).toContainText("T3 Code · Cross-harness delegation");
  await expect(page.getByTestId("stats")).toHaveText(/^8 nodes · 12 connections/);
  for (const name of ["Pi Agent", "OpenCode", "Codex"]) await expect(page.getByTestId(`node-${name}`)).toBeVisible();

  await page.getByTestId("node-Delegate to one harness").dblclick();
  const guide = page.getByRole("region", { name: "Component explanation" });
  await expect(guide.getByRole("list", { name: "MCP tools" })).toContainText("delegate_task");
  await expect(guide).toContainText("not the parent conversation");
  await guide.getByRole("button", { name: "OpenCode · assignment" }).click();
  await expect(guide).toContainText("only if enabled and eligible");
});
