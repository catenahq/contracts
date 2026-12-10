// logoName, getStaticPaths and GET, with readCatalog answered by a stub uv on
// PATH. Run with `node catalog/logos.test.mjs`.
import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GET, getStaticPaths, logoName } from "./logos.mjs";

const work = mkdtempSync(join(tmpdir(), "catena-logos-test-"));
const bin = join(work, "bin");
const site = join(work, "site");
const templates = join(work, "catena-templates");
mkdirSync(bin);
mkdirSync(site);
mkdirSync(join(templates, "build"), { recursive: true });
writeFileSync(join(templates, "build", "catalog.py"), "");

const stub = join(bin, "uv");
writeFileSync(stub, `#!/bin/sh
case "$STUB_MODE" in
  doc) cat "${join(work, "doc.json")}" ;;
  fail) echo "lock file is out of date" >&2; exit 2 ;;
esac
`);
chmodSync(stub, 0o755);

const prose = (name) => ({ display_name: name, summary: `${name} summary` });
const logo = (file) => ({ file, notice: null });
const png = join(work, "a.png");
const svg = join(work, "b.svg");
const jpg = join(work, "c.jpg");
writeFileSync(png, "png bytes");
writeFileSync(svg, "<svg/>");
writeFileSync(jpg, "jpg bytes");
const doc = {
  version: 1,
  templates: [
    { id: "alpha", categories: [], en: prose("Alpha"), fr: prose("Alpha"), logo: logo(png) },
    { id: "beta", categories: [], en: prose("Beta"), fr: prose("Beta"), logo: logo(svg) },
    { id: "gamma", categories: [], en: prose("Gamma"), fr: prose("Gamma"), logo: logo(jpg) },
    { id: "delta", categories: [], en: prose("Delta"), fr: prose("Delta") },
  ],
};
writeFileSync(join(work, "doc.json"), JSON.stringify(doc));

const warnings = [];
console.warn = (...args) => warnings.push(args.join(" "));
const oldPath = process.env.PATH;
const oldCwd = process.cwd();
process.env.PATH = `${bin}:${oldPath}`;
process.chdir(site);

try {
  assert.equal(logoName({ id: "alpha", logo: logo("/x/logo.svg") }), "alpha.svg");

  process.env.STUB_MODE = "doc";
  const paths = await getStaticPaths();
  assert.deepEqual(paths, [
    { params: { file: "alpha.png" }, props: { path: png } },
    { params: { file: "beta.svg" }, props: { path: svg } },
    { params: { file: "gamma.jpg" }, props: { path: jpg } },
  ], "apps without a logo are left out");
  assert.equal(warnings.length, 0);

  const served = async (path) => GET({ props: { path } });
  const a = await served(png);
  assert.equal(a.headers.get("Content-Type"), "image/png");
  assert.equal(await a.text(), "png bytes");
  assert.equal((await served(svg)).headers.get("Content-Type"), "image/svg+xml");
  assert.equal((await served(jpg)).headers.get("Content-Type"), "application/octet-stream");

  // Without a catalog there are no paths, after one warning.
  const lone = join(work, "lone", "site");
  mkdirSync(lone, { recursive: true });
  process.chdir(lone);
  assert.deepEqual(await getStaticPaths(), []);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /catalog\.py does not exist/);
} finally {
  process.chdir(oldCwd);
  process.env.PATH = oldPath;
  rmSync(work, { recursive: true, force: true });
}

console.log("catalog logos tests passed");
