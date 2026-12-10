import type { CatalogApp } from "./read.mjs";

export function logoName(app: CatalogApp): string;

export function getStaticPaths(): Promise<
  { params: { file: string }; props: { path: string } }[]
>;

export function GET(context: { props: { path: string } }): Promise<Response>;
