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
  {id, categories, en: {display_name, summary}, fr: {display_name, summary},
   logo: {file, notice} | null}
  ```

  `logo.file` is an absolute path. `logo` is null for a template whose
  document entry has no logo.
- `timeoutMs` (default 300000) bounds the run: past it `uv` is killed with
  SIGKILL.
- On any failure (no sibling checkout, no `uv`, a failing exit, a timeout, a
  document that is not JSON) it prints one warning naming the cause and returns null.
  A site decides what to render without the catalog.
- One run per templates root and process: a second call returns the same
  promise.

`catalog/read.test.mjs` answers `uv` with a stub on `PATH`; `npm test` runs it.
