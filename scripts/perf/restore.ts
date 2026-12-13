import { constants, cpSync, lstatSync, mkdirSync, readdirSync, realpathSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { STORE_FOLDER } from '../../src/main/runtime/tools-store';

/**
 * Keep projects and installs outside the checkout when timing a preview. SvelteKit looks for optional packages up
 * the tree: under the checkout it finds SiteOrigin Studio's TypeScript and writes route types for projects that have none.
 */
export function isolatedPerfDir(folder: string): string {
  const root = realpathSync(folder);
  const dir = join(root, '.tmp', 'perf');
  for (let at = dir; ; at = dirname(at)) {
    if (lstatSync(join(at, 'node_modules'), { throwIfNoEntry: false }))
      throw new Error(`The preview could pick up packages from ${at}. Use --isolated with a folder outside any project.`);
    if (dirname(at) === at) return dir;
  }
}

export const copy = (from: string, to: string) =>
  cpSync(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE, verbatimSymlinks: true });

/**
 * Chromium's profile lock links: they name the launch that holds the profile and go as its last processes end, which
 * can be while the profile is copied. They are never part of what a profile keeps from one launch to the next.
 */
const PROFILE_LOCKS = new Set(['SingletonLock', 'SingletonCookie', 'SingletonSocket']);

/** Put `from` in place of `to`'s contents, leaving the entries named in `keep` as they are; copies share blocks where the disk can. */
export function restore(from: string, to: string, keep: string[] = []) {
  mkdirSync(to, { recursive: true });
  for (const name of readdirSync(to)) if (!keep.includes(name)) rmSync(join(to, name), { recursive: true, force: true });
  for (const name of readdirSync(from)) if (!keep.includes(name) && !PROFILE_LOCKS.has(name)) copyPresent(join(from, name), join(to, name));
}

/** Copy `from` to `to`, unless it is gone since its folder was read. */
function copyPresent(from: string, to: string) {
  try {
    copy(from, to);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT' || lstatSync(from, { throwIfNoEntry: false })) throw e;
  }
}

/**
 * As restore, but a file already as it should be (the same bytes) is left in place, with its stat: the page kept from
 * the project's last opening (#1766) is checked against its files by their stats, and a project copied afresh each
 * iteration would never show it. Only what the last iteration changed is copied back.
 */
export function restoreChanged(from: string, to: string, keep: string[] = []) {
  mkdirSync(to, { recursive: true });
  const names = new Set(readdirSync(from).filter((n) => !keep.includes(n)));
  for (const name of readdirSync(to))
    if (!keep.includes(name) && !names.has(name)) rmSync(join(to, name), { recursive: true, force: true });
  for (const name of names) {
    restoreEntry(from, to, name);
  }
}

/** Keep the file in place only when its mode and contents still match. Never follow a link into another folder. */
function restoreEntry(from: string, to: string, name: string) {
  const [a, b] = [join(from, name), join(to, name)];
  const [sa, sb] = [lstatSync(a), lstatSync(b, { throwIfNoEntry: false })];
  if (sa.isDirectory() && sb?.isDirectory()) {
    restoreChanged(a, b);
    return;
  }
  if (sa.isFile() && sb?.isFile() && sa.size === sb.size && sa.mode === sb.mode && readFileSync(a).equals(readFileSync(b))) return;
  rmSync(b, { recursive: true, force: true });
  copy(a, b);
}

/**
 * The app keeps its website tools in the profile and projects link to them. Replacing the whole profile gave each
 * iteration a fresh copy of every native binary, losing the warm-up's hard links and, on macOS, paying for a new
 * system check on every load. Put the two stores back file by file, as we do for the project. Chromium and the rest
 * of the profile still get a fresh copy.
 */
export function restoreProfile(from: string, to: string) {
  const stores = [STORE_FOLDER, 'native-binaries'];
  restore(from, to, stores);
  for (const name of stores) {
    if (lstatSync(join(from, name), { throwIfNoEntry: false })) restoreEntry(from, to, name);
    else rmSync(join(to, name), { recursive: true, force: true });
  }
}
