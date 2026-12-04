// checkout-sibling's resolve.sh, run with a git stub on PATH that answers
// `git ls-remote --heads <url> refs/heads/<b>` from a branch list per
// repository and logs the authorization header of each call. Run with
// `node scripts/resolve.test.mjs`.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const RESOLVE = join(dirname(fileURLToPath(import.meta.url)), "..", ".github", "actions", "checkout-sibling", "resolve.sh");

const work = mkdtempSync(join(tmpdir(), "catena-resolve-test-"));
const bin = join(work, "bin");
mkdirSync(bin);
const log = join(work, "calls.log");
writeFileSync(
  join(bin, "git"),
  `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const header = process.env.GIT_CONFIG_VALUE_0 || "";
const auth = header ? Buffer.from(header.replace(/^AUTHORIZATION: basic /, ""), "base64").toString() : "none";
fs.appendFileSync(${JSON.stringify(log)}, "git " + args.join(" ") + " [auth " + auth + "]\\n");
if (args[0] !== "ls-remote" || process.env.STUB_GIT_FAIL) process.exit(128);
const repo = args[2].replace(/^https:\\/\\/github.com\\//, "").replace(/\\.git$/, "");
const b = args[3].replace(/^refs\\/heads\\//, "");
if ((JSON.parse(process.env.STUB_BRANCHES)[repo] || []).includes(b)) console.log("c".repeat(40) + "\\t" + args[3]);
`,
);
chmodSync(join(bin, "git"), 0o755);

const LOCKED = "a".repeat(40);
let n = 0;
const lockFile = (text) => {
  const file = join(work, `lock${n++}`);
  writeFileSync(file, text);
  return file;
};
const lock = lockFile(`# pins\n\ncatenahq/other ${"6".repeat(40)} # main\ncatenahq/sib ${LOCKED} # main\n`);

function resolve(env) {
  writeFileSync(log, "");
  const r = spawnSync("bash", [RESOLVE], {
    encoding: "utf-8",
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: process.env.HOME,
      REPOSITORY: "catenahq/sib",
      LOCK: lock,
      STUB_BRANCHES: JSON.stringify({ "catenahq/sib": ["main", "dev", "feature", "renovate/x"] }),
      ...env,
    },
  });
  return { status: r.status, out: r.stdout + r.stderr, stdout: r.stdout, calls: readFileSync(log, "utf-8") };
}
const ref = (env) => {
  const r = resolve(env);
  assert.equal(r.status, 0, r.out);
  return r.stdout.trim();
};

const pr = { EVENT: "pull_request", BASE_REF: "dev" };
assert.equal(ref({ ...pr, HEAD_REF: "nope" }), LOCKED, "lock hit");
assert.ok(resolve({ ...pr, HEAD_REF: "nope" }).out.includes(`catenahq/sib: ${LOCKED} (lock)`));
assert.equal(ref({ ...pr, HEAD_REF: "feature" }), "feature", "the same-named branch wins over the lock");
assert.equal(ref({ ...pr, HEAD_REF: "dev" }), "dev");
assert.equal(ref({ ...pr, HEAD_REF: "nope", BASE_REF: "main" }), LOCKED, "the base branch does not apply");
assert.equal(ref({ ...pr, HEAD_REF: "scanctl/y" }), LOCKED, "a bot branch never wins");
assert.equal(ref({ ...pr, HEAD_REF: "renovate/x" }), LOCKED, "a bot branch never wins");
assert.equal(ref({ ...pr, HEAD_REF: "merge-back/v1.0.0" }), LOCKED, "a merge-back branch never wins");
assert.equal(ref({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "dev" }), "dev");
assert.equal(ref({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "main", DEFAULT_BRANCH: "main" }), LOCKED, "a run on its default branch takes the lock");
assert.equal(ref({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "nope" }), LOCKED, "no same-named branch");
assert.equal(ref({ EVENT: "push", REF_TYPE: "tag", REF_NAME: "v1.0.0" }), LOCKED, "a tag push has no branch");
assert.equal(ref({ EVENT: "push", REF_TYPE: "tag", REF_NAME: "v1.0.0", BRANCH: "dev" }), "dev", "BRANCH replaces the run's own");
assert.equal(ref({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "dev", BRANCH: "nope" }), LOCKED);
assert.equal(ref({ ...pr, HEAD_REF: "feature", TIP: "true" }), "", "tip is the default branch and ignores the lock");
assert.equal(ref({ ...pr, HEAD_REF: "feature", TIP: "true", LOCK: join(work, "absent.lock") }), "", "tip needs no lock");

// The token travels as an authorization header, never on the command line.
let got = resolve({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "dev", TOKEN: "s3cr3t-token" });
assert.ok(got.calls.includes("refs/heads/dev [auth x-access-token:s3cr3t-token]"), got.calls);
assert.ok(!got.calls.split("\n").some((l) => l.startsWith("git ") && l.split(" [auth")[0].includes("s3cr3t")), got.calls);

// No lock file: the same-named branch wins, else the default branch (an empty ref).
const none = { LOCK: join(work, "absent.lock") };
assert.equal(ref({ ...pr, HEAD_REF: "feature", ...none }), "feature", "no lock: the same-named branch wins");
assert.equal(ref({ ...pr, HEAD_REF: "nope", ...none }), "", "no lock, no same-named branch: default branch");
assert.ok(resolve({ ...pr, HEAD_REF: "nope", ...none }).out.includes("catenahq/sib: default branch (no lock)"));
assert.equal(ref({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "main", DEFAULT_BRANCH: "main", ...none }), "", "no lock: a run on its default branch");
assert.equal(ref({ ...pr, HEAD_REF: "renovate/x", ...none }), "", "no lock: a bot branch never wins");
assert.equal(ref({ EVENT: "push", REF_TYPE: "tag", REF_NAME: "v1.0.0", BRANCH: "dev", ...none }), "dev", "no lock: BRANCH replaces the run's own");

// A sibling the lock does not name and a malformed lock fail.
got = resolve({ ...pr, HEAD_REF: "nope", REPOSITORY: "catenahq/absent" });
assert.notEqual(got.status, 0);
assert.ok(got.out.includes(`${lock} has no line for catenahq/absent`), got.out);
for (const bad of ["catenahq/sib", `catenahq/sib ${LOCKED.slice(1)}`, `catenahq/sib ${"G".repeat(40)}`, `catenahq/sib main`]) {
  got = resolve({ ...pr, HEAD_REF: "nope", LOCK: lockFile(`${bad}\n`) });
  assert.notEqual(got.status, 0, bad);
  assert.ok(got.out.includes("malformed line"), got.out);
}
got = resolve({ ...pr, HEAD_REF: "nope", LOCK: lockFile(`catenahq/sib ${LOCKED}\ncatenahq/bad\n`) });
assert.notEqual(got.status, 0, "a malformed line fails even when the sibling's line is fine");
got = resolve({ EVENT: "push", REF_TYPE: "branch", REF_NAME: "dev", STUB_GIT_FAIL: "1" });
assert.notEqual(got.status, 0, "an unreadable sibling fails");

rmSync(work, { recursive: true, force: true });
console.log("resolve: ok");
