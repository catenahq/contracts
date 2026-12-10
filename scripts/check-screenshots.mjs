#!/usr/bin/env node
// check-screenshots.mjs [<screenshots dir>]
//
// Holds screenshots/ to its pages.json: every listed page has an image for
// each language and theme, no image is unlisted, and each image is as wide as
// the viewport (1920 px). An empty pages list passes.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const WIDTH = 1920;
const EDITIONS = ["community", "business"];
const TOP_FILES = ["pages.json", "index.mjs", "README.md"];

// The pixel width of a WebP file, read from its RIFF header.
export function webpWidth(buf) {
  if (buf.length < 30 || buf.toString("latin1", 0, 4) !== "RIFF" || buf.toString("latin1", 8, 12) !== "WEBP") {
    throw new Error("not a WebP file");
  }
  const kind = buf.toString("latin1", 12, 16);
  if (kind === "VP8 ") return buf.readUInt16LE(26) & 0x3fff;
  if (kind === "VP8L") return ((buf.readUInt32LE(21) & 0x3fff) + 1);
  if (kind === "VP8X") return buf.readUIntLE(24, 3) + 1;
  throw new Error(`unknown WebP chunk ${JSON.stringify(kind)}`);
}

// Every problem of the folder, as a list of lines.
export function checkScreenshots(dir) {
  const problems = [];
  let config;
  try {
    config = JSON.parse(readFileSync(join(dir, "pages.json"), "utf8"));
  } catch (err) {
    return [`pages.json: ${err.message}`];
  }
  const { viewport, variants, pages } = config;
  if (viewport?.width !== WIDTH) problems.push(`pages.json: viewport.width must be ${WIDTH}`);
  if (!Array.isArray(variants?.lang) || !Array.isArray(variants?.theme) || !variants.lang.length || !variants.theme.length) {
    problems.push("pages.json: variants.lang and variants.theme must be non-empty lists");
  }
  if (!Array.isArray(pages)) problems.push("pages.json: pages must be a list");
  if (problems.length) return problems;

  const wanted = new Set();
  for (const page of pages) {
    if (typeof page.name !== "string" || !/^[a-z0-9][a-z0-9-]*$/.test(page.name)) {
      problems.push(`pages.json: page name ${JSON.stringify(page.name)} must be lowercase letters, digits and hyphens`);
      continue;
    }
    if (!EDITIONS.includes(page.edition)) problems.push(`pages.json: ${page.name}: edition must be ${EDITIONS.join(" or ")}`);
    if (typeof page.path !== "string" || !page.path.startsWith("/")) problems.push(`pages.json: ${page.name}: path must start with /`);
    if (typeof page.fullPage !== "boolean") problems.push(`pages.json: ${page.name}: fullPage must be true or false`);
    if (!Array.isArray(page.hide)) problems.push(`pages.json: ${page.name}: hide must be a list`);
    for (const lang of variants.lang) {
      for (const theme of variants.theme) wanted.add(`${lang}/${theme}/${page.name}.webp`);
    }
  }

  const present = new Set();
  const stray = new Set();
  for (const lang of existsSync(dir) ? readdirSync(dir) : []) {
    if (!statSync(join(dir, lang)).isDirectory()) {
      if (!TOP_FILES.includes(lang)) stray.add(lang);
      continue;
    }
    for (const theme of readdirSync(join(dir, lang))) {
      if (!statSync(join(dir, lang, theme)).isDirectory()) {
        stray.add(`${lang}/${theme}`);
        continue;
      }
      for (const file of readdirSync(join(dir, lang, theme))) present.add(`${lang}/${theme}/${file}`);
    }
  }
  for (const rel of stray) problems.push(`${rel}: not listed in pages.json`);
  for (const rel of wanted) {
    if (!present.has(rel)) problems.push(`${rel}: missing`);
  }
  for (const rel of present) {
    if (!wanted.has(rel)) {
      problems.push(`${rel}: not listed in pages.json`);
      continue;
    }
    try {
      const width = webpWidth(readFileSync(join(dir, rel)));
      if (width !== WIDTH) problems.push(`${rel}: ${width} px wide, must be ${WIDTH}`);
    } catch (err) {
      problems.push(`${rel}: ${err.message}`);
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ? resolve(process.argv[2]) : join(HERE, "..", "screenshots");
  const problems = checkScreenshots(dir);
  for (const p of problems) console.error(`  FAIL ${p}`);
  if (problems.length) process.exit(1);
  console.log("check-screenshots: ok");
}
