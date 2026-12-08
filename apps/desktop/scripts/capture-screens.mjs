// Captures the main workspaces for design review.
// Usage: node scripts/capture-screens.mjs <base-url> <out-dir>
// Needs a running engine for the live states; the "offline" shots block it in the browser.
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";

const [base = "http://127.0.0.1:5173", out = "screens"] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const pages = [
  "train", "train/workouts", "technique", "progress", "overview", "studio",
  "devices", "cameras", "sessions", "recognition",
];
const browser = await chromium.launch(
  process.env.BANSAYO_BROWSER_EXECUTABLE ? { executablePath: process.env.BANSAYO_BROWSER_EXECUTABLE } : { channel: "chrome" },
);
async function shoot(offline) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  if (offline) {
    await context.route(/127\.0\.0\.1:7700/, (route) => route.abort());
    await context.routeWebSocket(/127\.0\.0\.1:7700/, (ws) => ws.close());
  }
  const page = await context.newPage();
  // Same starting preferences for every run: default theme and density.
  await page.addInitScript(() => { if (!sessionStorage.getItem("capture")) { localStorage.clear(); sessionStorage.setItem("capture", "1"); } });
  for (const route of offline ? ["train", "studio", "devices"] : pages) {
    await page.goto(`${base}/#/${route}`);
    await page.waitForTimeout(2500);
    const name = `${route.replace("/", "-")}${offline ? "-offline" : ""}.jpg`;
    await page.screenshot({ path: `${out}/${name}`, type: "jpeg", quality: 82 });
    console.log(name);
  }
  await context.close();
}
await shoot(false);
await shoot(true);
await browser.close();
