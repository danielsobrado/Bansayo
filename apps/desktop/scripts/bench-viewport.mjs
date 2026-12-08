// Measures the Studio 3D viewport per render-quality profile and overlay scenario.
// Usage: node scripts/bench-viewport.mjs <base-url> [seconds] [runs]
// Run from apps/desktop. Needs a running engine (simulated source is fine). Chrome runs with
// vsync and the frame-rate limit off, so fps is not capped at the display rate. Reads the Studio
// "Frame" readout: mean and 95th-percentile CPU time per draw over the last 120 frames, the frame
// rate, and the median GPU time where the browser exposes EXT_disjoint_timer_query_webgl2 ("n/a"
// otherwise). Each cell is repeated `runs` times so run-to-run noise is visible. Numbers depend
// on the machine, GPU and browser, which the output names.
import { chromium } from "@playwright/test";

const [base = "http://127.0.0.1:5173", seconds = "6", runs = "2"] = process.argv.slice(2);
const browser = await chromium.launch({
  ...(process.env.BANSAYO_BROWSER_EXECUTABLE ? { executablePath: process.env.BANSAYO_BROWSER_EXECUTABLE } : { channel: "chrome" }),
  args: ["--enable-gpu", "--ignore-gpu-blocklist", "--disable-gpu-vsync", "--disable-frame-rate-limit",
    "--enable-webgl-draft-extensions"],
});
const SCENARIOS = {
  anatomical: { mode: "anatomical", overlays: {}, cameras: false },
  fusion: { mode: "fusion", overlays: {}, cameras: false },
  "reprojection+cameras": { mode: "reprojection", overlays: {}, cameras: true },
  trajectories: { mode: "anatomical", overlays: { trajectories: true }, cameras: false },
};
const rows = [];
for (const quality of ["performance", "balanced", "high"]) {
  for (const [name, scenario] of Object.entries(SCENARIOS)) {
    for (let run = 1; run <= Number(runs); run++) {
      // Device scale 2 so the profiles' pixel-ratio caps (1, 1.5, 2) actually differ.
      const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await page.addInitScript(([q, overlays]) => {
        localStorage.setItem("bansayo.ui.preferences.v1", JSON.stringify({ quality: q }));
        localStorage.setItem("bansayo.analysisOverlays.v1", JSON.stringify(overlays));
      }, [quality, scenario.overlays]);
      await page.goto(`${base}/#/studio`);
      await page.getByLabel("Visualization mode").selectOption(scenario.mode);
      if (scenario.cameras) await page.getByRole("button", { name: "Camera frustums" }).click();
      await page.waitForTimeout(Number(seconds) * 1000);
      rows.push(await page.evaluate(([scenarioName, n]) => {
        const canvas = document.querySelector(".viewport-host canvas") ?? document.querySelector("canvas");
        const gl = canvas?.getContext("webgl2");
        const info = gl?.getExtension("WEBGL_debug_renderer_info");
        const readout = [...document.querySelectorAll(".viewport-readouts span")].find((s) => s.textContent?.startsWith("Frame"));
        const title = readout?.getAttribute("title") ?? "";
        return {
          quality: document.documentElement.dataset.quality,
          scenario: scenarioName,
          run: n,
          canvas: canvas ? `${canvas.width}x${canvas.height}` : null,
          readout: readout?.textContent ?? null,
          p95: /95th percentile ([\d.]+) ms/.exec(title)?.[1] ?? null,
          gpuMs: /Median GPU time ([\d.]+) ms/.exec(title)?.[1] ?? "n/a",
          gpu: info && gl ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : null,
        };
      }, [name, run]));
      await context.close();
    }
  }
}
await browser.close();
console.table(rows);
