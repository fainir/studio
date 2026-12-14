/**
 * Where the installed Studio Help is, and opening it (#5789). The main build writes it into `out/main/help/`
 * (scripts/help-build.ts), which is inside the app's own folder in every kind of run: the checkout in development and
 * `app.asar` once packaged, where Electron's `fs` reads it in the main process, its worker threads and utility
 * processes alike. So one place serves every run, and a worker is handed the folder rather than finding its own.
 *
 * Nothing here runs at startup or loads search: opening reads files only when asked, the content alone for a reader,
 * and checks each against the manifest (src/shared/help-docs/package.ts).
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  openHelpManifest,
  openHelpPackage,
  openHelpPart,
  type HelpManifest,
  type HelpOpened,
  type HelpPackageReader
} from '@shared/help-docs/package';
import type { HelpBundle, HelpContent } from '@shared/help-docs/types';

/** An installed Help: its folder, and the Studio version it must have been built for. */
export interface HelpResources {
  dir: string;
  appVersion: string;
}

/** Reads the text of the file at a path. */
export type HelpTextReader = (path: string) => Promise<string>;

const readUtf8: HelpTextReader = (path) => readFile(path, 'utf8');

/** The Help folder of the app whose folder is `appPath` (`app.getAppPath()`). */
export function helpResourceDir(appPath: string): string {
  return join(appPath, 'out', 'main', 'help');
}

/** Reads the files of the Help folder `dir`; a file that isn't there reads as null. */
export function helpFileReader(dir: string, readText: HelpTextReader = readUtf8): HelpPackageReader {
  return async (file) => {
    try {
      return await readText(join(dir, file));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') return null;
      throw err;
    }
  };
}

/** The manifest and the content of the Help in `dir`: all a reader needs, with no catalogue or keyword index read. */
export async function openHelpContent(
  dir: string,
  appVersion: string,
  readText?: HelpTextReader
): Promise<HelpOpened<{ manifest: HelpManifest; content: HelpContent }>> {
  const read = helpFileReader(dir, readText);
  const manifest = await openHelpManifest(read, appVersion);
  if (manifest.status !== 'ok') return manifest;
  const content = await openHelpPart(manifest.value, 'content', read);
  if (content.status !== 'ok') return content;
  return { status: 'ok', value: { manifest: manifest.value, content: content.value } };
}

/** The whole Help in `dir`, keyword index included, for search. */
export function openHelp(
  dir: string,
  appVersion: string,
  readText?: HelpTextReader
): Promise<HelpOpened<{ manifest: HelpManifest; bundle: HelpBundle }>> {
  return openHelpPackage(helpFileReader(dir, readText), appVersion);
}
