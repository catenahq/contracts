// Computes the commit status `ci / gate` of a pull request and posts it.
//
//   node scripts/gate-status.mjs --repo <owner/repo> --pr <n> [--sha <sha>]
//     [--app-tests <success|failure|pending|none>] [--dry-run]
//
// The state is recomputed from the whole picture on every call, so the newest
// status is always right:
//   - failure: a pull request that is a draft, or an app-tests verdict of failure;
//   - pending: a `Depends-on: catenahq/<repo>#<n>` line of the body names a pull
//     request that is not merged, or the app-tests verdict is pending;
//   - success otherwise.
// Needs `gh` authenticated with a token that can read the named pull requests and
// write commit statuses.
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const CONTEXT = "ci / gate";
const DEPENDS = /^[ \t]*Depends-on:[ \t]*catenahq\/([A-Za-z0-9._-]+)#(\d+)[ \t]*$/gim;

// The `Depends-on` references of a pull request body, deduplicated, in order.
export function parseDependsOn(body) {
  const seen = new Set();
  const out = [];
  for (const m of String(body ?? "").matchAll(DEPENDS)) {
    const ref = `catenahq/${m[1]}#${m[2]}`;
    if (seen.has(ref)) continue;
    seen.add(ref);
    out.push({ repo: `catenahq/${m[1]}`, number: Number(m[2]), ref });
  }
  return out;
}

// pr: { draft }, deps: [{ ref, merged }], appTests: success|failure|pending|none.
// Returns { state, description } for the commit status.
export function computeStatus({ pr, deps, appTests = "none" }) {
  if (pr.draft) return { state: "failure", description: "draft pull request" };
  if (appTests === "failure") return { state: "failure", description: "app-tests failed" };
  const open = deps.filter((d) => !d.merged).map((d) => d.ref);
  if (open.length) return { state: "pending", description: `waiting for ${open.join(", ")}` };
  if (appTests === "pending") return { state: "pending", description: "app-tests running" };
  return { state: "success", description: "no open dependency" };
}

function gh(args) {
  return execFileSync("gh", args, { encoding: "utf-8" });
}

function api(path) {
  return JSON.parse(gh(["api", path]));
}

function parseArgs(argv) {
  const opts = { appTests: "none", dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--repo") opts.repo = argv[++i];
    else if (a === "--pr") opts.pr = argv[++i];
    else if (a === "--sha") opts.sha = argv[++i];
    else if (a === "--app-tests") opts.appTests = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  if (!opts.repo || !opts.pr) throw new Error("--repo and --pr are required");
  if (!["success", "failure", "pending", "none"].includes(opts.appTests)) {
    throw new Error(`--app-tests: ${opts.appTests}`);
  }
  return opts;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const pr = api(`repos/${opts.repo}/pulls/${opts.pr}`);
  // A failed lookup of a dependency throws: it is unknown, never merged.
  const deps = parseDependsOn(pr.body).map((d) => ({
    ...d,
    merged: api(`repos/${d.repo}/pulls/${d.number}`).merged === true,
  }));
  const status = computeStatus({ pr: { draft: pr.draft === true }, deps, appTests: opts.appTests });
  const sha = opts.sha || pr.head.sha;
  console.log(`${CONTEXT} ${status.state} ${sha}: ${status.description}`);
  if (opts.dryRun) return;
  gh([
    "api", `repos/${opts.repo}/statuses/${sha}`,
    "-f", `state=${status.state}`,
    "-f", `context=${CONTEXT}`,
    "-f", `description=${status.description.slice(0, 140)}`,
  ]);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
