// check-screenshots.mjs, run over scratch screenshots folders. Run with
// `node scripts/check-screenshots.test.mjs`.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { webpWidth } from "./check-screenshots.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "check-screenshots.mjs");
const work = mkdtempSync(join(tmpdir(), "catena-check-screenshots-test-"));

// A WebP header of the given kind and width: enough bytes for the width read.
function webp(kind, width) {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0, "latin1");
  b.writeUInt32LE(32, 4);
  b.write("WEBP", 8, "latin1");
  if (kind === "VP8X") {
    b.write("VP8X", 12, "latin1");
    b.writeUIntLE(width - 1, 24, 3);
  } else if (kind === "VP8L") {
    b.write("VP8L", 12, "latin1");
    b[20] = 0x2f;
    b.writeUInt32LE(width - 1, 21);
  } else {
    b.write("VP8 ", 12, "latin1");
    b.writeUInt16LE(width, 26);
  }
  return b;
}

const config = (pages) => ({
  viewport: { width: 1920, height: 1080, deviceScaleFactor: 1 },
  variants: { lang: ["en", "fr"], theme: ["light", "dark"] },
  pages,
});
const page = (name) => ({ name, path: `/${name}`, edition: "community", fullPage: false, hide: [] });

let n = 0;
// Builds a folder: pages.json, and each image as "<lang>/<theme>/<file>" -> bytes.
function folder(pages, images) {
  const dir = join(work, `case-${n++}`);
  mkdirSync(dir);
  writeFileSync(join(dir, "pages.json"), JSON.stringify(config(pages)));
  for (const [rel, bytes] of Object.entries(images)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), bytes);
  }
  return dir;
}
const four = (name, bytes = webp("VP8", 1920)) =>
  Object.fromEntries(["en", "fr"].flatMap((l) => ["light", "dark"].map((t) => [`${l}/${t}/${name}.webp`, bytes])));
const run = (dir) => {
  const r = spawnSync(process.execPath, [SCRIPT, dir], { encoding: "utf-8" });
  return { status: r.status, out: r.stdout + r.stderr };
};

try {
  assert.equal(webpWidth(webp("VP8", 1920)), 1920);
  assert.equal(webpWidth(webp("VP8L", 1920)), 1920);
  assert.equal(webpWidth(webp("VP8X", 1920)), 1920);

  // The shipped folder passes with its empty list.
  let r = spawnSync(process.execPath, [SCRIPT], { encoding: "utf-8" });
  assert.equal(r.status, 0, r.stdout + r.stderr);

  r = run(folder([], {}));
  assert.equal(r.status, 0, r.out);

  r = run(folder([page("apps")], four("apps")));
  assert.equal(r.status, 0, r.out);

  for (const kind of ["VP8L", "VP8X"]) {
    r = run(folder([page("apps")], four("apps", webp(kind, 1920))));
    assert.equal(r.status, 0, `${kind}: ${r.out}`);
  }

  const missing = four("apps");
  delete missing["fr/dark/apps.webp"];
  r = run(folder([page("apps")], missing));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("fr/dark/apps.webp: missing"), r.out);

  r = run(folder([page("apps")], { ...four("apps"), "en/light/old.webp": webp("VP8", 1920) }));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("en/light/old.webp: not listed in pages.json"), r.out);

  r = run(folder([], { "en/light/old.webp": webp("VP8", 1920) }));
  assert.equal(r.status, 1, r.out);

  // A file directly under a language folder, and a top-level file, are stray.
  r = run(folder([page("apps")], { ...four("apps"), "en/apps.webp": webp("VP8", 1920) }));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("en/apps.webp: not listed in pages.json"), r.out);

  r = run(folder([page("apps")], { ...four("apps"), "notes.txt": "x" }));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("notes.txt: not listed in pages.json"), r.out);

  r = run(folder([page("apps")], { ...four("apps"), "README.md": "x", "index.mjs": "x" }));
  assert.equal(r.status, 0, r.out);

  r = run(folder([page("apps")], { ...four("apps"), "en/dark/apps.webp": webp("VP8", 1280) }));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("en/dark/apps.webp: 1280 px wide, must be 1920"), r.out);

  r = run(folder([page("apps")], { ...four("apps"), "en/dark/apps.webp": Buffer.from("not an image") }));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("en/dark/apps.webp: not a WebP file"), r.out);

  r = run(folder([{ ...page("apps"), edition: "pro" }], four("apps")));
  assert.equal(r.status, 1, r.out);
  assert.ok(r.out.includes("edition must be community or business"), r.out);

  // screenshot(): index.mjs with its Vite glob swapped for a fixed map.
  const source = readFileSync(join(HERE, "..", "screenshots", "index.mjs"), "utf8");
  const stubbed = source.replace(/import\.meta\.glob\([^)]*\)/, '{ "./en/light/apps.webp": "apps-url" }');
  assert.notEqual(stubbed, source, "index.mjs must read its images with import.meta.glob");
  const stub = join(work, "index-stub.mjs");
  writeFileSync(stub, stubbed);
  const { screenshot } = await import(pathToFileURL(stub).href);
  assert.equal(screenshot("apps", "en", "light"), "apps-url");
  assert.throws(() => screenshot("apps", "fr", "dark"), /fr\/dark\/apps\.webp/);

  console.log("check-screenshots tests passed");
} finally {
  rmSync(work, { recursive: true, force: true });
}
