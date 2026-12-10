# brand/

Catena design tokens (colors, typography, spacing, breakpoints), their
Tailwind CSS theme, the Conthrax wordmark binary + the catena logo SVG.
Single source
of truth across every client-facing catena repo; consumers import
via the `@catenahq/contracts` npm dep.

Wordmark + logo binaries live here so the OTF / SVG cannot drift
between consumers. Consumers resolve them through their bundler
(Vite via Astro, webpack via Next, etc.): the bundler walks the
`@import` / `import` from `node_modules`, copies the binary into
the consumer's build output with a content hash, and rewrites the
URL. Browsers fetch the fingerprinted path from the consumer's
static server -- no runtime `node_modules` dependency.

## Layout

```
brand/
  tokens/
    colors.css       :root color palette (accent + neutrals + surfaces + status pairs)
    typography.css   font stacks, type scale, line heights, weights
    spacing.css      4px-grid spacing, radii, shadows, content widths
    all.css          single-import entry that pulls in the three above
  theme.css          Tailwind CSS v4 @theme mapping the tokens to utilities
  fonts.mjs          the Astro Fonts API entry that self-hosts Inter
  wordmark/
    conthrax.css     @font-face for "Conthrax", relative url() to assets/
  assets/
    logo.svg                catena wordmark / icon
    conthrax-semibold.otf   wordmark font binary
  test.js            standalone smoke test (run with `node brand/test.js`)
```

## Use in a catena app

In `package.json`, with this repo checked out beside the consumer:

```json
{
  "dependencies": {
    "@catenahq/contracts": "file:../contracts"
  }
}
```

In CSS:

```css
@import "@catenahq/contracts/brand/tokens/all.css";
@import "@catenahq/contracts/brand/wordmark/conthrax.css";  /* only if you render the wordmark */
```

In a Tailwind CSS v4 entry, after `@import "tailwindcss"`:

```css
@import "@catenahq/contracts/brand/theme.css";
```

It names the semantic utilities (`bg-page`, `text-heading`,
`text-muted`, `border-line`, `text-link`, `bg-primary`, ...) and the
`btn-primary` / `btn-secondary` / `btn-tertiary` pill buttons once, for
every site that styles with Tailwind.

Its sans and heading fonts are Inter, which the site self-hosts through
the Astro Fonts API with the shared entry in `fonts.mjs`:

```js
// astro.config.mjs
import { fontProviders } from "astro/config";
import { inter } from "@catenahq/contracts/brand/fonts.mjs";
export default defineConfig({ fonts: [inter(fontProviders)] /* ... */ });
```

and renders `<Font cssVariable="--font-inter" preload />` (from
`astro:assets`) in its `<head>`.

## Light and dark

The surface and link tokens switch to the dark scheme on an explicit
choice, `.dark` or `[data-theme="dark"]` on any ancestor, and fall back
to the OS preference only when the page carries neither that nor
`.light` / `[data-theme="light"]`. A site with a theme toggle sets one of
those on `<html>`; a site without one gets the OS scheme.

## Palette tiers

Three surfaces: `--catena-surface-bg` (the page tint),
`--catena-surface-card` and `--catena-surface-subtle`;
`--catena-surface-bg-muted` stays the muted band. `--catena-control` is the
edge of a form control and `--catena-focus` the focus ring.
`--catena-accent-soft` / `--catena-accent-ink` tint the accent (a badge uses
`bg-accent-soft` and `text-accent-ink`);
`--catena-<info|success|warning|danger>-bg` and `-ink` are the status pairs,
used as `bg-<status>-soft` and `text-<status>`. Dark values are set in
`.dark`, `[data-theme="dark"]` and the `prefers-color-scheme` block.

`test.js` parses both themes from `tokens/colors.css` and fails under these
floors. Measured ratios (light / dark):

| Pair | Floor | On bg (page) | On card | On subtle |
|------|-------|---------|---------|-----------|
| body text | 4.5 | 16.56 / 16.87 | 17.93 / 15.54 | 15.25 / 13.94 |
| muted text | 4.5 | 6.74 / 9.69 | 7.30 / 8.92 | 6.21 / 8.01 |
| link | 4.5 | 7.43 / 7.31 | 8.05 / 6.73 | 6.85 / 6.04 |
| control | 3 | 3.49 / 4.03 | 3.78 / 3.71 | 3.21 / 3.33 |
| focus | 3 | 5.76 / 7.31 | 6.24 / 6.73 | 5.30 / 6.04 |

| Pair | Floor | Light | Dark |
|------|-------|-------|------|
| info ink on info bg | 4.5 | 6.88 | 8.19 |
| success ink on success bg | 4.5 | 6.07 | 9.63 |
| warning ink on warning bg | 4.5 | 7.28 | 9.52 |
| danger ink on danger bg | 4.5 | 7.41 | 8.27 |
| accent ink on accent soft | 4.5 | 8.65 | 8.55 |
| white on primary | 4.5 | 6.24 | 6.24 |

## Assets

The logo SVG is consumable as a build-time asset import:

```js
import logoUrl from "@catenahq/contracts/brand/assets/logo.svg";
// logoUrl resolves to a fingerprinted path under the consumer's build output.
```

For browser-tab favicons, `scripts/sync-brand-assets.mjs` copies the
logo to the consumer's `public/favicon.svg`; each site runs it as its
`postinstall` (`node ../contracts/scripts/sync-brand-assets.mjs`).
Browsers fetch `/favicon.svg` from a fixed path, which is outside the
bundler's URL rewrite scope.

## Swap the accent color

`--catena-accent` is the swap point. Only these follow it: `--catena-primary-500`,
the light `--catena-focus` and the primary button (`bg-primary`). Fixed
values that do not follow it, so a fork overrides them with its own:

- the rest of the primary ramp, `--catena-primary-50` through `-900` except
  `-500` (the link, `bg-secondary` and `bg-accent` read it);
- `--catena-accent-soft` and `--catena-accent-ink`;
- the info pair, `--catena-info-bg` and `--catena-info-ink`;
- the dark `--catena-focus`.

The neutrals and the success, warning and danger pairs are fixed and stay
the same in a fork. Re-run `node brand/test.js` after an override: it holds
white on the accent, and the focus ring, to their floors.

## Add a token

- New color, semantic surface, status color: `tokens/colors.css`.
- New font, size, weight, line-height: `tokens/typography.css`.
- New spacing step, radius, shadow, max-width: `tokens/spacing.css`.

Naming: `--catena-<group>-<name>`. Keep t-shirt sizing
(`xs`/`sm`/`md`/`lg`/`xl`) for type scale + radii; numeric 4px-grid
scale for spacing. Question every new token before adding it -- this
file is consumed by every app, so churn here is expensive.

## Don't add

- Components (tokens + wordmark binary only).
- App-specific tokens (the Stripe blue for an upgrade button is the
  app's concern).
- App-specific SVGs (marketing illustrations, per-app icons) -- each
  app's `public/`. Only the catena wordmark + brand logo belong under
  `assets/`. Product screenshots live in `screenshots/`.
