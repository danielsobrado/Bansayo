// Measures the Studio 3D viewport per render-quality profile.
// Usage: node scripts/bench-viewport.mjs <base-url> [seconds]
// Needs a running engine (simulated source is fine). Reads the Studio "Frame" readout: mean and
// 95th-percentile CPU time per draw over the last 120 frames, and the frame rate. GPU time is not
// included; numbers depend on the machine, the GPU and the browser, which the output names.
import { chromium } from "@playwright/test";

const [base = "http://127.0.0.1:5173", seconds = "6"] = process.argv.slice(2);
const browser = await chromium.launch({
  ...(process.env.BANSAYO_BROWSER_EXECUTABLE ? { executablePath: process.env.BANSAYO_BROWSER_EXECUTABLE } : { channel: "chrome" }),
  args: ["--enable-gpu", "--ignore-gpu-blocklist"],
});
const rows = [];
for (const quality of ["performance", "balanced", "high"]) {
  // Device scale 2 so the profiles' pixel-ratio caps (1, 1.5, 2) actually differ.
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
  const page = await context.newPage();
  await page.addInitScript((q) => localStorage.setItem("bansayo.ui.preferences.v1", JSON.stringify({ quality: q })), quality);
  await page.goto(`${base}/#/studio`);
  await page.waitForTimeout(Number(seconds) * 1000);
  rows.push(await page.evaluate(() => {
    const canvas = document.querySelector(".viewport-host canvas") ?? document.querySelector("canvas");
    const gl = canvas?.getContext("webgl2");
    const info = gl?.getExtension("WEBGL_debug_renderer_info");
    const readout = [...document.querySelectorAll(".viewport-readouts span")].find((s) => s.textContent?.startsWith("Frame"));
    return {
      quality: document.documentElement.dataset.quality,
      canvas: canvas ? `${canvas.width}x${canvas.height}` : null,
      antialias: gl?.getContextAttributes()?.antialias ?? null,
      readout: readout?.textContent ?? null,
      p95: /95th percentile ([\d.]+) ms/.exec(readout?.getAttribute("title") ?? "")?.[1] ?? null,
      gpu: info && gl ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null,
    };
  }));
  await context.close();
}
await browser.close();
console.table(rows);
