/**
 * What Help's search thread searches with (#5808), over the files a build of the real Help writes: a question in a
 * person's own words finds its section, the semantic data loads once, for the first query that can use it, and data
 * that is missing, damaged, out of date or failing leaves the keyword results, with no second try.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { HELP_MANIFEST_FILE } from '@shared/help-docs/package';
import { searchHelp } from '@shared/help-docs/search';
import { HELP_SEMANTIC_FILES } from '@shared/help-docs/semantic';
import type { EditorLocale } from '@shared/i18n/locales';
import { loadHelpEngine } from '../../src/main/help/engine';
import { buildHelp, type HelpBuild } from '../../scripts/help-build';

const VERSION = '1.2.3';
const help = buildHelp(undefined, VERSION);
const scratch = mkdtempSync(join(tmpdir(), 'help-engine-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
afterEach(() => {
  vi.doUnmock('../../src/main/help/semantic');
  vi.resetModules();
});

let n = 0;
/** `build` written out as it is installed, its semantic files replaced by `assets`' where given (null leaves one out). */
function install(build: HelpBuild = help, assets: Record<string, Uint8Array | null> = {}): string {
  const dir = join(scratch, String(++n));
  const write = (file: string, data: string | Uint8Array) => {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), data);
  };
  for (const f of build.files) write(f.file, f.text);
  for (const f of build.assets) {
    const bytes = f.file in assets ? assets[f.file] : f.bytes;
    if (bytes) write(f.file, bytes);
  }
  return dir;
}

/** An engine over `dir`, with the semantic files it reads, in order. */
async function engineAt(dir: string) {
  const reads: string[] = [];
  const engine = await loadHelpEngine({ dir, appVersion: VERSION }, { readBytes: (path) => (reads.push(basename(path)), readFile(path)) });
  const search = (text: string, locale: EditorLocale = 'en') => engine.search({ text, locale });
  return { search, reads, refs: async (text: string) => (await search(text)).map((h) => h.ref) };
}

const keyword = (text: string, locale: EditorLocale = 'en') => searchHelp(help.bundle, { text, locale });
/** A question whose words no section has enough of, and the section that answers it. */
const ASKED = 'do my WordPress plugins still work afterwards';
const ANSWER = 'importing.wordpress#pictures';
const ALL = Object.values(HELP_SEMANTIC_FILES).map((f) => basename(f));

describe('searching the installed Help by meaning', () => {
  it('finds what keyword search misses, keeps exact names first, and finds nothing for an unrelated question', async () => {
    const { refs } = await engineAt(install());
    expect(keyword(ASKED)).toEqual([]);
    expect(await refs(ASKED)).toContain(ANSWER);
    expect(await refs('bring across my old blog')).toContain('importing.wordpress#existing-project');
    expect((await refs('Saved versions'))[0]).toBe('history.versions#saved-versions');
    expect(await refs('WXR')).toEqual(keyword('WXR').map((h) => h.ref));
    expect((await refs('can it read a .sql.gz from my host'))[0]).toBe('importing.wordpress#file-types');
    expect(await refs('recipe for banana bread')).toEqual([]);
  });

  it('adds nothing to a query in another language of the Latin script, which the model can’t read', async () => {
    const { search, reads } = await engineAt(install());
    for (const text of [
      'importer mon ancien blog depuis WordPress',
      'wo finde ich die gespeicherten Versionen',
      'cambiar los colores de mi sitio',
      'come posso pubblicare il mio sito'
    ])
      expect(await search(text), text).toEqual(keyword(text));
    expect(reads).toHaveLength(ALL.length);
  });

  it('loads the semantic data once, for the first query that can use it', async () => {
    const { search, reads } = await engineAt(install());
    for (const [text, locale] of [
      ['WXR', 'en'],
      ['.wpress', 'en'],
      ['استيراد موقع ووردبريس', 'ar'],
      ['导入 WordPress', 'zh-CN']
    ] as const)
      expect(await search(text, locale)).toEqual(keyword(text, locale));
    expect(reads).toEqual([]);
    // At once, and again: one load between them all, in any locale.
    const [first, again] = await Promise.all([search(ASKED), search(ASKED)]);
    expect(again).toEqual(first);
    expect(await search(ASKED, 'ar')).toEqual(first);
    expect([...reads].sort()).toEqual([...ALL].sort());
  });
});

describe('semantic data that can’t be used', () => {
  const damaged = (file: string) => {
    const bytes = help.assets.find((a) => a.file === file)!.bytes.slice();
    bytes[bytes.length - 1] ^= 1;
    return bytes;
  };

  it.each(
    Object.values(HELP_SEMANTIC_FILES).flatMap((file) => [
      [file, 'missing', null],
      [file, 'damaged', damaged(file)],
      [file, 'cut short', new Uint8Array(10)]
    ]) as Array<[string, string, Uint8Array | null]>
  )('with %s %s, gives the keyword results and never tries it again', async (file, _, bytes) => {
    const { search, reads } = await engineAt(install(help, { [file]: bytes }));
    for (const text of [ASKED, 'bring across my old blog', 'Saved versions', ASKED, 'import wordpress'])
      expect(await search(text), text).toEqual(keyword(text));
    expect([...reads].sort()).toEqual([...ALL].sort());
  });

  it('refuses postings compiled from other Help, with a manifest that describes them', async () => {
    const root = join(scratch, 'other-source');
    mkdirSync(join(root, 'en'), { recursive: true });
    writeFileSync(
      join(root, 'en', 'a.md'),
      '---\nid: other.article\ntitle: Other\nsummary: Other.\n---\n\nWordPress plugins still work.\n'
    );
    const other = buildHelp(root, VERSION);
    const { sectionsSha256, semantic } = other.manifest;
    const assets = Object.fromEntries(other.assets.map((a) => [a.file, a.bytes]));
    const dir = install(help, assets);
    writeFileSync(join(dir, HELP_MANIFEST_FILE), JSON.stringify({ ...help.manifest, sectionsSha256, semantic }));
    const { search } = await engineAt(dir);
    for (const text of [ASKED, 'bring across my old blog']) expect(await search(text)).toEqual(keyword(text));
  });

  it('gives it up after a search it fails, and answers that one by keyword too', async () => {
    vi.resetModules();
    const search = vi.fn(() => {
      throw new Error('damaged in memory');
    });
    const release = vi.fn();
    const openHelpSemanticFiles = vi.fn(async () => ({ status: 'ok', value: { sections: [ANSWER], search, release } }));
    vi.doMock('../../src/main/help/semantic', () => ({ openHelpSemanticFiles }));
    const { loadHelpEngine: load } = await import('../../src/main/help/engine');
    const engine = await load({ dir: install(), appVersion: VERSION });
    for (const text of ['import wordpress', ASKED]) expect(await engine.search({ text, locale: 'en' })).toEqual(keyword(text));
    expect(openHelpSemanticFiles).toHaveBeenCalledTimes(1);
    expect(search).toHaveBeenCalledTimes(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});
