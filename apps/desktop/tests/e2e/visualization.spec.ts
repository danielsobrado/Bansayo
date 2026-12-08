import { expect, test } from "@playwright/test";
import type { SkeletonPose } from "@contracts";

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
  const opacity = page.getByRole("slider", { name: "Mesh opacity" });
  await expect(legend.getByText("Left side")).toBeVisible();
  await expect(opacity).toHaveValue("100");

  await mode.selectOption("confidence");
  await expect(opacity).toHaveValue("30");
  await expect(legend.getByText("High ≥ 80%")).toBeVisible();
  await canvas.evaluate(async (node, path) => {
    const { SkeletonRig } = await import(/* @vite-ignore */ path);
    const setPrediction = SkeletonRig.prototype.setPrediction;
    SkeletonRig.prototype.setPrediction = function (pose: SkeletonPose, previous: SkeletonPose | null, factor: number) {
      setPrediction.call(this, pose, previous, factor);
      if (this.predictions.some((marker: { visible: boolean }) => marker.visible)) {
        node.setAttribute("data-predicted-position-drawn", "");
        SkeletonRig.prototype.setPrediction = setPrediction;
      }
    };
  }, "/src/viewport/SkeletonRig.ts");
  await page.getByLabel("Motion", { exact: true }).selectOption("squat");
  await mode.selectOption("fusion");
  await expect(legend.getByText("Predicted +50 ms")).toBeVisible();
  await expect(canvas).toHaveAttribute("data-predicted-position-drawn", "");

  await mode.selectOption("reprojection");
  await expect(legend.getByText("Reprojection RMS")).toBeVisible();
  const explorer = page.getByRole("region", { name: "Scene explorer" });
  const pelvis = explorer.getByRole("button", { name: "pelvis", exact: true });
  await expect(pelvis).toContainText(/\d+\.\d px/);
  await pelvis.click();
  const properties = page.getByRole("region", { name: "Properties inspector" });
  await expect(properties.getByText("Reprojection RMS")).toBeVisible();

  await mode.selectOption("biomechanics");
  await expect(page.getByRole("checkbox", { name: "Joint angles", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Inspect joint angles" }).click();
  await expect.poll(() => page.locator(".biomechanics-angle:visible").count()).toBeGreaterThan(0);
  await properties.getByRole("spinbutton", { name: "Min °" }).fill("10");
  await properties.getByRole("spinbutton", { name: "Max °" }).fill("90");
  await properties.getByRole("button", { name: "Apply range" }).click();
  const label = page.locator(".biomechanics-angle:visible").filter({ hasText: /\[10° to 90°\]/ });
  await expect(label).toBeVisible();
  await properties.getByRole("button", { name: "Clear", exact: true }).click();
  await expect(label).toHaveCount(0);

  await opacity.focus();
  await opacity.press("Home");
  await expect(opacity).toHaveValue("0");
  await expect(legend.getByText("Illustrative mesh")).toHaveCount(0);
  await mode.selectOption("anatomical");
  await expect(opacity).toHaveValue("100");
  await opacity.press("ArrowLeft");
  await expect(opacity).toHaveValue("99");
  await mode.selectOption("fusion");
  await expect(opacity).toHaveValue("0");
  await mode.selectOption("anatomical");
  await expect(opacity).toHaveValue("99");
  await expect(canvas).toHaveAttribute("data-original-canvas", "");
  expect(errors).toEqual([]);
});

test("Motion Studio draws velocity-colored ribbons and describes their speed scale", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && /THREE|shader/i.test(message.text())) errors.push(message.text());
  });
  await page.goto("/#/studio");
  const canvas = page.getByRole("img", { name: /Motion skeleton/ });
  await expect(canvas).toBeVisible();
  await canvas.evaluate(async (_node, path) => {
    const { MotionRibbon } = await import(/* @vite-ignore */ path);
    MotionRibbon.prototype.onBeforeRender = function (renderer: { domElement: HTMLCanvasElement }) {
      const { count } = this.geometry.drawRange;
      const styles = this.geometry.getAttribute("trailStyle");
      if (count >= 12 && styles.getX(count / 3) > 0) renderer.domElement.setAttribute("data-speed-ribbon-drawn", "");
    };
  }, "/src/viewport/MotionRibbon.ts");

  const trajectories = page.getByRole("checkbox", { name: "Trajectories" });
  await trajectories.check();
  await expect(page.locator(".trajectory-scale")).toContainText("4+ m/s");
  await page.getByLabel("Motion", { exact: true }).selectOption("front_kick");
  await expect(canvas).toHaveAttribute("data-speed-ribbon-drawn", "");
  await trajectories.uncheck();
  await expect(page.locator(".trajectory-scale")).toHaveCount(0);
  expect(errors).toEqual([]);
});
