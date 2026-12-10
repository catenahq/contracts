#!/usr/bin/env node
// Checks that the Catena release app-tests runs on is at or above the app's
// floor, the requires_catena of its compose block (x-catena), and prints both.
//
//   node app-tests-release.mjs --compose <blueprints/<id>/docker-compose.yml> --release <ref>
//
// --release is the image reference of the newest release, repository:vX.Y.Z
// with or without @sha256:<digest>. An app with no requires_catena has no
// floor. A floor above the release, a requires_catena that is not X.Y.Z and a
// reference whose tag is not vX.Y.Z fail (README.md, "App-tests workflow").

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";

const BLOCK_KEY = "x-catena";
const FLOOR = /^(\d+)\.(\d+)\.(\d+)$/;
const RELEASE = /^v?(\d+)\.(\d+)\.(\d+)$/;

const fail = (msg) => {
  throw new Error(msg);
};

// The tag of an image reference: after the last colon of the name, when no
// slash follows it (a colon followed by a slash is a registry port).
export function tagOf(ref) {
  const name = String(ref).split("@")[0];
  const colon = name.lastIndexOf(":");
  return colon < 0 || name.slice(colon).includes("/") ? "" : name.slice(colon + 1);
}

const versionKey = (m) => m.slice(1, 4).map(Number);
const above = (a, b) => {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
};

// { release, floor } for the compose text and the release reference; floor is
// "" when the block names none.
export function checkRelease(composeText, ref) {
  const tag = tagOf(ref);
  const release = RELEASE.exec(tag);
  if (!release) fail(`${ref} names no vX.Y.Z release tag`);
  const block = parse(composeText)?.[BLOCK_KEY];
  const floor = block !== null && typeof block === "object" ? block.requires_catena : undefined;
  if (floor === undefined || floor === null || floor === "") return { release: tag, floor: "" };
  const want = FLOOR.exec(typeof floor === "string" ? floor : "");
  if (!want) fail(`${BLOCK_KEY}.requires_catena is ${JSON.stringify(floor)}, not X.Y.Z`);
  if (above(versionKey(want), versionKey(release))) {
    fail(`the app requires Catena ${floor} and the newest release is ${tag}`);
  }
  return { release: tag, floor };
}

function main(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!["--compose", "--release"].includes(argv[i]) || argv[i + 1] === undefined) {
      fail("usage: app-tests-release.mjs --compose <file> --release <ref>");
    }
    args[argv[i].slice(2)] = argv[i + 1];
  }
  if (!args.compose || !args.release) fail("usage: app-tests-release.mjs --compose <file> --release <ref>");
  let text;
  try {
    text = readFileSync(args.compose, "utf-8");
  } catch (e) {
    fail(`cannot read ${args.compose}: ${e.message}`);
  }
  const { release, floor } = checkRelease(text, args.release);
  console.log(`release ${release}, floor ${floor || "none"}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (e) {
    console.error(`::error::app-tests-release: ${e.message}`);
    process.exit(1);
  }
}
