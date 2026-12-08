import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { contrastRatio } from "../lib/color";

// The generator is plain ESM shared with Android and VR builds.
const generator = (await import("../../../../scripts/design-tokens.mjs" as string)) as {
  loadTokens(): { color: Record<string, object>; contrast: [string, string, number][] };
  resolveTheme(tokens: unknown, theme: string): Record<string, string>;
  resolveViz(tokens: unknown): Record<string, string>;
  staleFiles(): string[];
};
const tokens = generator.loadTokens();
const SRC = fileURLToPath(new URL("..", import.meta.url));

describe("design tokens (design/tokens.yaml)", () => {
  it("generated desktop, Android and VR files are up to date", () => {
    expect(generator.staleFiles(), "run: node scripts/design-tokens.mjs").toEqual([]);
  });

  it("every theme meets its required contrast pairs", () => {
    const failures: string[] = [];
    for (const theme of Object.keys(tokens.color)) {
      const c = generator.resolveTheme(tokens, theme);
      for (const [fg, bg, min] of tokens.contrast) {
        const ratio = contrastRatio(c[fg]!, c[bg]!);
        if (ratio < min) failures.push(`${theme}: ${fg} on ${bg} = ${ratio.toFixed(2)} < ${min}`);
      }
    }
    expect(failures).toEqual([]);
  });

  it("keeps purple out of the palette", () => {
    const hue = (hex: string) => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (d < 0.12) return null; // neutral
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return (h * 60 + 360) % 360;
    };
    const all = [
      ...Object.keys(tokens.color).flatMap((t) => Object.entries(generator.resolveTheme(tokens, t))),
      ...Object.entries(generator.resolveViz(tokens)),
    ];
    const purple = all.filter(([, hex]) => { const h = hue(hex); return h !== null && h > 255 && h < 330; });
    expect(purple).toEqual([]);
  });

  it("components use tokens, not hardcoded colours", () => {
    // Allowed: the generated files, colour maths, pure white/black light values, and lines
    // explicitly marked "design-tokens: allow" with a reason.
    const skip = new Set(["styles/tokens.css", "styles/tokens.ts", "lib/color.ts", "viewport/palette.ts"]);
    const pattern = /#[0-9a-fA-F]{3}\b|#[0-9a-fA-F]{6}\b|\b0x(?!ffffff\b|000000\b)[0-9a-fA-F]{6}\b|\brgba?\(|\boklch\(|\bhsla?\(/;
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) { walk(path); continue; }
        const rel = relative(SRC, path).replace(/\\/g, "/");
        if (!/\.(tsx?|css)$/.test(name) || name.includes(".test.") || skip.has(rel)) continue;
        readFileSync(path, "utf8").split("\n").forEach((line, i) => {
          if (pattern.test(line) && !line.includes("design-tokens: allow")) offenders.push(`${rel}:${i + 1}`);
        });
      }
    };
    walk(SRC);
    expect(offenders).toEqual([]);
  });
});
