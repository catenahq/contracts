// workflow-policy.mjs over fixtures: one per rule, and this repository's own
// workflows as the clean case. Run with `node scripts/workflow-policy.test.mjs`
// after `npm ci --prefix scripts/ci`.
import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { evaluate, summary } from "./workflow-policy.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const cfg = JSON.parse(readFileSync(join(here, "workflow-policy.json"), "utf-8"));
const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);

const run = async (files, merged = () => true) => {
  const list = Object.entries(files).map(([path, text]) => ({ path, text }));
  return evaluate({ files: list, changed: Object.keys(files), cfg, isMerged: async (r, s) => merged(r, s) });
};
const rules = (r) => r.findings.map((f) => f.rule);

const THIN = `name: ci
on:
  pull_request:
permissions: {}
jobs:
  ci:
    uses: catenahq/contracts/.github/workflows/pr.yml@${SHA_A} # v1
    permissions:
      contents: read
      actions: read
      pull-requests: write
      security-events: write
      issues: write
`;
const GATE = `name: pr
on:
  workflow_call:
jobs:
  plan:
    permissions:
      contents: read
      actions: read
    steps:
      - uses: actions/checkout@${SHA_A} # v7
  check:
    needs: plan
    if: needs.plan.outputs.run == 'true'
    permissions:
      contents: read
      actions: read
  scan:
    needs: plan
    if: needs.plan.outputs.scan-run == 'true'
    permissions:
      contents: read
      security-events: write
      pull-requests: write
      issues: write
  scan-daily:
    needs: plan
    if: needs.plan.outputs.scan-run == 'true'
    permissions:
      contents: read
      security-events: write
      pull-requests: write
      issues: write
  gate:
    needs: [plan, check, scan, scan-daily]
    permissions:
      contents: read
`;

// A clean thin call and gate.
let r = await run({ ".github/workflows/ci.yml": THIN, ".github/workflows/pr.yml": GATE });
assert.deepEqual(r.findings, [], summary(r));
assert.deepEqual(r.executed.sort(), [".github/workflows/ci.yml", ".github/workflows/pr.yml"]);

// This repository's own workflows pass, as the hosting repository's gate would run them.
const own = {};
for (const n of ["ci.yml", "pr.yml"]) {
  own[`.github/workflows/${n}`] = readFileSync(join(here, "..", ".github", "workflows", n), "utf-8");
}
r = await run(own);
assert.deepEqual(r.findings, [], summary(r));

// secrets: inherit.
r = await run({ ".github/workflows/ci.yml": THIN.replace("    permissions:", "    secrets: inherit\n    permissions:") });
assert.ok(rules(r).includes("secrets-inherit"), summary(r));

// A mutable ref, a missing version comment.
r = await run({ ".github/workflows/x.yml": GATE.replace(`actions/checkout@${SHA_A} # v7`, "actions/checkout@v4") });
assert.ok(rules(r).includes("pin"), summary(r));
r = await run({ ".github/workflows/x.yml": GATE.replace(" # v7", "") });
assert.ok(rules(r).includes("pin"), summary(r));

// A first-party SHA that is not on main, and a lock line that is not.
const notB = (_r, sha) => sha !== SHA_B;
r = await run({ ".github/workflows/ci.yml": THIN.replace(SHA_A, SHA_B) }, notB);
assert.deepEqual(rules(r), ["merged"], summary(r));
r = await run({ ".github/catenahq.lock": `catenahq/scanctl ${SHA_B} # main\n` }, notB);
assert.deepEqual(rules(r), ["merged"], summary(r));
r = await run({ ".github/catenahq.lock": `catenahq/scanctl ${SHA_A} # main\n` }, notB);
assert.deepEqual(r.findings, []);
assert.deepEqual(r.executed, [".github/catenahq.lock"]);
r = await run({ ".github/catenahq.lock": "catenahq/scanctl main\n" });
assert.deepEqual(rules(r), ["lock"]);
// A failed compare is a failure, never a pass.
r = await run({ ".github/catenahq.lock": `catenahq/scanctl ${SHA_A} # main\n` }, () => {
  throw new Error("HTTP 500");
});
assert.deepEqual(rules(r), ["merged"]);

// A third-party SHA is not asked about main.
let asked = [];
await run({ ".github/workflows/x.yml": GATE }, (repo) => (asked.push(repo), true));
assert.deepEqual(asked, []);

// Permissions: none, wider than the allowlist, a string.
r = await run({ ".github/workflows/pr.yml": GATE.replace("  gate:\n    needs: [plan, check, scan, scan-daily]\n    permissions:\n      contents: read\n", "  gate:\n    needs: [plan, check, scan, scan-daily]\n") });
assert.ok(rules(r).includes("permissions"), summary(r));
r = await run({ ".github/workflows/pr.yml": GATE.replace(/(  gate:[\s\S]*?)contents: read/, "$1contents: write") });
assert.ok(rules(r).includes("permissions"), summary(r));
r = await run({ ".github/workflows/pr.yml": GATE.replace(/(  gate:[\s\S]*?permissions:)\n      contents: read\n/, "$1 write-all\n") });
assert.ok(rules(r).includes("permissions"), summary(r));

// pull_request_target that checks out or reads the head.
const PRT = (step) => `name: t
on:
  pull_request_target:
jobs:
  t:
    permissions:
      contents: read
    steps:
${step}
`;
r = await run({ ".github/workflows/t.yml": PRT(`      - uses: actions/checkout@${SHA_A} # v7\n        with:\n          ref: \${{ github.event.pull_request.head.sha }}`) });
assert.ok(rules(r).includes("pull-request-target"), summary(r));
r = await run({ ".github/workflows/t.yml": PRT("      - run: echo ${{ github.head_ref }}") });
assert.ok(rules(r).includes("pull-request-target"), summary(r));
r = await run({ ".github/workflows/t.yml": PRT("      - run: echo hello") });
assert.deepEqual(r.findings, [], summary(r));

// Secret names: a step reference and a passed secret.
r = await run({ ".github/workflows/t.yml": GATE.replace("steps:", "steps:\n      - run: echo ${{ secrets.NEW_TOKEN }}") });
assert.ok(rules(r).includes("secret-name"), summary(r));
r = await run({ ".github/workflows/ci.yml": THIN.replace("    permissions:", "    secrets:\n      OTHER: x\n    permissions:") });
assert.ok(rules(r).includes("secret-name"), summary(r));
r = await run({ ".github/workflows/pr.yml": GATE.replace("steps:", "steps:\n      - run: echo ${{ secrets.GITHUB_TOKEN }} ${{ secrets.DOCKERHUB_TOKEN }}") });
assert.deepEqual(r.findings, [], summary(r));

// Gate: a job out of needs, continue-on-error, an if.
r = await run({ ".github/workflows/pr.yml": GATE.replace("[plan, check, scan, scan-daily]", "[plan, check, scan]") });
assert.deepEqual(rules(r), ["gate-needs"], summary(r));
r = await run({ ".github/workflows/pr.yml": GATE.replace("  check:\n", "  check:\n    continue-on-error: true\n") });
assert.deepEqual(rules(r), ["gate-continue"], summary(r));
r = await run({ ".github/workflows/pr.yml": GATE.replace("  plan:\n", "  plan:\n    if: github.actor != 'x'\n") });
assert.deepEqual(rules(r), ["gate-skipped"], summary(r));
r = await run({ ".github/workflows/ci.yml": THIN.replace("    uses:", "    if: github.actor != 'x'\n    uses:") });
assert.deepEqual(rules(r), ["gate-skipped"], summary(r));

// A pull request that adds a job named ci / gate, by name or by a call named ci.
const EXTRA = (job) => `name: extra
on:
  pull_request:
jobs:
${job}
`;
r = await run({ ".github/workflows/extra.yml": EXTRA("  gate:\n    name: ci / gate\n    permissions:\n      contents: read\n    steps:\n      - run: exit 0") });
assert.ok(rules(r).includes("gate-name"), summary(r));
r = await run({ ".github/workflows/extra.yml": EXTRA(`  ci:\n    uses: catenahq/contracts/.github/workflows/pr.yml@${SHA_A} # v1\n    permissions:\n      contents: read`) });
assert.ok(rules(r).includes("gate-name"), summary(r));
r = await run({ ".github/workflows/extra.yml": EXTRA(`  other:\n    name: CI  /  Gate\n    permissions:\n      contents: read\n    steps:\n      - run: exit 0`) });
assert.ok(rules(r).includes("gate-name"), summary(r));
// A required job gone from the gate file.
r = await run({ ".github/workflows/pr.yml": GATE.replace(/  scan-daily:[\s\S]*?(?=  gate:)/, "") });
assert.ok(rules(r).includes("gate-needs"), summary(r));

// Unparseable YAML fails.
r = await run({ ".github/workflows/x.yml": "jobs: [\n" });
assert.deepEqual(rules(r), ["parse"]);

// Executed paths are listed; other paths are not.
r = await evaluate({
  files: [],
  changed: ["ci/run", "scripts/a.mjs", "build/x", "scripts/ci/package-lock.json", "uv.lock", "docs/a.md", "README.md"],
  cfg,
  isMerged: async () => true,
});
assert.deepEqual(r.executed, ["ci/run", "scripts/a.mjs", "build/x", "scripts/ci/package-lock.json", "uv.lock"]);
assert.ok(summary(r).includes("Executed paths changed:"));

console.log("workflow-policy tests passed");
