// readCatalog, run against a stub uv on PATH. Run with
// `node catalog/read.test.mjs`.
import { strict as assert } from "node:assert";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCatalog } from "./read.mjs";

const work = mkdtempSync(join(tmpdir(), "catena-catalog-test-"));
const bin = join(work, "bin");
mkdirSync(bin);
const calls = join(work, "calls");

// The stub records its arguments and answers per STUB_MODE: doc, fail, junk.
const stub = join(bin, "uv");
writeFileSync(stub, `#!/bin/sh
echo "$@" >> "${calls}"
case "$STUB_MODE" in
  doc) cat "${join(work, "doc.json")}" ;;
  fail) echo "lock file is out of date" >&2; exit 2 ;;
  junk) echo "not json {" ;;
  sleep) exec sleep 30 ;;
esac
`);
chmodSync(stub, 0o755);

const prose = (name) => ({ display_name: name, summary: `${name} summary`, what_it_is: "long text" });
const doc = {
  version: 1,
  templates: [
    { id: "zeta", categories: ["Files"], upstream_url: "https://zeta.example/", app_name: "catena-zeta", en: prose("Zeta"), fr: prose("Zeta fr"), logo: { file: "/abs/zeta.png", notice: "CC BY 4.0" } },
    { id: "draft", status: "imported", categories: ["Files"], en: prose("Draft"), fr: prose("Draft fr") },
    { id: "alpha", categories: ["Finance", "Files"], en: prose("Alpha"), fr: prose("Alpha fr") },
    { id: "rel", categories: [], en: prose("Rel"), fr: prose("Rel fr"), logo: { file: "blueprints/rel/logo.png", notice: "n" } },
  ],
};
writeFileSync(join(work, "doc.json"), JSON.stringify(doc));

// A templates root that holds build/catalog.py.
let n = 0;
const root = () => {
  const dir = join(work, `templates-${n++}`);
  mkdirSync(join(dir, "build"), { recursive: true });
  writeFileSync(join(dir, "build", "catalog.py"), "");
  return dir;
};

const warnings = [];
console.warn = (...args) => warnings.push(args.join(" "));
const oldPath = process.env.PATH;
process.env.PATH = `${bin}:${oldPath}`;

try {
  process.env.STUB_MODE = "doc";
  const r = root();
  const got = await readCatalog({ templatesRoot: r });
  assert.deepEqual(got.map((t) => t.id), ["zeta", "alpha", "rel"], "imported dropped, order kept");
  assert.deepEqual(got[0], {
    id: "zeta",
    categories: ["Files"],
    upstream_url: "https://zeta.example/",
    en: { display_name: "Zeta", summary: "Zeta summary" },
    fr: { display_name: "Zeta fr", summary: "Zeta fr summary" },
    logo: { file: "/abs/zeta.png", notice: "CC BY 4.0" },
  });
  assert.equal(got[1].logo, null, "no logo in the document: null");
  assert.equal(got[2].logo.file, join(r, "blueprints/rel/logo.png"), "relative logo file made absolute");
  assert.equal(warnings.length, 0);
  assert.equal(
    readFileSync(calls, "utf8").trim(),
    `run --project ${r} --locked python ${join(r, "build", "catalog.py")}`,
  );

  // A second read of the same root is the same promise: uv runs once.
  assert.equal(await readCatalog({ templatesRoot: r }), got);
  assert.equal(readFileSync(calls, "utf8").trim().split("\n").length, 1);

  process.env.STUB_MODE = "fail";
  assert.equal(await readCatalog({ templatesRoot: root() }), null);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /lock file is out of date/);

  process.env.STUB_MODE = "junk";
  assert.equal(await readCatalog({ templatesRoot: root() }), null);
  assert.equal(warnings.length, 2);
  assert.match(warnings[1], /JSON/);

  // A run past the timeout is killed, with the timeout named.
  process.env.STUB_MODE = "sleep";
  assert.equal(await readCatalog({ templatesRoot: root(), timeoutMs: 300 }), null);
  assert.equal(warnings.length, 3);
  assert.match(warnings[2], /timed out after 0\.3 s/);

  // The sibling is absent.
  assert.equal(await readCatalog({ templatesRoot: join(work, "nowhere") }), null);
  assert.equal(warnings.length, 4);
  assert.match(warnings[3], /catalog\.py does not exist/);

  // uv is absent.
  process.env.PATH = join(work, "empty");
  process.env.STUB_MODE = "doc";
  assert.equal(await readCatalog({ templatesRoot: root() }), null);
  assert.equal(warnings.length, 5);
  assert.match(warnings[4], /uv/);

  console.log("catalog read tests passed");
} finally {
  process.env.PATH = oldPath;
  rmSync(work, { recursive: true, force: true });
}
