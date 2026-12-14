/**
 * A project handed over (#2405): the editable export marks it, its first writable opening saves "Original handover",
 * pinned, and a pinned version can't be deleted until it is unpinned.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  promises as fsp,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStarterState } from '@catalogue/starters';
import { ORIGINAL_HANDOVER, ProjectSession, STARTING_VERSION } from '../../src/main/project/session';
import { RECOVERED_COPY } from '../../src/main/project/session-saved-versions';
import { backupMarked, HANDOVER_MARKER, markHandover, stampHandover } from '../../src/main/project/handover-marker';
import { copyProjectSource } from '../../src/main/export';
import { writeBackup } from '../../src/main/project/backup-archive';
import { readProjectZip, unpackProject } from '../../src/main/unzip';
import { VersionStore } from '../../src/main/project/versions';

const dirs: string[] = [];
const open: ProjectSession[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const s of open.splice(0)) await s.close().catch(() => undefined);
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'so-handover-')));
  dirs.push(dir);
  return dir;
};
async function session(dir: string) {
  const s = await ProjectSession.open(dir, 'test');
  open.push(s);
  return s;
}
/** A project as it arrives: its source alone (no `.siteorigin/`), marked. */
async function delivered(name = 'Handed Over') {
  const from = temp();
  const s = await ProjectSession.create(from, createStarterState('business', name, false));
  await s.close();
  const dir = temp();
  await copyProjectSource(from, dir);
  await markHandover(dir);
  return dir;
}
const rows = (s: ProjectSession) => s.versionsInfo().list.map((v) => ({ name: v.name, pinned: !!v.pinned, handover: !!v.handover }));
const marked = (dir: string) => existsSync(join(dir, HANDOVER_MARKER));

describe('the first opening of a project handed over', () => {
  it('saves a pinned "Original handover" once, and removes the mark', async () => {
    const dir = await delivered();
    const s = await session(dir);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(rows(s)).toEqual([{ name: ORIGINAL_HANDOVER, pinned: true, handover: true }]);
    expect(marked(dir)).toBe(false);
    await s.close();
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(false);
    expect(rows(again)).toEqual([{ name: ORIGINAL_HANDOVER, pinned: true, handover: true }]);
  });

  it('keeps the mark when saving fails, and tries again at the next opening', async () => {
    const dir = await delivered();
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    expect(await s.recordStartingVersion()).toBe(false);
    expect(marked(dir)).toBe(true);
    await s.close();
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(rows(again)).toEqual([{ name: ORIGINAL_HANDOVER, pinned: true, handover: true }]);
  });

  it('never calls a project edited after a failed attempt the original, even with History emptied', async () => {
    const dir = await delivered();
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    expect(await s.recordStartingVersion()).toBe(false);
    expect((await s.apply({ operations: [{ type: 'site.update', name: 'Changed' }] }, { label: 'Rename', source: 'user' })).ok).toBe(true);
    await s.close();
    // As Free up space leaves it: the change is there, and History has no step for it.
    rmSync(join(dir, '.siteorigin/history/history.json'));
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(rows(again)).toEqual([{ name: STARTING_VERSION, pinned: false, handover: false }]);
    expect(marked(dir)).toBe(false);
  });

  it('never calls a project whose media were replaced after a failed attempt the original', async () => {
    // The site's name names the picture, so a version of it holds the file.
    const dir = await delivered('brand.png');
    mkdirSync(join(dir, 'static/assets'), { recursive: true });
    writeFileSync(join(dir, 'static/assets/brand.png'), 'delivered');
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    expect(await s.recordStartingVersion()).toBe(false);
    await s.close();
    // The same size and time as what was delivered: only its bytes differ.
    const { atime, mtime } = statSync(join(dir, 'static/assets/brand.png'));
    writeFileSync(join(dir, 'static/assets/brand.png'), 'replaced!');
    utimesSync(join(dir, 'static/assets/brand.png'), atime, mtime);
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(rows(again)).toEqual([{ name: STARTING_VERSION, pinned: false, handover: false }]);
  });

  it('still calls it the original when the same media are put back with another time', async () => {
    const dir = await delivered('brand.png');
    mkdirSync(join(dir, 'static/assets'), { recursive: true });
    writeFileSync(join(dir, 'static/assets/brand.png'), 'delivered');
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    expect(await s.recordStartingVersion()).toBe(false);
    await s.close();
    utimesSync(join(dir, 'static/assets/brand.png'), new Date(0), new Date(0));
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(rows(again)).toEqual([{ name: ORIGINAL_HANDOVER, pinned: true, handover: true }]);
  });

  it('never calls a project changed since it arrived the original', async () => {
    const dir = await delivered();
    const s = await session(dir);
    expect((await s.apply({ operations: [{ type: 'site.update', name: 'Changed' }] }, { label: 'Rename', source: 'user' })).ok).toBe(true);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(rows(s)).toEqual([{ name: STARTING_VERSION, pinned: false, handover: false }]);
    expect(marked(dir)).toBe(false);
  });

  it('removes a mark found beside a list of versions', async () => {
    const dir = await delivered();
    const s = await session(dir);
    await s.recordStartingVersion();
    await markHandover(dir);
    expect(await s.recordStartingVersion()).toBe(false);
    expect(marked(dir)).toBe(false);
  });

  it('copies of the project never take the mark along', async () => {
    const dir = await delivered();
    for (const keepPrivate of [false, true]) {
      const copy = temp();
      await copyProjectSource(dir, copy, { keepPrivate });
      expect(marked(copy)).toBe(false);
    }
  });

  it('replaces a folder that came by the mark’s name', async () => {
    const dir = temp();
    mkdirSync(join(dir, HANDOVER_MARKER, 'inside'), { recursive: true });
    await markHandover(dir);
    expect(statSync(join(dir, HANDOVER_MARKER)).isFile()).toBe(true);
  });

  it('starts a delivery’s mark afresh, forgetting what one that came with it noted', async () => {
    const dir = await delivered();
    writeFileSync(join(dir, HANDOVER_MARKER), `documents: ${'0'.repeat(64)}\n`);
    await markHandover(dir);
    const s = await session(dir);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(rows(s)).toEqual([{ name: ORIGINAL_HANDOVER, pinned: true, handover: true }]);
  });
});

describe('the first opening of a project recovered from an automatic backup (#5898)', () => {
  /** A backup of a project with a pinned version of its own, made and then opened as File › Open Project opens it. */
  async function recovered() {
    const from = temp();
    const s = await ProjectSession.create(from, createStarterState('business', 'Backed Up', false));
    open.push(s);
    const approved = await s.saveVersion('Approved');
    await s.pinVersion(approved.id!, true);
    const folder = temp();
    const before = Date.now();
    await writeBackup({
      folder,
      name: 'backed-up.zip',
      scratch: temp(),
      capture: (dest) => copyProjectSource(from, dest, { keepPrivate: true })
    });
    const after = Date.now();
    expect(marked(from)).toBe(false);
    const zip = join(folder, readdirSync(folder)[0]!);
    const read = await readProjectZip(zip);
    if (read.kind !== 'project') throw new Error('not a project ZIP');
    return { dir: await unpackProject(zip, read, temp(), 'backed-up', { handover: true }), before, after };
  }
  const list = (s: ProjectSession) => s.versionsInfo().list;

  it('saves one pinned "Recovered copy" saying when the backup was made, and none of the original’s versions', async () => {
    const { dir, before, after } = await recovered();
    const made = await backupMarked(dir);
    expect(Date.parse(made!)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(made!)).toBeLessThanOrEqual(after);
    const s = await session(dir);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(list(s)).toHaveLength(1);
    expect(list(s)[0]).toMatchObject({ name: 'Recovered copy', pinned: true, recovered: made });
    expect(list(s)[0]!.handover).toBeUndefined();
    expect(marked(dir)).toBe(false);
    await s.close();
    // Kept in the project's own list.
    expect(list(await session(dir))).toMatchObject([{ name: RECOVERED_COPY, recovered: made }]);
  });

  it('still knows it is a backup when the first attempt to save it failed', async () => {
    const { dir } = await recovered();
    const made = await backupMarked(dir);
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    expect(await s.recordStartingVersion()).toBe(false);
    expect(readFileSync(join(dir, HANDOVER_MARKER), 'utf8')).toMatch(/^documents: /m);
    await s.close();
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(list(again)).toMatchObject([{ name: RECOVERED_COPY, pinned: true, recovered: made }]);
  });

  it('says it can’t try again when its mark could not be stamped, and never calls a later state the copy', async () => {
    const { dir } = await recovered();
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    const rename = fsp.rename.bind(fsp);
    const refused = vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      if (String(to).endsWith(HANDOVER_MARKER)) throw Object.assign(new Error('full'), { code: 'ENOSPC' });
      return rename(from, to);
    });
    expect(await s.recordStartingVersion()).toBe(false);
    refused.mockRestore();
    expect(marked(dir)).toBe(false);
    const said = s.recoveryNotes.join(' ');
    expect(said).toContain('opened from a backup, could not be saved');
    expect(said).toContain('can’t try again in this copy. Keep the backup ZIP file');
    expect(said).not.toContain('tries again');
    await s.close();
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(list(again)).toMatchObject([{ name: STARTING_VERSION }]);
    expect(list(again)[0]!.recovered).toBeUndefined();
  });

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'is never taken for a handover while its mark can’t be read',
    async () => {
      const { dir } = await recovered();
      const made = await backupMarked(dir);
      const s = await session(dir);
      chmodSync(join(dir, HANDOVER_MARKER), 0o000);
      await expect(backupMarked(dir)).rejects.toThrow(/EACCES/);
      expect(await s.recordStartingVersion()).toBe(false);
      expect(list(s)).toEqual([]);
      await s.close();
      chmodSync(join(dir, HANDOVER_MARKER), 0o600);
      const again = await session(dir);
      expect(await again.recordStartingVersion()).toBe(true);
      expect(list(again)).toMatchObject([{ name: 'Recovered copy', recovered: made }]);
    }
  );

  it.each(['EIO', 'ENOENT'])('is left for the next attempt when its mark goes out of reach part way (%s)', async (code) => {
    const { dir } = await recovered();
    const made = await backupMarked(dir);
    const s = await session(dir);
    const lstat = fsp.lstat.bind(fsp);
    let looks = 0;
    // The first look finds it; the next one fails, as a share that drops or a sync client replacing it does.
    const spy = vi.spyOn(fsp, 'lstat').mockImplementation((async (path: string, ...rest: []) => {
      if (String(path).endsWith(HANDOVER_MARKER) && ++looks === 2) throw Object.assign(new Error(code), { code });
      return lstat(path, ...rest);
    }) as typeof fsp.lstat);
    expect(await s.recordStartingVersion()).toBe(false);
    spy.mockRestore();
    expect(list(s)).toEqual([]);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(list(s)).toMatchObject([{ name: 'Recovered copy', recovered: made }]);
  });

  it('is never a copy edited outside the app after a first attempt failed', async () => {
    const { dir } = await recovered();
    const s = await session(dir);
    vi.spyOn(VersionStore.prototype, 'add').mockRejectedValueOnce(new Error('The disk is full.'));
    expect(await s.recordStartingVersion()).toBe(false);
    expect(s.recoveryNotes.join(' ')).toContain('tries again at the next opening, as long as nothing has been changed by then.');
    await s.close();
    const file = join(dir, 'siteorigin/site.json');
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), name: 'Edited outside' }, null, 2));
    const again = await session(dir);
    expect(await again.recordStartingVersion()).toBe(true);
    expect(list(again)).toMatchObject([{ name: STARTING_VERSION }]);
    expect(marked(dir)).toBe(false);
  });

  it('says which backup a copy edited outside the app before its first opening came from', async () => {
    const { dir } = await recovered();
    const made = await backupMarked(dir);
    const file = join(dir, 'siteorigin/site.json');
    const site = JSON.parse(readFileSync(file, 'utf8'));
    writeFileSync(file, JSON.stringify({ ...site, name: 'Edited outside' }, null, 2));
    const s = await session(dir);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(list(s)).toMatchObject([{ name: 'Recovered copy', recovered: made }]);
  });

  it('never reads a mark larger than any mark, or through a link, in stamping it', async () => {
    const dir = temp();
    const digest = '0'.repeat(64);
    const large = `documents: ${digest}\n${'x'.repeat(5000)}`;
    // Read, its digest would not match, and this would be false.
    writeFileSync(join(dir, HANDOVER_MARKER), large);
    expect(await stampHandover(dir, [])).toEqual({ original: true, backup: null, again: true });
    expect(statSync(join(dir, HANDOVER_MARKER)).size).toBeLessThan(4096);
    if (process.platform === 'win32') return;
    const elsewhere = join(temp(), 'elsewhere');
    writeFileSync(elsewhere, `backup: 2026-12-14T00:00:00.000Z\ndocuments: ${digest}\n`);
    rmSync(join(dir, HANDOVER_MARKER));
    symlinkSync(elsewhere, join(dir, HANDOVER_MARKER));
    expect(await backupMarked(dir)).toBeNull();
    expect(await stampHandover(dir, [])).toEqual({ original: true, backup: null, again: true });
  });

  it('calls one changed before it could be saved neither', async () => {
    const { dir } = await recovered();
    const s = await session(dir);
    expect((await s.apply({ operations: [{ type: 'site.update', name: 'Changed' }] }, { label: 'Rename', source: 'user' })).ok).toBe(true);
    expect(await s.recordStartingVersion()).toBe(true);
    expect(list(s).map((v) => [v.name, v.pinned, v.recovered])).toEqual([[STARTING_VERSION, undefined, undefined]]);
  });

  it('takes no time from a mark that gives none that can be read', async () => {
    const dir = temp();
    expect(await backupMarked(dir)).toBeNull();
    for (const text of [
      '',
      'backup: yesterday\n',
      'backup: 2026-99-99T00:00:00.000Z\n',
      'backup: 2026-02-31T00:00:00.000Z\n',
      `backup: 2026-12-14T00:00:00.000Z\n${'x'.repeat(5000)}`
    ]) {
      writeFileSync(join(dir, HANDOVER_MARKER), text);
      expect(await backupMarked(dir)).toBeNull();
    }
  });
});

describe('a pinned version', () => {
  it('is refused deletion until it is unpinned', async () => {
    const dir = await delivered();
    const s = await session(dir);
    await s.recordStartingVersion();
    const [{ id }] = s.versionsInfo().list;
    expect(await s.deleteVersion(id)).toEqual({ ok: false, message: 'That version is pinned. Unpin it before deleting it.' });
    expect(s.versionsInfo().list).toHaveLength(1);
    expect(await s.pinVersion(id, false)).toEqual({ ok: true });
    expect(s.versionsInfo().list[0].pinned).toBeUndefined();
    expect((await s.deleteVersion(id)).ok).toBe(true);
    expect(s.versionsInfo().list).toEqual([]);
  });

  it('can be any saved version, and stays pinned across reopening and renaming', async () => {
    const dir = temp();
    const s = await ProjectSession.create(dir, createStarterState('business', 'Pins', false));
    open.push(s);
    const saved = await s.saveVersion('Approved');
    expect(await s.pinVersion(saved.id!, true)).toEqual({ ok: true });
    expect((await s.renameVersion(saved.id!, 'Approved by client')).ok).toBe(true);
    await s.close();
    const again = await session(dir);
    expect(again.versionsInfo().list).toMatchObject([{ name: 'Approved by client', pinned: true }]);
    expect((await again.deleteVersion(saved.id!)).ok).toBe(false);
  });

  it('is not there to pin once it is gone', async () => {
    const dir = temp();
    const s = await ProjectSession.create(dir, createStarterState('business', 'Pins', false));
    open.push(s);
    expect(await s.pinVersion('vgone123', true)).toEqual({ ok: false, message: 'That saved version is no longer there.' });
  });
});
