import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("the Codex example: hook events from the profile, plugin packages, build plan export", async ({ page }) => {
  page.on("dialog", (d) => void d.accept()); // "Open this example?"
  await page.goto("/");
  await page.getByRole("button", { name: "Templates", exact: true }).click();
  await page.getByRole("dialog").getByText("Example: Codex project", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  // A hook: phase and handler suggestions come from the Codex profile.
  const inspector = page.getByTestId("inspector");
  await page.getByTestId("node-Guard destructive Bash").dblclick({ position: { x: 60, y: 14 } });
  await expect(inspector.getByTestId("target-artifact")).toContainText("hook");
  await expect(inspector.locator('datalist option[value="PreToolUse"]')).toHaveCount(1);
  await expect(inspector.locator('datalist option[value="PermissionRequest"]')).toHaveCount(1);
  await expect(inspector.locator('datalist option[value="command"]')).toHaveCount(1);
  await expect(inspector.locator('datalist option[value="mcp_tool"]')).toHaveCount(1);
  await expect(inspector.locator('datalist option[value="prompt"]')).toHaveCount(0);
  await inspector.getByLabel(/^Phase/).fill("PostToolUse");
  await inspector.getByLabel(/^Phase/).blur();
  await expect(inspector.getByLabel(/^Phase/)).toHaveValue("PostToolUse");

  // Target dialog: Codex, with its control modes.
  await page.getByRole("button", { name: "Target", exact: true }).click();
  const target = page.getByRole("dialog", { name: "Target" });
  await expect(target.getByTestId("target-runtime")).toHaveValue("codex");
  await expect(target.getByLabel("Version", { exact: true })).toHaveValue("0.174.0");
  await expect(target.getByLabel("Control mode")).toHaveValue("headless");

  // Packages dialog: a marketplace plugin shows the marketplace field and the plugin@marketplace spec.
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

  // The build plan is for Codex.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog").getByText("Build plan (Markdown)", { exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.plan\.md$/);
  const text = await readFile(await download.path(), "utf8");
  expect(text).toContain(".codex/config.toml");
  expect(text).toContain("codex plugin add");
});
