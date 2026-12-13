/**
 * The installs from the theme catalogue this window asks for (catalogue-installs.ts), one set for every place that
 * offers them, including Downloads. Closing a view leaves its installs running in the main process.
 */
import { api, toast } from '../store';
import { createCatalogueInstalls, type CatalogueInstalls } from './catalogue-installs';
import type { AvailableTheme } from './settings-themes';

let installs: CatalogueInstalls | null = null;
export const catalogueInstalls = () => (installs ??= createCatalogueInstalls(api));

/**
 * Install `theme`'s newest release from the catalogue, in place of the older one installed when `update`, saying what
 * came of it once it is in place.
 */
export async function installFromCatalogue({ entry, release, update = false }: AvailableTheme & { update?: boolean }) {
  const r = await catalogueInstalls().install({
    theme: entry.id,
    name: entry.name,
    version: release.version,
    digest: release.digest,
    ...(update ? { update: true } : {})
  });
  if (r?.ok)
    toast(
      r.already
        ? `${r.name} ${r.version} was installed meanwhile, so nothing was downloaded.`
        : `${r.name} ${r.version} is ${update ? 'updated' : 'installed'}. You can use this theme offline.`,
      'info'
    );
}
