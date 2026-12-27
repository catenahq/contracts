// checks-matrix.mjs over the checks.yml of ci-runner, catena-admin and ops,
// their scan settings, and each key it refuses. Run with `node scripts/ci/checks-matrix.test.mjs`
// after `npm ci --prefix scripts/ci`.
import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildMatrix, declaredSecrets, SIBLINGS } from "./checks-matrix.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const SCRIPT = join(HERE, "checks-matrix.mjs");
const PR_YML = readFileSync(join(HERE, "../../.github/workflows/pr.yml"), "utf-8");

const LOCK = {
  "ci-runner": "catenahq/contracts 131ab7ee507055641860b5a8e90da5c47cfefacf # main\n",
  "catena-admin": [
    "catenahq/catena-ce a7be66d3277666c4a6f5339ef456bc4f95ce2065 # dev",
    "catenahq/catena-templates 5ab277dc23d11593f0c39534192ee99c68ba00cd # main",
    "catenahq/contracts 131ab7ee507055641860b5a8e90da5c47cfefacf # main",
  ].join("\n"),
  ops: [
    "# siblings of ops",
    "catenahq/catena-admin 5c776b55ff9fd85be5d59d91b006430008da0464 # dev",
    "catenahq/catena-ce a7be66d3277666c4a6f5339ef456bc4f95ce2065 # dev",
    "",
    "catenahq/catena-templates 5ab277dc23d11593f0c39534192ee99c68ba00cd # main",
    "catenahq/contracts 131ab7ee507055641860b5a8e90da5c47cfefacf # main",
    "catenahq/docs 30a84641265728af1d606c7701c5fdc367141763 # dev",
  ].join("\n"),
};

const CHECKS = {
  "ci-runner": `gates: {}
checks:
  python:
    tools: {uv: 0.13.9}
    inputs: [src/, tests/, pyproject.toml, uv.lock, .python-version]
`,
  "catena-admin": `gates:
  core-app-names: [--exclude, central/, .]
  duplication: true
checks:
  go:
    timeout-minutes: 40
    tools: {go: go.mod}
    go-cache: true
    siblings: {catena-ce: {fetch-depth: 0}, catena-templates: {}, contracts: {}}
    inputs: [.]
  staticcheck:   # report-only: ci/run exits 0 with a warning
    tools: {go: go.mod, staticcheck: {version: 2026.2.2, sha256: 14c081e0f0d05b5a4d4c53fd3d357d4a5af9d20501465fefc9024ee828d3aa5c}}
    inputs: ['*.go', '**/*.go', go.mod, go.sum]
scan:
  profile: full
  own-images: [catena-admin:ci]
  image-inputs: [Dockerfile, go.mod, go.sum, scripts/vendor-catena-ce.sh, scanctl.yml, .scanctl/]
  siblings: {catena-ce: {fetch-depth: 0}}
  tools: {go: go.mod}
`,
  ops: `gates:
  duplication: true
checks:
  python:
    timeout-minutes: 40
    tools: {uv: 0.13.9}
    siblings:
      catena-admin: {token: CATENA_EE_READ_TOKEN}
      catena-ce: {}
      catena-templates: {}
      contracts: {}
      docs: {}
    inputs: [.]
  audit:
    tools: {uv: 0.13.9, go: 1.26.10}
    siblings:
      catena-admin: {token: CATENA_EE_READ_TOKEN}
      catena-ce: {}
      catena-templates: {}
    inputs: [.]
`,
};

const NO_TOOLS = { node: "", uv: "", go: "", "go-file": "", staticcheck: "", "staticcheck-sha256": "" };
const NO_SIB = Object.fromEntries(SIBLINGS.map((s) => [s, ""]));
const NO_GATES = { "core-app-names": [], duplication: false };
const NO_SCAN = { enabled: false, profile: "full", "own-images": "", "image-inputs": [], sib: NO_SIB, tools: { go: "" } };
const matrix = (repo, extra = {}) =>
  buildMatrix({ checks: CHECKS[repo], lock: LOCK[repo], secrets: [], runner: "catena-ci", repo, ...extra });
const refuses = (extra, message, repo = "ci-runner") =>
  assert.throws(() => matrix(repo, extra), (e) => {
    assert.ok(e.message.includes(message), `want "${message}", got "${e.message}"`);
    return true;
  });

// pr.yml declares the secret a check fetches a private sibling with and the
// Docker Hub login of the scheduled scan.
assert.deepEqual(declaredSecrets(PR_YML), [
  "CATENA_EE_READ_TOKEN", "DOCKERHUB_USERNAME", "DOCKERHUB_TOKEN",
  "RENOVATE_APP_CLIENT_ID", "RENOVATE_APP_PRIVATE_KEY",
]);
assert.deepEqual(
  declaredSecrets("on:\n  workflow_call:\n    secrets:\n      CATENA_EE_READ_TOKEN:\n        required: false\n"),
  ["CATENA_EE_READ_TOKEN"],
);

// ci-runner: the contracts gates and its python check, on the runner input.
assert.deepEqual(matrix("ci-runner"), {
  include: [
    {
      name: "gates", "runs-on": "catena-ci", timeout: 20, "go-cache": false, inputs: ["."],
      tools: { ...NO_TOOLS, node: "26" }, sib: { ...NO_SIB, contracts: "1" }, gates: NO_GATES,
    },
    {
      name: "python", "runs-on": "catena-ci", timeout: 20, "go-cache": false,
      inputs: ["src/", "tests/", "pyproject.toml", "uv.lock", ".python-version"],
      tools: { ...NO_TOOLS, uv: "0.13.9" }, sib: NO_SIB, gates: NO_GATES,
    },
  ],
  scan: NO_SCAN,
});

// catena-admin: gate arguments, a deep sibling, Go from go.mod, staticcheck by
// its checksum, a check's own runner, and a scan with an own image.
{
  const { include: [gates, go, staticcheck], scan } = matrix("catena-admin");
  assert.deepEqual(scan, {
    enabled: true, profile: "full", "own-images": "catena-admin:ci",
    "image-inputs": ["Dockerfile", "go.mod", "go.sum", "scripts/vendor-catena-ce.sh", "scanctl.yml", ".scanctl/"],
    sib: { ...NO_SIB, "catena-ce": "0" }, tools: { go: "go.mod" },
  });
  assert.deepEqual(gates.gates, { "core-app-names": ["--exclude", "central/", "."], duplication: true });
  assert.deepEqual(go, {
    name: "go", "runs-on": "catena-ci", timeout: 40, "go-cache": true, inputs: ["."],
    tools: { ...NO_TOOLS, go: "go.mod", "go-file": "ws/catena-admin/go.mod" },
    sib: { ...NO_SIB, "catena-ce": "0", "catena-templates": "1", contracts: "1" },
    gates: NO_GATES,
  });
  assert.deepEqual(staticcheck.tools, {
    ...NO_TOOLS, go: "go.mod", "go-file": "ws/catena-admin/go.mod", staticcheck: "2026.2.2",
    "staticcheck-sha256": "14c081e0f0d05b5a4d4c53fd3d357d4a5af9d20501465fefc9024ee828d3aa5c",
  });
  const own = buildMatrix({
    checks: "checks:\n  go:\n    runs-on: ubuntu-26.04\n", lock: "", secrets: [], runner: "catena-ci", repo: "catena-admin",
  });
  assert.equal(own.include[0]["runs-on"], "ubuntu-26.04");
  assert.deepEqual(own.include[0].inputs, ["."], "a check that names no inputs reads the whole tree");
  assert.deepEqual(staticcheck.inputs, ["*.go", "**/*.go", "go.mod", "go.sum"]);
}

// ops: a token sibling needs the secret declared in pr.yml; declared, it is a bundle.
refuses({}, "checks.python.siblings.catena-admin.token: CATENA_EE_READ_TOKEN is not a secret pr.yml declares", "ops");
{
  const [gates, python, audit] = matrix("ops", { secrets: ["CATENA_EE_READ_TOKEN"] }).include;
  assert.deepEqual(gates.gates, { "core-app-names": [], duplication: true });
  assert.deepEqual(python.sib, { "catena-admin": "bundle", "catena-ce": "1", "catena-templates": "1", contracts: "1", docs: "1", ops: "" });
  assert.equal(python.timeout, 40);
  assert.deepEqual(audit.tools, { ...NO_TOOLS, uv: "0.13.9", go: "1.26.10" });
}

// contracts: its gates run from its own tree, so no contracts lock line and no
// contracts checkout; the caller is never its own sibling.
{
  const own = buildMatrix({
    checks: "gates: {duplication: true}\nchecks:\n  test:\n    tools: {node: 26.13.1}\nscan: {}\n",
    lock: "", secrets: [], runner: "ubuntu-26.04", repo: "contracts",
  });
  const [gates, test] = own.include;
  assert.deepEqual(gates.sib, NO_SIB);
  assert.deepEqual(gates.gates, { "core-app-names": [], duplication: true });
  assert.equal(gates["runs-on"], "ubuntu-26.04");
  assert.deepEqual(test.tools, { ...NO_TOOLS, node: "26.13.1" });
  assert.equal(own.scan.enabled, true);
  refuses(
    { checks: "gates: {}\nchecks:\n  test:\n    siblings: {contracts: {}}\n", lock: "catenahq/contracts 131ab7ee507055641860b5a8e90da5c47cfefacf # main\n", repo: "contracts" },
    "checks.test.siblings.contracts: catenahq/contracts is this repository",
    "contracts",
  );
}

// Go from a declared sibling's go.mod, a bundle sibling's included; a sibling
// the check does not declare is refused.
{
  const plan = (body) =>
    buildMatrix({ checks: body, lock: LOCK.ops, secrets: ["CATENA_EE_READ_TOKEN"], runner: "catena-ci", repo: "ops" });
  const bundled = plan("checks:\n  audit:\n    tools: {go: catena-admin/go.mod}\n    siblings: {catena-admin: {token: CATENA_EE_READ_TOKEN}}\n");
  assert.deepEqual(bundled.include[0].tools, { ...NO_TOOLS, go: "catena-admin/go.mod", "go-file": "ws/catena-admin/go.mod" });
  assert.equal(bundled.include[0].sib["catena-admin"], "bundle");
  const own = plan("checks:\n  audit:\n    tools: {go: go.mod}\n    siblings: {catena-ce: {}}\n");
  assert.equal(own.include[0].tools["go-file"], "ws/ops/go.mod");
  assert.throws(
    () => plan("checks:\n  audit:\n    tools: {go: catena-admin/go.mod}\n    siblings: {catena-ce: {}}\n"),
    /checks\.audit\.tools\.go must be go\.mod, <sibling>\/go\.mod of a sibling the check declares/,
  );
  assert.throws(
    () => plan("checks:\n  audit:\n    tools: {go: catena-admin/go.mod}\n    siblings: {catena-admin: {}}\n    inputs: [.]\n" +
      "scan:\n  tools: {go: catena-admin/go.mod}\n  siblings: {catena-admin: {}}\n"),
    /scan\.tools\.go must be go\.mod or an exact version/,
  );
}

// An empty scan key scans the tree with profile full and builds no image.
{
  const { scan } = matrix("ci-runner", { checks: "gates: {}\nscan:\n" });
  assert.deepEqual(scan, { ...NO_SCAN, enabled: true });
  const sellable = matrix("ci-runner", { checks: "gates: {}\nscan: {profile: sellable}\n" });
  assert.equal(sellable.scan.profile, "sellable");
}

// Each refusal names its key.
const ci = (body) => ({ checks: body });
refuses(ci("gates: {}\nlint: {}\n"), ".github/checks.yml: unknown key 'lint'");
refuses(ci("gates: {}\nscan: {no-gate: true}\n"), "scan: unknown key 'no-gate'");
refuses(ci("gates: {}\nscan: [full]\n"), "scan must be a mapping");
refuses(ci("gates: {}\nscan: {profile: fast}\n"), "scan.profile must be one of full, sellable");
refuses(ci("gates: {}\nscan: {own-images: [app:ci]}\n"), "scan.own-images needs image-inputs");
refuses(ci("gates: {}\nscan: {own-images: app:ci, image-inputs: [Dockerfile]}\n"), "scan.own-images must be a list of image refs");
refuses(ci("gates: {}\nscan: {own-images: ['app :ci'], image-inputs: [Dockerfile]}\n"), "scan.own-images must be a list of image refs");
refuses(ci("gates: {}\nscan: {own-images: [app:ci], image-inputs: Dockerfile}\n"), "scan.image-inputs must be a list of git pathspecs");
refuses(ci("gates: {}\nscan: {siblings: {catena-ce: {}}}\n"), "scan.siblings.catena-ce: catenahq/catena-ce has no line in .github/catenahq.lock");
refuses(ci("gates: {}\nscan: {tools: {uv: 0.13.9}}\n"), "scan.tools: unknown key 'uv'");
refuses(ci("gates: {}\nscan: {tools: {go: '1.26'}}\n"), "scan.tools.go must be go.mod or an exact version");
refuses(
  { checks: "gates: {}\nscan: {siblings: {catena-admin: {token: CATENA_EE_READ_TOKEN}}}\n", secrets: ["CATENA_EE_READ_TOKEN"] },
  "scan.siblings.catena-admin: unknown key 'token'",
  "ops",
);
refuses(ci("checks:\n  python:\n    command: make\n"), "checks.python: unknown key 'command'");
refuses(ci("checks:\n  python:\n    tools: {python: 3.13.0}\n"), "checks.python.tools: unknown key 'python'");
refuses(ci("checks:\n  python:\n    tools: {uv: latest}\n"), "checks.python.tools.uv must be an exact version");
refuses(ci("checks:\n  python:\n    tools: {node: '26'}\n"), "checks.python.tools.node must be an exact version");
refuses(ci("checks:\n  go:\n    tools: {go: '1.26'}\n"), "checks.go.tools.go must be go.mod, <sibling>/go.mod of a sibling the check declares, or an exact version");
refuses(ci("checks:\n  sc:\n    tools: {staticcheck: {version: 2026.2.2}}\n"), "checks.sc.tools.staticcheck.sha256 must be");
refuses(ci("checks:\n  sc:\n    tools: {staticcheck: {version: 2026.2.2, sha256: x, url: y}}\n"), "checks.sc.tools.staticcheck: unknown key 'url'");
refuses(ci("checks:\n  python:\n    siblings: {website: {}}\n"), "checks.python.siblings: unknown sibling 'website'");
refuses(ci("checks:\n  python:\n    siblings: {catena-ce: {}}\n"), "checks.python.siblings.catena-ce: catenahq/catena-ce has no line in .github/catenahq.lock");
refuses(ci("checks:\n  python:\n    siblings: {contracts: {depth: 0}}\n"), "checks.python.siblings.contracts: unknown key 'depth'");
refuses(ci("checks:\n  python:\n    siblings: {contracts: {fetch-depth: -1}}\n"), "checks.python.siblings.contracts.fetch-depth must be");
refuses(ci("checks:\n  python:\n    siblings: {contracts: {token: GH_TOKEN}}\n"), "checks.python.siblings.contracts.token: GH_TOKEN is not a sibling's token; the only one is CATENA_EE_READ_TOKEN");
// A Docker Hub secret pr.yml declares is still not a sibling's token.
for (const secret of ["DOCKERHUB_USERNAME", "DOCKERHUB_TOKEN"]) {
  refuses(
    { checks: `gates: {}\nchecks:\n  python:\n    siblings: {contracts: {token: ${secret}}}\n`, secrets: declaredSecrets(PR_YML) },
    `checks.python.siblings.contracts.token: ${secret} is not a sibling's token; the only one is CATENA_EE_READ_TOKEN`,
  );
}
assert.equal(
  matrix("ci-runner", {
    checks: "checks:\n  python:\n    siblings: {contracts: {token: CATENA_EE_READ_TOKEN}}\n",
    secrets: declaredSecrets(PR_YML),
  }).include[0].sib.contracts,
  "bundle",
);
refuses(ci("checks:\n  gates: {}\n"), "checks.gates: the name gates belongs to the contracts gates");
refuses(ci("checks:\n  Python: {}\n"), "checks.Python: a check name is");
refuses(ci("checks:\n  python:\n    timeout-minutes: 0\n"), "checks.python.timeout-minutes must be 1 to 360");
refuses(ci("checks:\n  python:\n    go-cache: yes\n"), "checks.python.go-cache must be true or false");
refuses(ci("checks:\n  python:\n    go-cache: true\n    tools: {uv: 0.13.9}\n"), "checks.python.go-cache needs tools.go");
refuses(ci("checks:\n  python:\n    inputs: src/\n"), "checks.python.inputs must be a list of git pathspecs");
refuses(ci("checks: [python]\n"), "checks must be a mapping of check names");
refuses(ci("gates:\n  prose: false\n"), "gates: unknown key 'prose'");
refuses(ci("gates:\n  core-app-names: .\n"), "gates.core-app-names must be a list");
refuses(ci("gates:\n  duplication: 1\n"), "gates.duplication must be true or false");
refuses({ checks: "gates: {}\n", lock: "" }, "gates: catenahq/contracts has no line in .github/catenahq.lock");
// No lock file (null) needs no line for a sibling or for the gates' contracts;
// a lock file that exists, empty or not, keeps every check.
{
  const plan = matrix("catena-admin", { lock: null });
  assert.deepEqual(plan.include[1].sib, { ...NO_SIB, "catena-ce": "0", "catena-templates": "1", contracts: "1" });
  assert.deepEqual(plan.scan.sib, { ...NO_SIB, "catena-ce": "0" });
  assert.deepEqual(matrix("ci-runner", { checks: "gates: {}\n", lock: null }).include[0].sib, { ...NO_SIB, contracts: "1" });
  refuses({ lock: "" }, "gates: catenahq/contracts has no line in .github/catenahq.lock", "catena-admin");
  refuses({ checks: "checks:\n  go:\n    siblings: {catena-ce: {}}\n", lock: "" }, "checks.go.siblings.catena-ce: catenahq/catena-ce has no line", "catena-admin");
}
refuses({ lock: "catenahq/contracts main\n" }, ".github/catenahq.lock: malformed line 'catenahq/contracts main'");
refuses(ci(""), ".github/checks.yml names no gates and no check");
refuses({ runner: "" }, "--runner needs a runner label");
refuses({ repo: "" }, "--repo needs the caller's repository name");
refuses({ repo: "catenahq/ops" }, "--repo needs the caller's repository name");

// apps: true names the catalog by the repository, and the caller's own images
// without their tags; another repository needs a lock line for the tools.
assert.equal(matrix("ci-runner", { checks: "gates: {}\napps: false\n" }).apps, undefined);
assert.deepEqual(matrix("ci-runner", { checks: "gates: {}\napps: true\n", repo: "catena-templates", lock: null }).apps,
  { enabled: true, catalog: true, "own-images": "" });
assert.deepEqual(matrix("ci-runner", {
  checks: "gates: {}\napps: true\nscan: {own-images: ['ghcr.io/o/a:ci', 'host:5000/b'], image-inputs: [Dockerfile]}\n",
  lock: null,
}).apps, { enabled: true, catalog: false, "own-images": "ghcr.io/o/a,host:5000/b" });
// apps.own-images joins them, and leaves the scan nothing to build.
{
  const plan = matrix("ci-runner", { checks: "gates: {}\napps: {own-images: ['ghcr.io/o/c:1@sha256:ab', 'host:5000/d']}\n", lock: null });
  assert.deepEqual(plan.apps, { enabled: true, catalog: false, "own-images": "ghcr.io/o/c,host:5000/d" });
  assert.equal(plan.scan["own-images"], "");
}
assert.equal(matrix("ci-runner", {
  checks: "gates: {}\napps: {own-images: [ghcr.io/o/c]}\nscan: {own-images: ['ghcr.io/o/a:ci'], image-inputs: [Dockerfile]}\n",
  lock: null,
}).apps["own-images"], "ghcr.io/o/a,ghcr.io/o/c");
refuses(ci("gates: {}\napps: yes\n"), "apps must be true, false or a mapping");
refuses(ci("gates: {}\napps: [ghcr.io/o/c]\n"), "apps must be true, false or a mapping");
refuses(ci("gates: {}\napps: {images: []}\n"), "apps: unknown key 'images'");
for (const refs of ["ghcr.io/o/c", "[1]", "['a b']", "['a,b']"]) {
  refuses(ci(`gates: {}\napps: {own-images: ${refs}}\n`), "apps.own-images must be a list of image refs");
}
refuses(ci("gates: {}\napps: true\n"), "apps: catenahq/catena-templates has no line in .github/catenahq.lock");

// The command reads the files of the current directory and prints one line of JSON.
const work = mkdtempSync(join(tmpdir(), "catena-checks-matrix-test-"));
const run = (...args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { cwd: work, encoding: "utf-8" });
  return { status: r.status, out: r.stdout, err: r.stderr };
};
try {
  const args = ["--repo", "ci-runner", "--runner", "catena-ci"];
  let r = run(...args);
  assert.equal(r.status, 1, r.err);
  assert.ok(r.err.includes("::error::checks-matrix: .github/checks.yml is missing"), r.err);

  mkdirSync(join(work, ".github"));
  writeFileSync(join(work, ".github/checks.yml"), CHECKS["ci-runner"]);
  r = run(...args);
  assert.equal(r.status, 0, "no lock file is accepted: " + r.err);
  assert.deepEqual(JSON.parse(r.out), matrix("ci-runner", { lock: null }));
  writeFileSync(join(work, ".github/catenahq.lock"), LOCK["ci-runner"]);
  r = run(...args);
  assert.equal(r.status, 0, r.err);
  assert.equal(r.out.trim().split("\n").length, 1, r.out);
  assert.deepEqual(JSON.parse(r.out), matrix("ci-runner"));

  r = run("--repo", "ci-runner");
  assert.equal(r.status, 1, r.err);
  assert.ok(r.err.includes("--runner needs a runner label"), r.err);
  r = run("--runner", "catena-ci");
  assert.equal(r.status, 1, r.err);
  assert.ok(r.err.includes("--repo needs the caller's repository name"), r.err);

  writeFileSync(join(work, ".github/checks.yml"), "checks:\n  python:\n    tools: {uv: 0.13.9, rust: 1.0.0}\n");
  r = run(...args);
  assert.equal(r.status, 1, r.err);
  assert.ok(r.err.includes("checks.python.tools: unknown key 'rust'"), r.err);
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log("checks-matrix: ok");
