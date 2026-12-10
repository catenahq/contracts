export interface CatalogApp {
  id: string;
  categories: string[];
  en: { display_name: string; summary: string };
  fr: { display_name: string; summary: string };
  logo: { file: string; notice: string | null } | null;
}

export function readCatalog(options?: {
  templatesRoot?: string;
  timeoutMs?: number;
}): Promise<CatalogApp[] | null>;
