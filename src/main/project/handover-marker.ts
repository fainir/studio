/**
 * The mark of a project handed over (#2405): a small file at the top of an editable export, and of a folder SiteOrigin Studio
 * has just unpacked from a project ZIP file. The first writable opening saves the project as it was delivered, pinned,
 * and removes the mark. No copy of the project (an export, Duplicate project) ever takes it along, and no saved
 * version holds it.
 *
 * The first attempt to save writes a digest of the project's documents and media into the mark: a later one calls the
 * project the original only while they are still those. History can't say so (Free up space drops its steps, and a
 * change made outside the app while it was closed has none).
 *
 * An automatic backup's ZIP file (#5898) holds the mark too, saying when the backup was made: unpacked, however that is
 * done, the project is saved as a copy recovered from that backup rather than as a handover.
 */
import { constants, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { atomicWrite, sha } from './fsutil';

export const HANDOVER_MARKER = '.siteorigin-handover';

const TEXT = 'SiteOrigin Studio saves this project as it was handed over, then removes this file, the first time it opens it.\n';
const BACKUP_TEXT =
  'SiteOrigin Studio saves this project as it was recovered from a backup, then removes this file, the first time it opens it.\n';

const textOf = (backup: string | null) => (backup ? `${BACKUP_TEXT}backup: ${backup}\n` : TEXT);

/**
 * Mark the project in `dir` as just delivered, or with `backup` (an ISO time) as the backup made then: a mark that came
 * with it, and what it noted, is replaced.
 */
export async function markHandover(dir: string, backup: string | null = null): Promise<void> {
  // A folder by the mark's name (a ZIP can hold one) is replaced too, rather than stopping the unpacking.
  await fs.rm(join(dir, HANDOVER_MARKER), { recursive: true, force: true });
  await atomicWrite(join(dir, HANDOVER_MARKER), textOf(backup), { replaceEntry: true });
}

/** Whether the project in `dir` is marked: by a plain file only, never a link or a folder of that name. Throws when that can't be told. */
export async function handoverMarked(dir: string): Promise<boolean> {
  return fs.lstat(join(dir, HANDOVER_MARKER)).then(
    (st) => st.isFile(),
    (e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') return false;
      throw e;
    }
  );
}

export async function clearHandoverMark(dir: string): Promise<void> {
  await fs.rm(join(dir, HANDOVER_MARKER), { force: true });
}

const BACKUP = /^backup: (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z)$/m;
/** More than any mark holds: a larger file by its name (a ZIP file can hold one) is no mark of a backup. */
const MARK_BYTES = 4096;

/**
 * What the mark in `dir` says: null when there is none, or what is there is no plain file of a mark's size. Checked on
 * the file as opened, never through a link, so one put in its place meanwhile is never read. Throws when
 * the mark is there and can't be read: a backup's is never taken for a handover's.
 */
async function readMark(dir: string): Promise<string | null> {
  const path = join(dir, HANDOVER_MARKER);
  if (!(await handoverMarked(dir))) return null;
  const file = await fs
    .open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
    .catch((e: NodeJS.ErrnoException) => {
      if (e.code === 'ENOENT' || e.code === 'ELOOP') return null;
      throw e;
    });
  if (!file) return null;
  try {
    if (!(await file.stat()).isFile()) return null;
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MARK_BYTES + 1), 0, MARK_BYTES + 1, 0);
    return bytesRead > MARK_BYTES ? null : buffer.toString('utf8', 0, bytesRead);
  } finally {
    await file.close();
  }
}

/** When the backup the project in `dir` was recovered from was made (ISO time), as its mark says; null for any other. */
export async function backupMarked(dir: string): Promise<string | null> {
  return backupIn(await readMark(dir));
}

function backupIn(text: string | null): string | null {
  const at = text && BACKUP.exec(text)?.[1];
  if (!at) return null;
  const time = new Date(at);
  // A day no month has (2026-02-31) is read as another: only a time that reads back as written is one.
  return !Number.isNaN(time.getTime()) && time.toISOString() === at ? at : null;
}

const STAMP = /^documents: ([a-f0-9]{64})$/m;

/**
 * Whether the project in `dir`, holding `contents` (each document with its text, each media file with the hash of its
 * bytes), is still as the first attempt to save it found it, noting them in the mark when this is the first. A mark
 * that can't take the note is removed, so no later attempt calls a project it cannot compare the original; this one
 * still may. A backup's stays: its version says which backup the project was opened from, which is so whatever has
 * changed since, so the next attempt still says it.
 */
export async function stampHandover(dir: string, contents: Iterable<readonly [string, string]>): Promise<boolean> {
  const digest = sha(JSON.stringify([...contents].sort(([a], [b]) => (a < b ? -1 : 1))));
  const path = join(dir, HANDOVER_MARKER);
  const mark = await readMark(dir);
  const noted = mark && STAMP.exec(mark)?.[1];
  if (noted) return noted === digest;
  const backup = backupIn(mark);
  // The mark is the app's own: a link in its place (a project can come with one) is replaced, never written through.
  await atomicWrite(path, `${textOf(backup)}documents: ${digest}\n`, { replaceEntry: true }).catch(() =>
    backup ? undefined : clearHandoverMark(dir)
  );
  return true;
}
