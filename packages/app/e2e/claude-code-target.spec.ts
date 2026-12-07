import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("the Claude Code example: a sealed node with no Drill in, hook phases from the profile, marketplace packages, build plan export", async ({
  page,
}) => {
  page.on("dialog", (d) => void d.accept()); // "Open this example?"
  await page.goto("/");
  await page.getByRole("button", { name: "Templates", exact: true }).click();
  await page.getByRole("dialog").getByText("Example: Claude Code project", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // The opaque node: sealed on the canvas, closed-source note in the inspector, no way into it.
  const cc = page.getByTestId("node-Claude Code");
  await expect(cc.getByTestId("sealed-note")).toContainText("closed source");
  await cc.dblclick({ position: { x: 60, y: 14 } });
  const inspector = page.getByTestId("inspector");
  await expect(inspector.getByTestId("closed-source-note")).toContainText("build around it");
  await expect(inspector.getByRole("list", { name: "Documented extension points" })).toContainText("hooks");
  await expect(inspector.getByTestId("target-artifact")).toContainText("runtime");
  await expect(page.getByRole("button", { name: /Drill in/ })).toHaveCount(0);
  await expect(inspector.getByRole("button", { name: /subharness/i })).toHaveCount(0);
  await expect(page.getByTestId("choose-subharness")).toHaveCount(0);

  // Selected together with another block, there is still no way to make a subharness of it.
  const hookNode = page.getByTestId("node-Guard destructive Bash");
  await page.getByRole("button", { name: "Close inspector" }).click(); // it covers the hooks column
  await cc.getByText("Claude Code", { exact: true }).first().click();
  await hookNode
    .getByText("Guard destructive Bash", { exact: true })
    .first()
    .click({ modifiers: ["Shift"] });
  await page.getByRole("button", { name: "Edit selection" }).click();
  await expect(inspector).toContainText("Selected: Claude Code, Guard destructive Bash");
  await expect(inspector.getByTestId("choose-subharness")).toHaveCount(0);
  await expect(inspector).toContainText("closed-source block cannot be wrapped");

  // A hook: phase from the Claude Code events.
  await page.getByRole("button", { name: "Close inspector" }).click();
  await hookNode.dblclick({ position: { x: 60, y: 14 } });
  await expect(inspector.getByTestId("target-artifact")).toContainText("hook");
  await expect(inspector.locator('datalist option[value="PreToolUse"]')).toHaveCount(1);
  await expect(inspector.locator('datalist option[value="command"]')).toHaveCount(1);
  await inspector.getByLabel(/^Phase/).fill("PostToolUse");
  await inspector.getByLabel(/^Phase/).blur();
  await expect(inspector.getByLabel(/^Phase/)).toHaveValue("PostToolUse");

  // Target dialog: generic version label, Claude Code control modes.
  await page.getByRole("button", { name: "Target", exact: true }).click();
  const target = page.getByRole("dialog", { name: "Target" });
  await expect(target.getByTestId("target-runtime")).toHaveValue("claude-code");
  await expect(target.getByLabel("Version", { exact: true })).toHaveValue("2.1.337");

  // Packages dialog: a marketplace plugin shows marketplace fields and the plugin@marketplace spec.
  await target.getByRole("button", { name: /^Packages/ }).click();
  const packages = page.getByRole("dialog", { name: "Packages" });
  await packages.getByTestId("add-package").click();
  await packages.getByLabel("Origin").selectOption("third-party");
  await packages.getByLabel("Source").selectOption("marketplace");
  await expect(packages.getByLabel("Marketplace")).toBeVisible();
  await packages.getByLabel("Spec").fill("formatter@acme-tools");
  await packages.getByLabel("Marketplace").fill("github:acme/tools@main");
  await packages.getByLabel("Spec").focus();
  await expect(packages.getByTestId("pin-hint")).toContainText("Not pinned");
  await packages.getByLabel("Marketplace").fill("github:acme/tools@v1.2.0");
  await packages.getByLabel("Spec").focus();
  await expect(packages.getByTestId("pin-hint")).toContainText("Pinned");
  await page.keyboard.press("Escape");

  // The build plan is for Claude Code.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog").getByText("Build plan (Markdown)", { exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.plan\.md$/);
  const text = await readFile(await download.path(), "utf8");
  expect(text).toMatch(/claude plugin install|\.claude\/settings\.json/);
});

test("the Claude Code blueprint is in the repository blueprints list", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("Search nodes…").fill("claude");
  await expect(page.getByTestId("library-claude_code")).toBeVisible();
  await expect(page.getByTestId("library-ref:claude-code")).toBeVisible();
});

test("inserting the Claude Code blueprint gives one bare node with no Drill in", async ({ page }) => {
  await page.goto("/");
  await page.getByPlaceholder("Search nodes…").fill("claude");
  await page.getByTestId("library-ref:claude-code").click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("nothing to open");
  await expect(dialog.getByRole("button", { name: /open architecture/i })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Insert Claude Code node" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const cc = page.getByTestId("node-Claude Code");
  await expect(cc).toHaveCount(1);
  await expect(cc.getByTestId("sealed-note")).toBeVisible();
  await cc.dblclick({ position: { x: 60, y: 14 } });
  await expect(page.getByTestId("inspector").getByTestId("closed-source-note")).toBeVisible();
  await expect(page.getByRole("button", { name: /Drill in/ })).toHaveCount(0);
});
