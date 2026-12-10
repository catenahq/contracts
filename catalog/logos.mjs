// The catalog app logos as a static Astro endpoint, for a site's
// src/pages/catalog-logos/[file].ts. See README.md in this folder.

import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { readCatalog } from "./read.mjs";

const types = { ".png": "image/png", ".svg": "image/svg+xml" };

// The file name an app's logo is served under, in /catalog-logos/.
export const logoName = (app) => `${app.id}${extname(app.logo.file)}`;

// One path per catalog app that has a logo; none when the catalog cannot be
// read.
export async function getStaticPaths() {
  return ((await readCatalog()) ?? [])
    .filter((app) => app.logo)
    .map((app) => ({ params: { file: logoName(app) }, props: { path: app.logo.file } }));
}

// The logo file with its content type.
export async function GET({ props }) {
  return new Response(await readFile(props.path), {
    headers: { "Content-Type": types[extname(props.path)] ?? "application/octet-stream" },
  });
}
