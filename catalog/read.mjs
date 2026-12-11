// The app catalog, read from the sibling catena-templates checkout for a
// site build. See README.md in this folder.

import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const runs = new Map();

function shape(entry, root) {
  const logo = entry.logo;
  return {
    id: entry.id,
    categories: entry.categories,
    upstream_url: entry.upstream_url,
    en: { display_name: entry.en.display_name, summary: entry.en.summary },
    fr: { display_name: entry.fr.display_name, summary: entry.fr.summary },
    logo: logo && logo.file
      ? { file: isAbsolute(logo.file) ? logo.file : resolve(root, logo.file), notice: logo.notice }
      : null,
  };
}

async function load(root, timeoutMs) {
  const script = join(root, "build", "catalog.py");
  if (!existsSync(script)) throw new Error(`${script} does not exist`);
  const { stdout } = await run(
    "uv", ["run", "--project", root, "--locked", "python", script],
    { maxBuffer: 64 * 1024 * 1024, timeout: timeoutMs, killSignal: "SIGKILL" },
  );
  const doc = JSON.parse(stdout);
  if (!Array.isArray(doc.templates)) throw new Error("the catalog document has no templates list");
  return doc.templates.filter((t) => t.status !== "imported").map((t) => shape(t, root));
}

// The templates without status imported, in the document's order, or null
// after one warning when the catalog cannot be read or the run outlasts
// timeoutMs. One run per root.
export function readCatalog({
  templatesRoot = resolve(process.cwd(), "../catena-templates"),
  timeoutMs = 300000,
} = {}) {
  const root = resolve(templatesRoot);
  if (!runs.has(root)) {
    runs.set(root, load(root, timeoutMs).catch((err) => {
      const cause = err.killed ? `timed out after ${timeoutMs / 1000} s` : err.stderr?.trim() || err.message;
      console.warn(`catalog: not read from ${root}: ${cause}`);
      return null;
    }));
  }
  return runs.get(root);
}
