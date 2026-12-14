/**
 * Opening the installed Help's semantic data (#5804). It loads the scorer, so only the search thread and the author's
 * check may import it: everything that reads Help opens it through resources.ts.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openHelpManifest, openHelpPart, type HelpManifest, type HelpOpened } from '@shared/help-docs/package';
import { openHelpSemantic } from '@shared/help-docs/semantic';
import type { HelpCatalogue } from '@shared/help-docs/types';
import type { ShimmerScorer } from '@shared/help-search/shimmer/scorer';
import { helpFileReader } from './resources';

/** Reads the bytes of the file at a path. */
export type HelpBytesReader = (path: string) => Promise<Uint8Array>;

/** A scorer over the semantic data of the Help in `dir`, opened already as `help`. The caller releases it. */
export function openHelpSemanticFiles(
  dir: string,
  help: { manifest: HelpManifest; catalogue: HelpCatalogue },
  readBytes: HelpBytesReader = (path) => readFile(path)
): Promise<HelpOpened<ShimmerScorer>> {
  return openHelpSemantic(help.manifest, help.catalogue, async (file) => {
    try {
      return await readBytes(join(dir, file));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw err;
    }
  });
}

/** A scorer over the semantic data of the Help in `dir`, built for Studio `appVersion`. The caller releases it. */
export async function openInstalledHelpSemantic(dir: string, appVersion: string): Promise<HelpOpened<ShimmerScorer>> {
  const read = helpFileReader(dir);
  const manifest = await openHelpManifest(read, appVersion);
  if (manifest.status !== 'ok') return manifest;
  const catalogue = await openHelpPart(manifest.value, 'catalogue', read);
  if (catalogue.status !== 'ok') return catalogue;
  return openHelpSemanticFiles(dir, { manifest: manifest.value, catalogue: catalogue.value });
}
