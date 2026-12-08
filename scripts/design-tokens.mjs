#!/usr/bin/env node
// Generates platform token files from design/tokens.yaml (the canonical source).
//   node scripts/design-tokens.mjs           write the generated files
//   node scripts/design-tokens.mjs --check   exit 1 if any generated file is stale
// No dependencies: the token file uses a small YAML subset parsed below.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const HEADER = "GENERATED from design/tokens.yaml by scripts/design-tokens.mjs. Do not edit.";

/** YAML subset: 2-space nested maps, scalars, quoted strings, `- [inline, lists]`, # comments. */
export function parseYaml(text) {
  const root = {};
  const stack = [{ indent: -1, value: root }];
  const scalar = (raw) => {
    const s = raw.trim();
    if (s.startsWith('"')) return JSON.parse(s);
    if (s.startsWith("[")) return splitList(s.slice(1, -1)).map(scalar);
    if (s === "true" || s === "false") return s === "true";
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
  };
  const lines = text.split(/\r?\n/);
  lines.forEach((line, n) => {
    const body = stripComment(line);
    if (!body.trim()) return;
    const indent = body.length - body.trimStart().length;
    while (stack.at(-1).indent >= indent) stack.pop();
    const parent = stack.at(-1);
    const t = body.trim();
    if (t.startsWith("- ")) {
      if (!Array.isArray(parent.value)) throw new Error(`line ${n + 1}: list item outside a list`);
      parent.value.push(scalar(t.slice(2)));
      return;
    }
    const m = /^([\w-]+):(?:\s+(.*))?$/.exec(t);
    if (!m) throw new Error(`line ${n + 1}: cannot parse "${t}"`);
    const [, key, rest] = m;
    const target = parent.value;
    if (rest !== undefined && rest !== "") {
      target[key] = scalar(rest);
    } else {
      // A key with no value opens a map, or a list when the next content line is "- ".
      const next = lines.slice(n + 1).find((l) => stripComment(l).trim());
      const child = next?.trim().startsWith("- ") ? [] : {};
      target[key] = child;
      stack.push({ indent, value: child });
    }
  });
  return root;
}
function stripComment(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"' && line[i - 1] !== "\\") quoted = !quoted;
    if (!quoted && line[i] === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i);
  }
  return line;
}
function splitList(s) {
  const out = [];
  let cur = "";
  let quoted = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    if (ch === "," && !quoted) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

export function loadTokens() {
  return parseYaml(readFileSync(join(ROOT, "design/tokens.yaml"), "utf8"));
}

const HEX = /^#[0-9A-Fa-f]{6}$/;
/** Theme colours with graphite as the base and every alias resolved to hex. */
export function resolveTheme(tokens, theme = "graphite") {
  const raw = { ...tokens.color.graphite, ...(theme === "graphite" ? {} : tokens.color[theme]) };
  if (!tokens.color[theme]) throw new Error(`unknown theme ${theme}`);
  const out = {};
  const get = (name, seen = []) => {
    if (seen.includes(name)) throw new Error(`alias cycle: ${[...seen, name].join(" -> ")}`);
    const v = raw[name] ?? tokens.viz[name];
    if (v === undefined) throw new Error(`${theme}: unknown token "${name}"`);
    if (typeof v === "string" && v.startsWith("=")) return get(v.slice(1), [...seen, name]);
    if (!HEX.test(v)) throw new Error(`${theme}.${name}: "${v}" is not #RRGGBB`);
    return v.toUpperCase();
  };
  for (const name of Object.keys(raw)) out[name] = get(name);
  return out;
}
export function resolveViz(tokens) {
  const out = {};
  const get = (name) => {
    const v = tokens.viz[name];
    if (v === undefined) throw new Error(`viz: unknown token "${name}"`);
    if (v.startsWith("=")) return get(v.slice(1));
    if (!HEX.test(v)) throw new Error(`viz.${name}: "${v}" is not #RRGGBB`);
    return v.toUpperCase();
  };
  for (const name of Object.keys(tokens.viz)) out[name] = get(name);
  return out;
}

const camel = (k) => k.replace(/-(\w)/g, (_, c) => c.toUpperCase());
const upper = (k) => k.replace(/-/g, "_").toUpperCase();

function css(tokens) {
  // Aliases stay var() references in CSS, so a theme that overrides the target follows it.
  const value = (v) => (typeof v === "string" && v.startsWith("=") ? `var(--${v.slice(1)})` : v);
  const block = (selector, entries, extra = []) =>
    `${selector} {\n${[...extra, ...entries.map(([k, v]) => `  --${k}: ${value(v)};`)].join("\n")}\n}\n`;
  const viz = Object.entries(tokens.viz).map(([k, v]) => [`viz-${k}`, typeof v === "string" && v.startsWith("=") ? `=viz-${v.slice(1)}` : v]);
  let out = `/* ${HEADER} */\n`;
  out += block(":root", [...Object.entries(tokens.color.graphite), ...viz, ...Object.entries(tokens.size)], ["  color-scheme: dark;"]);
  for (const [theme, colors] of Object.entries(tokens.color)) {
    if (theme === "graphite") continue;
    out += block(`:root[data-theme="${theme}"]`, Object.entries(colors), [`  color-scheme: ${theme === "silver" ? "light" : "dark"};`]);
  }
  for (const [name, sizes] of Object.entries(tokens.density)) out += block(`:root[data-density="${name}"]`, Object.entries(sizes));
  return out;
}

function ts(tokens) {
  const obj = (o) => `{\n${Object.entries(o).map(([k, v]) => `  ${camel(k)}: ${JSON.stringify(v)},`).join("\n")}\n}`;
  const quality = Object.fromEntries(Object.entries(tokens.quality).map(([k, v]) => [k, Object.fromEntries(Object.entries(v).map(([a, b]) => [camel(a), b]))]));
  return `// ${HEADER}
/** Default (graphite) theme colours, resolved. UI code should prefer CSS variables. */
export const COLORS = ${obj(resolveTheme(tokens))} as const;
/** Data-visualization colours, theme-independent. */
export const VIZ = ${obj(resolveViz(tokens))} as const;
/** 3D rendering parameters. */
export const RENDER = ${obj(tokens.render)} as const;
export const QUALITY = ${JSON.stringify(quality, null, 2)} as const;
export type QualityProfile = keyof typeof QUALITY;
`;
}

function androidXml(tokens) {
  const argb = (hex) => `#FF${hex.slice(1)}`;
  const rows = [
    ...Object.entries(resolveTheme(tokens)).map(([k, v]) => `    <color name="bansayo_${k.replace(/-/g, "_")}">${argb(v)}</color>`),
    ...Object.entries(resolveViz(tokens)).map(([k, v]) => `    <color name="bansayo_viz_${k.replace(/-/g, "_")}">${argb(v)}</color>`),
  ];
  return `<?xml version="1.0" encoding="utf-8"?>\n<!-- ${HEADER} -->\n<resources>\n${rows.join("\n")}\n</resources>\n`;
}

function kotlin(tokens) {
  const vals = (o) => Object.entries(o).map(([k, v]) => `        val ${upper(k)} = 0xFF${v.slice(1)}.toInt()`).join("\n");
  return `// ${HEADER}
package app.bansayo.android

/** Bansayo graphite palette as ARGB ints, for programmatic views and canvas drawing. */
object DesignTokens {
    object Colors {
${vals(resolveTheme(tokens))}
    }
    object Viz {
${vals(resolveViz(tokens))}
    }
}
`;
}

function gdscript(tokens) {
  const c = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(4));
    return `Color(${r}, ${g}, ${b})`;
  };
  const rows = [
    ...Object.entries(resolveTheme(tokens)).map(([k, v]) => `const ${upper(k)} := ${c(v)}  # ${v}`),
    ...Object.entries(resolveViz(tokens)).map(([k, v]) => `const VIZ_${upper(k)} := ${c(v)}  # ${v}`),
  ];
  return `# ${HEADER}\n## Bansayo graphite palette for VR panels and overlays.\nclass_name DesignTokens\nextends RefCounted\n\n${rows.join("\n")}\n`;
}

export function generate(tokens = loadTokens()) {
  return {
    "apps/desktop/src/styles/tokens.css": css(tokens),
    "apps/desktop/src/styles/tokens.ts": ts(tokens),
    "apps/android/app/src/main/res/values/bansayo_colors.xml": androidXml(tokens),
    "apps/android/app/src/main/java/app/bansayo/android/DesignTokens.kt": kotlin(tokens),
    "apps/vr/scripts/design_tokens.gd": gdscript(tokens),
  };
}

/** Generated files whose content on disk differs (line endings ignored). */
export function staleFiles(files = generate()) {
  return Object.entries(files).filter(([path, content]) => {
    try {
      return readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n") !== content;
    } catch {
      return true;
    }
  }).map(([path]) => path);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const files = generate();
  if (process.argv.includes("--check")) {
    const stale = staleFiles(files);
    if (stale.length) {
      console.error(`Stale design tokens (run node scripts/design-tokens.mjs):\n  ${stale.join("\n  ")}`);
      process.exit(1);
    }
    console.log("Design tokens up to date.");
  } else {
    for (const [path, content] of Object.entries(files)) writeFileSync(join(ROOT, path), content);
    console.log(`Wrote ${Object.keys(files).length} files.`);
  }
}
