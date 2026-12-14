/**
 * What the author calls a project (#176), as Recent projects and the toolbar show it: a working copy's own name when
 * it has one (given when it was duplicated), otherwise the site's visitor-facing name, which it follows through every
 * rename (#31).
 */
import type { ProjectManifest, SiteDoc } from './types';
import { APP_NAME } from './app-name';
import { addressSlug, isDeviceName, slugify } from './routes';

/** The npm package name SiteOrigin Studio gives a project for its site's name (#2755): package.json's `name`, and its lockfile's. */
export const packageNameFor = (siteName: string): string => slugify(siteName) || 'website';

export function projectDisplayName(state: { manifest: Pick<ProjectManifest, 'workingCopyName'>; site: Pick<SiteDoc, 'name'> }): string {
  const own = state.manifest.workingCopyName;
  return (typeof own === 'string' && own.trim()) || state.site.name;
}

/**
 * The editor window's title (#811), which the Window menu, Mission Control and the taskbar show: the open project's
 * name before the app's, or the app's alone with no project open (Welcome).
 */
export function windowTitle(projectName: string | null): string {
  // The documents are read as they are on disk: a name edited into something else must never blank the editor.
  const name = typeof projectName === 'string' ? projectName.trim() : '';
  return name ? `${name} — ${APP_NAME}` : APP_NAME;
}

/** A project's own name as it is kept (#4144): its runs of white space made one space, and trimmed. Empty: none. */
export const ownProjectName = (name: string): string => name.replace(/\s+/g, ' ').trim();

/** The longest name a working copy takes. */
export const MAX_COPY_NAME = 80;

/** The folder a project gets when its name has nothing a folder name can keep ("🌸🌸", "..."). */
export const FALLBACK_FOLDER = 'website';

/**
 * The folder a project named `name` is made in, inside the folder chosen for it, as New project and Duplicate both show
 * and make it: the name as a page address spells it, so "日本語サイト" keeps its own words, cut to 60 characters at the
 * end of a word, and "Con" gets a suffix.
 */
export function projectFolderName(name: string): string {
  return projectFolder(name).folder;
}

/** The folder for `name` (see projectFolderName), and whether it is FALLBACK_FOLDER because nothing in the name could be kept. */
export function projectFolder(name: string): { folder: string; fallback: boolean } {
  const slug = addressSlug(name, { wholeWords: true });
  if (!slug) return { folder: FALLBACK_FOLDER, fallback: true };
  return { folder: isDeviceName(slug) ? `${slug}-site` : slug, fallback: false };
}

/** The most characters of the theme's name a redesigned copy's folder keeps, so the site's own name has the most room. */
const THEME_WORDS = 24;

/**
 * The folder suggested for a redesigned copy (#5929) of the site `siteName` on the theme `themeName`: the site's own
 * folder name and the theme's, "the-monday-loaf-foundation", with the number `copy` from the second one on
 * ("the-monday-loaf-foundation-2"). It is cut to fit a folder name at the site's words, never at what tells it apart.
 */
export function redesignFolderName(siteName: string, themeName: string, copy = 1): string {
  // Spelled again once cut, since a letter may be written another way where a word ends ("σ", "ς").
  const theme = addressSlug(
    Array.from(addressSlug(themeName, { wholeWords: true }))
      .slice(0, THEME_WORDS)
      .join('')
  );
  const tail = `-${theme || 'redesign'}${copy > 1 ? `-${copy}` : ''}`;
  let site = projectFolderName(siteName);
  while (site) {
    const folder = site + tail;
    if (isProjectFolderName(folder)) return folder;
    // Too long: without its last word, or without its last letter once it is down to one.
    const at = site.lastIndexOf('-');
    site = (at > 0 ? site.slice(0, at) : Array.from(site).slice(0, -1).join('')).replace(/-+$/, '');
  }
  return projectFolderName(FALLBACK_FOLDER + tail);
}

/** Whether `folder` is one folder's name as this app gives them: never a path, a hidden folder or a device's name. */
export const isProjectFolderName = (folder: string): boolean => projectFolderName(folder) === folder;

/** The name an export is saved under by default: `name` as a page address spells it, keeping non-Latin words, or `fallback` when nothing of it survives. */
export function exportBaseName(name: string, fallback: string = FALLBACK_FOLDER): string {
  const { folder, fallback: none } = projectFolder(name);
  return none ? fallback : folder;
}
