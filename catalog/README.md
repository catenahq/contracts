# catalog/

One reader of the app catalog for the sites (catenahq/website and
catenahq/docs). The catalog itself lives in catenahq/catena-templates; this
folder holds no app data.

## readCatalog

```js
import { readCatalog } from "@catenahq/contracts/catalog/read.mjs";
const apps = await readCatalog({ templatesRoot: "../catena-templates" });
```

- `templatesRoot` defaults to `../catena-templates` from the site's root (the
  working directory of the build).
- It runs `uv run --project <root> --locked python <root>/build/catalog.py`
  and reads the catalog document it prints.
- It returns the templates without `status: imported`, in the document's
  order, each as:

  ```
  {id, categories, upstream_url, en: {display_name, summary},
   fr: {display_name, summary}, logo: {file, notice} | null}
  ```

  `upstream_url` is the app project's own website. `logo.file` is an absolute
  path. `logo` is null for a template whose
  document entry has no logo.
- `timeoutMs` (default 300000) bounds the run: past it `uv` is killed with
  SIGKILL.
- On any failure (no sibling checkout, no `uv`, a failing exit, a timeout, a
  document that is not JSON) it prints one warning naming the cause and returns null.
  A site decides what to render without the catalog.
- One run per templates root and process: a second call returns the same
  promise.

## Logos

`logos.mjs` serves each app's logo file from a site, because `astro:assets`
cannot take a file outside the project. A site's
`src/pages/catalog-logos/[file].ts` is:

```js
export { getStaticPaths, GET } from "@catenahq/contracts/catalog/logos.mjs";
```

- `getStaticPaths()` returns one `{params: {file}, props: {path}}` per app
  with a logo, built on `readCatalog()`; none when the catalog cannot be read.
- `GET({props})` returns the file at `props.path` with `Content-Type`
  `image/png` for `.png`, `image/svg+xml` for `.svg`, else
  `application/octet-stream`.
- `logoName(app)` is the file name the logo is served under,
  `<id><extension>`, for the `/catalog-logos/` links.

## Types

`read.d.mts` holds `CatalogApp` and the `readCatalog` signature; `logos.d.mts`
holds the signatures of `logos.mjs`.

`catalog/read.test.mjs` and `catalog/logos.test.mjs` answer `uv` with a stub on
`PATH`; `npm test` runs them.
