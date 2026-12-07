import { expect, test } from "@playwright/test";

test("infrastructure blocks and templates, with the harness card", async ({ page }) => {
  page.on("dialog", (d) => void d.accept()); // "Replace current root canvas?"
  await page.goto("/");
  await page.getByTitle("Help and shortcuts").click();
  await expect(page.getByRole("dialog")).toContainText("Harness Sketchpad 6.0.0");
  await page.keyboard.press("Escape");
  // New blocks are in the library.
  await page.getByPlaceholder("Search nodes…").fill("egress");
  await page.getByTestId("library-egress_proxy").click();
  await expect(page.getByTestId("node-Egress Proxy / Network Policy")).toBeVisible();

  await page.getByRole("button", { name: "Templates" }).click();
  await page.getByRole("dialog").getByText("Secure execution platform", { exact: true }).click();
  await expect(page.getByTestId("stats")).toHaveText(/^13 nodes · 20 connections/);

  await page.getByRole("button", { name: /^Validate/ }).click();
  const card = page.getByTestId("harness-card");
  await expect(card.getByTestId("card-sandbox")).toContainText("✔ Sandboxing");
  await expect(card.getByTestId("card-sandbox")).toContainText("Egress proxy");
  await expect(card.getByTestId("card-knowledge")).toContainText("Not described");
  await card.getByRole("button", { name: "Credential broker" }).click();
  await expect(page.getByTestId("inspector")).toContainText("Credential Broker");
});
