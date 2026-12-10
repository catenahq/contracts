# screenshots/

Panel screenshots that catenahq/website and catenahq/docs both show. One
folder, one list of pages, one image per page, language and theme.

## Layout

```
screenshots/
  pages.json      the viewport, the variants and the list of pages
  index.mjs       screenshot(name, lang, theme) for a Vite build
  <lang>/<theme>/<name>.webp
```

## pages.json

```json
{
  "viewport": {"width": 1920, "height": 1080, "deviceScaleFactor": 1},
  "variants": {"lang": ["en", "fr"], "theme": ["light", "dark"]},
  "pages": [
    {"name": "apps", "path": "/apps", "edition": "community", "fullPage": false, "hide": []}
  ]
}
```

- `name` is the image name: lowercase letters, digits and hyphens.
- `path` is the panel page captured.
- `edition` is `community` or `business`: the host the page is captured on.
- `fullPage: true` captures the whole page and keeps the 1920 px width.
- `hide` lists CSS selectors hidden during capture.
- Every page has one image per language and theme, so four files, each
  1920 px wide.

The test bench in catenahq/ops writes pages.json and the images: its page
list is ops `automation/test_bench/orchestrator/screenshot_pages.json`, and
the procedure is ops `internal_docs/tools/runbooks/panel-screenshots.md`.

## Use

```js
import { screenshot } from "@catenahq/contracts/screenshots/index.mjs";
const apps = screenshot("apps", "en", "light");
```

`screenshot()` returns the bundler's default export of the image. Under
Astro that is an `ImageMetadata` object: pass it to `<Image src={apps} />`,
or use `apps.src` for a plain URL.

`index.mjs` reads the images with `import.meta.glob`, so it needs Vite
(Astro). An image that does not exist throws an `Error` naming
`<lang>/<theme>/<name>.webp`, so a site that names a missing image fails its
build with that sentence.

## Check

`node scripts/check-screenshots.mjs` fails when a listed page lacks one of its
files, when a file is not listed (an image outside `<lang>/<theme>/`, or a
top-level file other than `pages.json`, `index.mjs` and `README.md`), or when an image is not 1920 px wide. It
passes on an empty `pages` list, and `npm test` runs it with its test
`scripts/check-screenshots.test.mjs`.
