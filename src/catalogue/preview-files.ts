/** A theme installation includes everything needed to build a site. Its extra pictures are for browsing designs. */
import type { CatalogueFile } from './catalogue-index';
import { installedKitCovers, type InstalledCoverKit } from './kit-covers';
import type { ThemeCatalogueView } from './theme-catalogue';

/**
 * Only what the gallery can actually show for this installed release. Skip first screens carried by the pack,
 * count each picture once across pages, devices and styles, and never save a different release's pictures for it.
 */
export function previewFiles(
  theme: { id: string; digest?: string; siteKits?: readonly InstalledCoverKit[]; styleVariations?: readonly { id: string }[] },
  view: Pick<ThemeCatalogueView, 'themes'> | null
): CatalogueFile[] {
  const offers = view?.themes.find((t) => t.id === theme.id)?.releases.find((r) => r.digest === theme.digest)?.offers;
  if (!offers) return [];
  const wanted = new Set<string>();
  const variations = [undefined, ...(theme.styleVariations ?? []).map((v) => v.id)];
  for (const kit of theme.siteKits ?? []) {
    for (const variation of variations) {
      const pages = installedKitCovers(offers, kit, variation, { pack: theme.id, exact: true });
      for (const page of pages)
        for (const shot of [page.desktop, page.phone, page.full?.desktop, page.full?.phone])
          if (shot && 'sha256' in shot.source) wanted.add(shot.source.sha256);
    }
  }
  // The size picked by a card or a stage can change with a window resize or a move to a different display.
  const files = new Map<string, CatalogueFile>();
  for (const picture of [...offers.covers, ...(offers.renders ?? [])]) {
    if (!wanted.has(picture.sha256)) continue;
    for (const file of [picture, ...(picture.sizes ?? [])]) files.set(file.sha256, file);
  }
  return [...files.values()];
}
