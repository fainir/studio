/**
 * Opening the installed Help's semantic data (#5804). It loads the scorer, so only the search thread and the author's
 * check may import it: everything that reads Help opens it through resources.ts.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { openHelpManifest, type HelpOpened } from '@shared/help-docs/package';
import { openHelpSemantic } from '@shared/help-docs/semantic';
import type { ShimmerScorer } from '@shared/help-search/shimmer/scorer';
import { helpFileReader } from './resources';

/** A scorer over the semantic data of the Help in `dir`, built for Studio `appVersion`. The caller releases it. */
export async function openInstalledHelpSemantic(dir: string, appVersion: string): Promise<HelpOpened<ShimmerScorer>> {
  const manifest = await openHelpManifest(helpFileReader(dir), appVersion);
  if (manifest.status !== 'ok') return manifest;
  return openHelpSemantic(manifest.value, async (file) => {
    try {
      return await readFile(join(dir, file));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw err;
    }
  });
}
