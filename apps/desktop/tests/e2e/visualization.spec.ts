import { expect, test } from "@playwright/test";

test("Motion Studio switches tracking evidence without rebuilding the viewport", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /THREE|shader/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/#/studio");
  const canvas = page.getByRole("img", { name: /Motion skeleton/ });
  await expect(canvas).toBeVisible();
  await canvas.evaluate((node) => node.setAttribute("data-original-canvas", ""));
  const mode = page.getByLabel("Visualization mode");
  const legend = page.getByRole("complementary", { name: "Visualization legend" });
  await expect(legend.getByText("Left arm")).toBeVisible();

  await mode.selectOption("confidence");
  await expect(legend.getByText("High ≥ 80%")).toBeVisible();
  await mode.selectOption("fusion");
  await expect(legend.getByText("Predicted +50 ms")).toBeVisible();

  await mode.selectOption("reprojection");
  await expect(legend.getByText("Reprojection RMS")).toBeVisible();
  const explorer = page.getByRole("region", { name: "Scene explorer" });
  const pelvis = explorer.getByRole("button", { name: "pelvis", exact: true });
  await expect(pelvis).toContainText(/\d+\.\d px/);
  await pelvis.click();
  const properties = page.getByRole("region", { name: "Properties inspector" });
  await expect(properties.getByText("Reprojection RMS")).toBeVisible();

  await mode.selectOption("biomechanics");
  await page.getByRole("button", { name: "Inspect joint angles" }).click();
  await expect.poll(() => page.locator(".biomechanics-angle:visible").count()).toBeGreaterThan(0);
  await properties.getByRole("spinbutton", { name: "Min °" }).fill("10");
  await properties.getByRole("spinbutton", { name: "Max °" }).fill("90");
  await properties.getByRole("button", { name: "Apply range" }).click();
  const label = page.locator(".biomechanics-angle:visible").filter({ hasText: /\[10° to 90°\]/ });
  await expect(label).toBeVisible();
  await properties.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(label).toHaveCount(0);

  const opacity = page.getByRole("slider", { name: "Mesh opacity" });
  await opacity.focus();
  await opacity.press("Home");
  await expect(opacity).toHaveValue("0");
  await expect(legend.getByText("Illustrative mesh")).toHaveCount(0);
  await expect(canvas).toHaveAttribute("data-original-canvas", "");
  expect(errors).toEqual([]);
});
