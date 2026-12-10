// Smoke test: ensure the CSS token contract holds. Run with
// `node brand/test.js` from this repo root (also wired as the
// `npm test` entry). Will be replaced by a Vitest suite once the
// test surface grows past this file.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

// CSS variable contract: every file must declare :root{} and the
// canonical accent variable must live in colors.css as a hex color.
const colorsCss = readFileSync(join(here, "tokens/colors.css"), "utf8");
assert.match(colorsCss, /:root\s*\{/);
assert.match(colorsCss, /--catena-accent:\s*#[0-9a-f]{6}\s*;/i,
  "accent must be a hex color");

const typographyCss = readFileSync(join(here, "tokens/typography.css"), "utf8");
assert.match(typographyCss, /--catena-font-sans:/);

const spacingCss = readFileSync(join(here, "tokens/spacing.css"), "utf8");
assert.match(spacingCss, /--catena-space-4:/);

// all.css must pull in exactly the three token files.
const allCss = readFileSync(join(here, "tokens/all.css"), "utf8");
for (const f of ["colors.css", "typography.css", "spacing.css"]) {
  assert.match(allCss, new RegExp(f.replace(".", "\\.")),
    `all.css must import ${f}`);
}

// Contrast: parse both themes out of colors.css and hold each pair to its floor.
function themes(css) {
  const decls = (body) => {
    const out = {};
    for (const m of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
    return out;
  };
  const light = decls(css.match(/:root\s*\{([^}]*)\}/)[1]);
  const dark = decls(css.match(/\.dark,\s*\[data-theme="dark"\]\s*\{([^}]*)\}/)[1]);
  const media = decls(css.match(/:root:not\(\.light\)[^{]*\{([^}]*)\}/)[1]);
  return { light, dark: { ...light, ...dark }, media: { ...light, ...media } };
}

function resolve(vars, name) {
  let v = vars[name];
  for (let i = 0; i < 10 && v && v.startsWith("var("); i++) {
    v = vars[v.slice(4, -1).trim()];
  }
  assert.match(v ?? "", /^#[0-9a-f]{6}$/i, `${name} must resolve to a hex color`);
  return v;
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ["--catena-surface-bg", "--catena-surface-card", "--catena-surface-subtle"];
const TEXT = ["--catena-surface-fg", "--catena-surface-fg-muted", "--catena-link"];
const STATUS = ["info", "success", "warning", "danger"];

// Every pair under its floor, as "<theme>: <fg> on <bg> <ratio> < <floor>".
function contrastFailures(css) {
  const failures = [];
  const t = themes(css);
  for (const [theme, vars] of Object.entries(t)) {
    const check = (fg, bg, floor) => {
      const r = ratio(resolve(vars, fg), resolve(vars, bg));
      if (r < floor) failures.push(`${theme}: ${fg} on ${bg} ${r.toFixed(2)} < ${floor}`);
    };
    for (const bg of SURFACES) {
      for (const fg of TEXT) check(fg, bg, 4.5);
      for (const fg of ["--catena-control", "--catena-focus"]) check(fg, bg, 3);
    }
    for (const s of STATUS) check(`--catena-${s}-ink`, `--catena-${s}-bg`, 4.5);
    check("--catena-accent-ink", "--catena-accent-soft", 4.5);
    const white = { "--white": "#ffffff", ...vars };
    const r = ratio(resolve(white, "--white"), resolve(vars, "--catena-accent"));
    if (r < 4.5) failures.push(`${theme}: white on --catena-accent ${r.toFixed(2)} < 4.5`);
  }
  return failures;
}

assert.deepEqual(contrastFailures(colorsCss), [], "palette contrast floors");

// The OS-preference block carries the same dark values as the explicit one.
const t = themes(colorsCss);
assert.deepEqual(t.media, t.dark, "prefers-color-scheme block must match .dark");

// The check fails when a pair drops under its floor.
const lowered = (name, value) => colorsCss.replace(
  new RegExp(`(\\.dark,\\s*\\[data-theme="dark"\\]\\s*\\{[^}]*${name}:\\s*)#[0-9a-f]{6}`, "i"), `$1${value}`);
assert.notDeepEqual(contrastFailures(colorsCss.replace("--catena-control: #7a8494", "--catena-control: #c0c6d0")), []);
assert.notDeepEqual(contrastFailures(colorsCss.replace("--catena-danger-ink:  #8e1f1a", "--catena-danger-ink:  #d9605a")), []);
assert.notDeepEqual(contrastFailures(lowered("--catena-focus", "#2a4f7a")), []);
assert.notDeepEqual(contrastFailures(colorsCss.replace("--catena-accent: #1e5fb6", "--catena-accent: #6fa0e0")), []);

console.log("@catena/brand: ok");
