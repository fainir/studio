/**
 * Fontsource families downloaded ahead of time, outside any project. Publish the complete family, its license
 * and a record of the exact package and file digests in one rename. A saved preview or import never goes online.
 */
import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { FONTSOURCE_ID_RE } from '@catalogue/font-library';
import { FONT_FAMILY_RE, FONT_WEIGHT_RE, isUnicodeRange } from '@shared/fonts';
import type { SavedFont } from '@shared/downloads';
import type { AcquiredFile, FamilyPlan } from './font-library';
import { eachAtMost, inBatches, sha } from './project/fsutil';
import { readRegularBytes } from './regular-file';

export const savedFontsDir = (userData: string) => join(userData, 'downloaded-fonts');
export const validFontId = (id: string) => id.length <= 128 && FONTSOURCE_ID_RE.test(id);

// A downloaded family must satisfy the library's limits again when read from disk.
export const FILE_MAX = 8_000_000;
export const FAMILY_MAX = 24_000_000;
/** Room for a Chinese, Japanese or Korean family, upright and italic. */
export const MAX_FILES = 256;
export const WOFF2_NAME = /^[a-z0-9][a-z0-9-]*\.woff2$/;
export const FONT_LICENSES = ['OFL-1.1', 'Apache-2.0'] as const;

const file = z.object({ bytes: z.int().positive().max(FILE_MAX), sha256: z.string().regex(/^[0-9a-f]{64}$/) });
const schema = z.object({
  id: z.string().refine(validFontId),
  family: z.string().regex(FONT_FAMILY_RE),
  category: z.enum(['sans-serif', 'serif', 'monospace', 'display', 'handwriting']).optional(),
  subsets: z.array(z.string().max(100)).max(64),
  package: z.string().regex(/^@fontsource(?:-variable)?\/[a-z0-9-]+@\d+\.\d+\.\d+$/),
  license: z.enum(FONT_LICENSES),
  notice: file,
  note: z.string().optional(),
  faces: z
    .array(
      file.extend({
        file: z.string().regex(WOFF2_NAME),
        style: z.enum(['normal', 'italic']),
        weight: z.string().regex(FONT_WEIGHT_RE),
        unicodeRange: z.string().refine(isUnicodeRange).optional()
      })
    )
    .min(1)
    .max(MAX_FILES)
});

const folder = (dir: string, id: string) => {
  if (!validFontId(id)) throw new Error('That is not a Fontsource font.');
  return join(dir, 'font-' + id);
};

const damaged = 'This font download is incomplete. Remove it in App settings under Downloads, then download it again.';

export async function savedFamily(dir: string, id: string) {
  const root = folder(dir, id);
  const parsed = schema.parse(JSON.parse((await readRegularBytes(join(root, 'family.json'), 1_000_000)).toString('utf8')));
  if (parsed.id !== id || !parsed.package.includes('/' + id + '@') || parsed.faces.reduce((n, f) => n + f.bytes, 0) > FAMILY_MAX)
    throw new Error(damaged);
  return parsed;
}

export async function savedFontFile(dir: string, id: string, f: z.infer<typeof file> & { file?: string }): Promise<Buffer> {
  const bytes = await readRegularBytes(join(folder(dir, id), f.file ?? 'LICENSE'), f.bytes).catch(() => null);
  if (!bytes || bytes.length !== f.bytes || sha(bytes) !== f.sha256) throw new Error(damaged);
  return bytes;
}

export async function saveFont(dir: string, plan: FamilyPlan, files: AcquiredFile[], signal: AbortSignal) {
  const dest = folder(dir, plan.id);
  const notice = Buffer.from(files[0].fontSource.notice);
  const details = (bytes: Buffer) => ({ bytes: bytes.length, sha256: sha(bytes) });
  const entry = schema.parse({
    ...plan,
    notice: details(notice),
    faces: plan.faces.map((f, i) => ({ ...f, ...details(files[i].bytes) }))
  });
  await fs.mkdir(dir, { recursive: true });
  const staging = await fs.mkdtemp(join(dir, '.saving-'));
  try {
    const write = (name: string, data: Buffer | string) => fs.writeFile(join(staging, name), data, { mode: 0o600, flag: 'wx', signal });
    await write('family.json', JSON.stringify(entry));
    await write('LICENSE', notice);
    await eachAtMost(
      4,
      entry.faces.map((face, i) => ({ face, i })),
      ({ face, i }) => write(face.file, files[i].bytes)
    );
    signal.throwIfAborted();
    await fs.rename(staging, dest);
  } catch (e) {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
}

export async function listSavedFonts(dir: string): Promise<SavedFont[]> {
  const names = await fs.readdir(dir, { withFileTypes: true }).catch((e: NodeJS.ErrnoException) => {
    if (e.code === 'ENOENT') return [];
    throw e;
  });
  const ids = names
    .filter((f) => f.isDirectory() && f.name.startsWith('font-'))
    .map((f) => f.name.slice(5))
    .filter(validFontId);
  const fonts = await inBatches(
    ids,
    async (id): Promise<SavedFont> => {
      try {
        const entry = await savedFamily(dir, id);
        // Listing a large library shouldn't read every font into memory. Check lengths here, hashes on every use.
        const root = folder(dir, id);
        await eachAtMost(4, [...entry.faces, { ...entry.notice, file: 'LICENSE' }], async (f) => {
          const info = await fs.lstat(join(root, f.file));
          if (!info.isFile() || info.size !== f.bytes) throw new Error(damaged);
        });
        const bytes = entry.faces.reduce((sum, face) => sum + face.bytes, entry.notice.bytes);
        return { id, family: entry.family, category: entry.category ?? 'other', subsets: entry.subsets, bytes };
      } catch {
        return { id, family: id, category: 'other', subsets: [], bytes: 0, damaged: true };
      }
    },
    4
  );
  return fonts.sort((a, b) => a.family.localeCompare(b.family));
}

export const removeSavedFont = (dir: string, id: string) => fs.rm(folder(dir, id), { recursive: true, force: true });
