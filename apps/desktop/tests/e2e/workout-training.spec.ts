import { test, expect } from "@playwright/test";

// 14 slices D+E: build a workout in the sequence editor, see it as a graph, save it to the
// engine and start it. Runs in the training project against the simulator training rig.
const API = "http://127.0.0.1:17701/api/v1";

test("build, save and start a workout from the editor", async ({ page, request }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  for (const [path, data] of [
    ["athletes", { id: "lee", display_name: "Lee", height_m: 1.7 }],
    ["athletes/lee/consent", { motion_data: true }],
    ["athletes/active", { athlete_id: "lee" }],
  ] as const) {
    const r = await request.fetch(`${API}/${path}`, { method: path === "athletes/active" ? "PUT" : "POST", data });
    expect(r.ok()).toBe(true);
  }
  await page.goto("/#/train/workouts");
  await expect(page.getByText("Engine connected", { exact: false })).toBeVisible();
  const steps = page.getByRole("region", { name: "Workout steps" });
  await page.getByRole("button", { name: "New workout" }).click();
  await expect(page.getByRole("status").filter({ hasText: "workout name" })).toBeVisible();
  await page.getByLabel("Workout name").fill("Leg day");
  await page.getByRole("button", { name: "Add exercise" }).click();
  await page.getByRole("combobox", { name: "Exercise" }).selectOption("general.squat");
  await page.getByRole("combobox", { name: "Target" }).selectOption("duration");
  await page.getByLabel("Seconds").fill("40");
  await page.getByRole("button", { name: "Add rest" }).click();
  await page.getByLabel("Rest (seconds)").fill("20");
  await expect(steps).toContainText("Squat · 40 s");
  await expect(steps).toContainText("Rest · 20 s");
  await expect(page.getByRole("status").filter({ hasText: "2 stations · Ready to save" })).toBeVisible();

  await page.getByRole("button", { name: "Graph", exact: true }).click();
  await expect(page.getByRole("region", { name: "Workout graph" })).toContainText("Rest 20 s");
  await page.getByRole("button", { name: "Sequence", exact: true }).click();

  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved as user.workout.leg_day, version 1")).toBeVisible();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Saved as user.workout.leg_day, version 2")).toBeVisible();

  await page.getByRole("button", { name: "Train now" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Leg day" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: "Squat" })).toBeVisible();
  await page.getByRole("button", { name: "End class" }).click();
  await expect(page.getByRole("link", { name: "Open the session summary" })).toBeVisible();
  expect(errors).toEqual([]);
});
