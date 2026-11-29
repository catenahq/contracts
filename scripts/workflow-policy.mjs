#!/usr/bin/env node
// The workflow policy of every catenahq repository: rules over the workflow
// files and lock a pull request changes, and the commit status `workflow
// policy` that reports them. README.md, "Workflow policy", gives the design.
//
//   node scripts/workflow-policy.mjs --repo <owner/name> --pr <number>
//        [--config scripts/workflow-policy.json] [--post]
//
// The pull request's files are read through the API as data, at the head
// commit: nothing of the pull request is checked out or executed. --post
// writes the status with the token in GH_TOKEN. Needs `npm ci --prefix
// scripts/ci` for the YAML parser.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const { parse } = createRequire(new URL("./ci/node_modules/yaml/package.json", import.meta.url))("./dist/index.js");

export const STATUS_CONTEXT = "workflow policy";
export const GATE_NAME = "ci / gate";
const LEVELS = { none: 0, read: 1, write: 2 };
const SHA = /^[0-9a-f]{40}$/;
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const LOCK = ".github/catenahq.lock";

// Paths whose change alters what CI executes.
export const EXECUTED = [
  /^\.github\/(actions|workflows)\//,
  /^\.github\/catenahq\.lock$/,
  /^scripts\//,
  /^ci\//,
  /^build\//,
  /(^|\/)(package-lock\.json|uv\.lock|go\.sum|Cargo\.lock|yarn\.lock|pnpm-lock\.yaml)$/,
];

const norm = (s) => String(s).replace(/\s+/g, " ").trim().toLowerCase();
const isMap = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const triggers = (on) => (typeof on === "string" ? [on] : Array.isArray(on) ? on : isMap(on) ? Object.keys(on) : []);

// Every `uses:` line of a file with its version comment, in file order.
function usesLines(text) {
  const out = [];
  text.split("\n").forEach((line, i) => {
    const m = line.match(/^\s*(?:-\s+)?uses:\s*['"]?([^\s'"#]+)['"]?\s*(?:#\s*(.*))?$/);
    if (m) out.push({ line: i + 1, ref: m[1], comment: (m[2] || "").trim() });
  });
  return out;
}

// The check name a job yields: a call of a reusable workflow is named
// "<job> / <called job>", so the caller's own name leads.
function jobNames(id, job) {
  const names = [id];
  if (typeof job.name === "string") names.push(job.name);
  return names;
}

function fileFindings(file, text, cfg, repo) {
  const found = [];
  const add = (rule, msg) => found.push({ file, rule, msg });
  let doc;
  try {
    doc = parse(text);
  } catch (e) {
    add("parse", `not valid YAML: ${e.message.split("\n")[0]}`);
    return { found, firstParty: [] };
  }
  if (!isMap(doc)) {
    add("parse", "not a mapping");
    return { found, firstParty: [] };
  }
  const jobs = isMap(doc.jobs) ? doc.jobs : {};
  const trig = triggers(doc.on ?? doc[true]);
  const prt = trig.includes("pull_request_target");
  const firstParty = [];

  for (const u of usesLines(text)) {
    if (u.ref.startsWith("./")) continue;
    const at = u.ref.lastIndexOf("@");
    const sha = at < 0 ? "" : u.ref.slice(at + 1);
    if (u.ref.startsWith("docker://") || !SHA.test(sha)) {
      add("pin", `line ${u.line}: ${u.ref} is not pinned by a 40-character SHA`);
      continue;
    }
    if (!/^v?\d[\w.+-]*/.test(u.comment) && !/^main\b/.test(u.comment))
      add("pin", `line ${u.line}: ${u.ref} has no version comment`);
    const owner = u.ref.split("/")[0].toLowerCase();
    if (owner === cfg.owner) firstParty.push({ repo: u.ref.split("/").slice(0, 2).join("/"), sha, line: u.line });
  }

  if (/^\s*secrets:\s*inherit\b/m.test(text)) add("secrets-inherit", "secrets: inherit passes every secret on");
  const allowedSecrets = new Set([...cfg.secrets, "GITHUB_TOKEN"]);
  for (const m of text.matchAll(/secrets\.([A-Za-z_][A-Za-z0-9_]*)/g))
    if (!allowedSecrets.has(m[1])) add("secret-name", `secret ${m[1]} is not in the allowlist`);
  for (const [id, job] of Object.entries(jobs))
    if (isMap(job) && isMap(job.secrets))
      for (const k of Object.keys(job.secrets))
        if (!allowedSecrets.has(k)) add("secret-name", `job ${id} passes secret ${k}, not in the allowlist`);

  const base = file.split("/").pop();
  for (const [id, job] of Object.entries(jobs)) {
    if (!isMap(job)) continue;
    const perms = job.permissions;
    if (perms === undefined) {
      add("permissions", `job ${id} has no permissions block`);
    } else if (!isMap(perms)) {
      add("permissions", `job ${id} sets permissions to ${JSON.stringify(perms)}; list each scope`);
    } else {
      const cap = cfg.permissions[`${base}:${id}`] ?? cfg.permissions["*"] ?? {};
      for (const [scope, level] of Object.entries(perms)) {
        const have = LEVELS[level];
        const max = LEVELS[cap[scope] ?? "none"];
        if (have === undefined) add("permissions", `job ${id} scope ${scope} has unknown level ${level}`);
        else if (have > max) add("permissions", `job ${id} scope ${scope}: ${level} exceeds the allowed ${cap[scope] ?? "none"}`);
      }
    }

    if (prt) {
      for (const [i, step] of (Array.isArray(job.steps) ? job.steps : []).entries()) {
        const uses = String(step.uses ?? "");
        const body = JSON.stringify(step);
        const checkout = /(^|\/)(actions\/checkout|checkout-sibling)\b/.test(uses) || uses.startsWith("./");
        if (checkout) add("pull-request-target", `job ${id} step ${i + 1} checks out or runs ${uses} on pull_request_target`);
        else if (/github\.(event\.pull_request\.head|head_ref)/.test(body))
          add("pull-request-target", `job ${id} step ${i + 1} reads the pull request head on pull_request_target`);
      }
      if (typeof job.uses === "string" && job.uses.startsWith("./"))
        add("pull-request-target", `job ${id} calls ${job.uses} from the pull request tree on pull_request_target`);
    }

    for (const n of jobNames(id, job)) {
      if (norm(n) === GATE_NAME) add("gate-name", `job ${id} yields the name ${GATE_NAME}`);
    }
    const calls = typeof job.uses === "string";
    const isThinCall = calls && base === "ci.yml" && /(^|\/)\.github\/workflows\/pr\.yml(@|$)/.test(job.uses);
    if (calls && jobNames(id, job).some((n) => norm(n) === "ci") && !isThinCall)
      add("gate-name", `job ${id} would yield ${GATE_NAME}; only the call of pr.yml in ci.yml may be named ci`);
    if (isThinCall && job.if !== undefined) add("gate-skipped", `job ${id} has an if: and can leave ${GATE_NAME} unreported`);
    if (isThinCall && job["continue-on-error"] !== undefined) add("gate-continue", `job ${id} sets continue-on-error`);
  }

  if (isMap(jobs.gate)) {
    const needs = Array.isArray(jobs.gate.needs) ? jobs.gate.needs : jobs.gate.needs ? [jobs.gate.needs] : [];
    for (const req of cfg.required) {
      if (!(req in jobs)) continue;
      if (!needs.includes(req)) add("gate-needs", `required job ${req} is not in gate's needs`);
      const j = jobs[req];
      if (isMap(j) && j["continue-on-error"] !== undefined) add("gate-continue", `required job ${req} sets continue-on-error`);
      if (isMap(j) && j.if !== undefined && !cfg.skipAllowed.includes(`${base}:${req}`)) add("gate-skipped", `required job ${req} has an if:`);
    }
    for (const req of cfg.required)
      if (!(req in jobs) && file.endsWith(cfg.gateFile)) add("gate-needs", `required job ${req} is missing from ${file}`);
  }
  return { found, firstParty };
}

// Pure core. files: [{path, text}] of the changed files that exist at the
// head; changed: every changed path; isMerged(repo, sha) answers whether sha
// is an ancestor of that repository's main.
export async function evaluate({ files, changed, cfg, isMerged }) {
  const findings = [];
  const refs = [];
  for (const f of files) {
    if (WORKFLOW.test(f.path)) {
      const r = fileFindings(f.path, f.text, cfg);
      findings.push(...r.found);
      for (const p of r.firstParty) refs.push({ file: f.path, ...p });
    } else if (f.path === LOCK) {
      f.text.split("\n").forEach((line, i) => {
        if (!line.trim() || line.startsWith("#")) return;
        const m = line.match(/^(\S+)\s+([0-9a-f]{40})(\s+#.*)?$/);
        if (!m) findings.push({ file: f.path, rule: "lock", msg: `line ${i + 1} is malformed` });
        else refs.push({ file: f.path, repo: m[1], sha: m[2], line: i + 1 });
      });
    }
  }
  for (const r of refs) {
    let merged;
    try {
      merged = await isMerged(r.repo, r.sha);
    } catch (e) {
      findings.push({ file: r.file, rule: "merged", msg: `line ${r.line}: ${r.repo}@${r.sha.slice(0, 12)} could not be checked: ${e.message}` });
      continue;
    }
    if (!merged) findings.push({ file: r.file, rule: "merged", msg: `line ${r.line}: ${r.repo}@${r.sha.slice(0, 12)} is not on main` });
  }
  const executed = changed.filter((p) => EXECUTED.some((re) => re.test(p)));
  return { findings, executed };
}

export function summary({ findings, executed }) {
  const lines = [];
  if (findings.length) {
    lines.push(`${findings.length} finding(s):`);
    for (const f of findings) lines.push(`- ${f.file} [${f.rule}] ${f.msg}`);
  } else lines.push("No findings.");
  if (executed.length) {
    lines.push("Executed paths changed:");
    for (const p of executed) lines.push(`- ${p}`);
  }
  return lines.join("\n");
}

const gh = (...args) => JSON.parse(execFileSync("gh", args, { encoding: "utf-8", maxBuffer: 1 << 28 }) || "null");

async function main() {
  const a = process.argv.slice(2);
  const opt = (n) => (a.includes(n) ? a[a.indexOf(n) + 1] : undefined);
  const repo = opt("--repo");
  const pr = opt("--pr");
  if (!repo || !pr) {
    console.error("usage: workflow-policy.mjs --repo <owner/name> --pr <number> [--config <file>] [--post]");
    process.exit(2);
  }
  const cfg = JSON.parse(
    readFileSync(opt("--config") ?? fileURLToPath(new URL("./workflow-policy.json", import.meta.url)), "utf-8"),
  );
  const info = gh("api", `repos/${repo}/pulls/${pr}`);
  const head = info.head.sha;
  const listed = gh("api", "--paginate", "--slurp", `repos/${repo}/pulls/${pr}/files?per_page=100`).flat();
  const changed = listed.flatMap((f) => [f.filename, f.previous_filename].filter(Boolean));
  const files = [];
  for (const f of listed) {
    if (f.status === "removed" || !(WORKFLOW.test(f.filename) || f.filename === LOCK)) continue;
    const c = gh("api", `repos/${repo}/contents/${f.filename}?ref=${head}`);
    files.push({ path: f.filename, text: Buffer.from(c.content, "base64").toString("utf-8") });
  }
  // A SHA is on main when the compare of sha...main shows main at or ahead of it.
  const isMerged = async (r, sha) => {
    const c = gh("api", `repos/${r}/compare/${sha}...main`);
    return c.status === "identical" || c.status === "ahead";
  };
  const result = await evaluate({ files, changed, cfg, isMerged });
  const text = summary(result);
  console.log(text);
  const ok = result.findings.length === 0;
  if (a.includes("--post")) {
    const description = ok ? "No findings" : `${result.findings.length} finding(s)`;
    execFileSync("gh", [
      "api", `repos/${repo}/statuses/${head}`,
      "-f", `state=${ok ? "success" : "failure"}`,
      "-f", `context=${STATUS_CONTEXT}`,
      "-f", `description=${description}`,
    ], { stdio: "inherit" });
  }
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
