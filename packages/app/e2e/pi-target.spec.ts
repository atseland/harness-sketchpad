import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";

test("a Pi target with a package, a hook assigned to it, Pi validation and a build plan export", async ({ page }) => {
  await page.goto("/");

  // Target: Pi.
  await page.getByRole("button", { name: "Target", exact: true }).click();
  const target = page.getByRole("dialog", { name: "Target" });
  await target.getByTestId("target-runtime").selectOption("pi");
  await target.getByLabel("Version", { exact: true }).fill("0.70.0");
  await target.getByLabel("Control mode").focus();
  await target.getByLabel("Control mode").selectOption("sdk");

  // A third-party package without a pinned version.
  await target.getByRole("button", { name: /^Packages/ }).click();
  const packages = page.getByRole("dialog", { name: "Packages" });
  await packages.getByTestId("add-package").click();
  await packages.getByLabel("Name", { exact: true }).fill("guard");
  await packages.getByLabel("Origin").selectOption("third-party");
  await packages.getByLabel("Source").selectOption("npm");
  await packages.getByLabel("Spec").fill("npm:@example/guard");
  await packages.getByLabel("Version").focus();
  await expect(packages.getByTestId("pin-hint")).toContainText("Not pinned");
  await packages.getByRole("button", { name: "Back to list" }).click();
  await expect(packages).toContainText("Used by 0 references");
  await page.keyboard.press("Escape");

  // A hook assigned to the package, with a phase from the Pi events.
  await page.getByPlaceholder("Search nodes…").fill("hook");
  await page.getByTestId("library-hook").click();
  const hook = page.getByTestId("node-Lifecycle Hook / Middleware");
  await hook.dblclick({ position: { x: 60, y: 14 } });
  const inspector = page.getByTestId("inspector");
  await expect(inspector.getByTestId("target-artifact")).toContainText("event-handler");
  await expect(inspector.locator('datalist option[value="tool_call"]')).toHaveCount(1);
  await inspector.getByLabel(/^Phase/).fill("tool_call");
  await inspector.getByTestId("inspector-package").focus();
  await inspector.getByTestId("inspector-package").selectOption({ label: "guard" });
  await inspector.getByTestId("inspector-runs-in").selectOption("agent");
  await expect(hook.getByTestId("package-badge")).toContainText("guard");

  // Pi issues show up in validation.
  await page.getByRole("button", { name: /^Validate/ }).click();
  await expect(page.getByRole("dialog")).toContainText("pin a version");
  await page.keyboard.press("Escape");

  // The build plan includes the install command.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("dialog").getByText("Build plan (Markdown)", { exact: true }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/\.plan\.md$/);
  const path = await download.path();
  const text = await readFile(path, "utf8");
  expect(text).toContain("pi install npm:@example/guard");
});

test("the Pi example opens from Templates and shows its three agents", async ({ page }) => {
  page.on("dialog", (d) => void d.accept()); // "Open this example?"
  await page.goto("/");
  await page.getByRole("button", { name: "Templates", exact: true }).click();
  await page.getByRole("dialog").getByText("Example: Pi project", { exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Target", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Target" })
    .getByRole("button", { name: /^Agents/ })
    .click();
  const agents = page.getByRole("dialog", { name: "Agents" });
  for (const name of ["Planner", "Implementer", "Reviewer"]) await expect(agents).toContainText(name);
});
