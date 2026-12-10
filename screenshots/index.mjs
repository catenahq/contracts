// The panel screenshots of this folder, for a Vite build (Astro): the image of
// a page, language and theme.
//
//   import { screenshot } from "@catenahq/contracts/screenshots/index.mjs";
//   const apps = screenshot("apps", "en", "light");

const files = import.meta.glob("./*/*/*.webp", { eager: true, import: "default" });

export function screenshot(name, lang, theme) {
  const rel = `${lang}/${theme}/${name}.webp`;
  if (!(`./${rel}` in files)) {
    throw new Error(`screenshot ${rel} is missing from catenahq/contracts screenshots/`);
  }
  return files[`./${rel}`];
}
