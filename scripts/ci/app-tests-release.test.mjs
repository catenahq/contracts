// app-tests-release.mjs: the release app-tests runs on is never below the app's
// requires_catena, and a floor or a tag it cannot read fails. Run with
// `node scripts/ci/app-tests-release.test.mjs` after `npm ci --prefix scripts/ci`.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { checkRelease, tagOf } from "./app-tests-release.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "app-tests-release.mjs");
const DIGEST = "sha256:" + "a".repeat(64);
const REF = `ghcr.io/catenahq/catena-admin:v0.16.2@${DIGEST}`;
const compose = (floor) =>
  `x-catena:\n  title: Gatus\n${floor === undefined ? "" : `  requires_catena: ${floor}\n`}services:\n  gatus:\n    image: twinproduction/gatus:v5\n`;

assert.equal(tagOf(REF), "v0.16.2");
assert.equal(tagOf("ghcr.io/catenahq/catena-admin:v0.16.2"), "v0.16.2");
assert.equal(tagOf("localhost:5000/catena-admin"), "");
assert.equal(tagOf(`localhost:5000/catena-admin:v1.0.0@${DIGEST}`), "v1.0.0");

assert.deepEqual(checkRelease(compose("0.14.0"), REF), { release: "v0.16.2", floor: "0.14.0" });
assert.deepEqual(checkRelease(compose("0.16.2"), REF), { release: "v0.16.2", floor: "0.16.2" });
assert.deepEqual(checkRelease(compose(undefined), REF), { release: "v0.16.2", floor: "" });
assert.deepEqual(checkRelease("services: {}\n", REF), { release: "v0.16.2", floor: "" });
// Each part compares as a number: 0.9.0 is below 0.16.2.
assert.deepEqual(checkRelease(compose("0.9.0"), REF), { release: "v0.16.2", floor: "0.9.0" });

const refuses = (fn, msg) => assert.throws(fn, (e) => e.message.includes(msg), msg);
refuses(() => checkRelease(compose("0.16.3"), REF), "the app requires Catena 0.16.3 and the newest release is v0.16.2");
refuses(() => checkRelease(compose("1.0.0"), REF), "the app requires Catena 1.0.0 and the newest release is v0.16.2");
refuses(() => checkRelease(compose("0.17"), REF), "x-catena.requires_catena is 0.17, not X.Y.Z");
refuses(() => checkRelease(compose("v0.16.0"), REF), 'x-catena.requires_catena is "v0.16.0", not X.Y.Z');
refuses(() => checkRelease(compose("0.14.0"), "ghcr.io/catenahq/catena-admin:latest"), "names no vX.Y.Z release tag");
refuses(() => checkRelease(compose("0.14.0"), "ghcr.io/catenahq/catena-admin:v1.0.0-rc1"), "names no vX.Y.Z release tag");

// The command prints both and exits 1 with an ::error:: line on a refusal.
const work = mkdtempSync(join(tmpdir(), "catena-app-tests-release-test-"));
const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf-8" });
  return { status: r.status, out: r.stdout, err: r.stderr };
};
try {
  const file = join(work, "docker-compose.yml");
  writeFileSync(file, compose("0.14.0"));
  let r = run("--compose", file, "--release", REF);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out, "release v0.16.2, floor 0.14.0\n");

  writeFileSync(file, compose("0.17.0"));
  r = run("--compose", file, "--release", REF);
  assert.equal(r.status, 1, r.out);
  assert.ok(r.err.includes("::error::app-tests-release: the app requires Catena 0.17.0"), r.err);

  r = run("--compose", join(work, "absent.yml"), "--release", REF);
  assert.equal(r.status, 1, r.out);
  assert.ok(r.err.includes("cannot read"), r.err);

  r = run("--compose", file);
  assert.equal(r.status, 1, r.out);
  assert.ok(r.err.includes("usage: app-tests-release.mjs"), r.err);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log("app-tests-release: ok");
