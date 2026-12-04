// gate-status.mjs: the Depends-on parser and the status choice. Run with
// `node scripts/gate-status.test.mjs`.
import { strict as assert } from "node:assert";
import { computeStatus, parseDependsOn } from "./gate-status.mjs";

const body = [
  "Text",
  "Depends-on: catenahq/ops#12",
  "depends-on: catenahq/catena-ce#3 ",
  "Depends-on: catenahq/ops#12",
  "Depends-on: other/ops#9",
  "see Depends-on: catenahq/ops#99 inline",
].join("\n");
assert.deepEqual(
  parseDependsOn(body).map((d) => d.ref),
  ["catenahq/ops#12", "catenahq/catena-ce#3"],
);
assert.deepEqual(parseDependsOn(null), []);

const pr = { draft: false };
const merged = { ref: "catenahq/ops#1", merged: true };
const open = { ref: "catenahq/ops#2", merged: false };

assert.deepEqual(computeStatus({ pr, deps: [] }), { state: "success", description: "no open dependency" });
assert.deepEqual(computeStatus({ pr, deps: [merged] }).state, "success");
assert.deepEqual(computeStatus({ pr, deps: [merged, open] }), {
  state: "pending",
  description: "waiting for catenahq/ops#2",
});
assert.equal(computeStatus({ pr: { draft: true }, deps: [] }).state, "failure");
assert.equal(computeStatus({ pr, deps: [], appTests: "failure" }).state, "failure");
assert.equal(computeStatus({ pr, deps: [open], appTests: "failure" }).state, "failure");
assert.equal(computeStatus({ pr, deps: [], appTests: "pending" }).state, "pending");
assert.equal(computeStatus({ pr, deps: [], appTests: "success" }).state, "success");

console.log("gate-status tests passed");
