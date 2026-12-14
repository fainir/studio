/**
 * Studio Help compiled and searched (#5785): the catalogue, content and keyword index built from checked articles, the
 * section reader, and keyword ranking with exact labels, aliases, file names, misspellings, locales and the ten-result
 * limit.
 */
import { describe, expect, it } from 'vitest';
import { compileHelp } from '@shared/help-docs/bundle';
import { readHelpCorpus, type HelpSourceFile } from '@shared/help-docs/corpus';
import { readHelpSection } from '@shared/help-docs/reader';
import { excerpt, searchHelp, withinOneEdit } from '@shared/help-docs/search';
import { stemHelpWord, tokenizeHelpText } from '@shared/help-docs/tokenize';
import type { HelpBundle } from '@shared/help-docs/types';
import type { EditorLocale } from '@shared/i18n/locales';
import WORDPRESS from './fixtures/help-docs/wordpress.md?raw';
import VERSIONS from './fixtures/help-docs/versions.md?raw';
import BACKUPS from './fixtures/help-docs/backups.md?raw';
import PICTURES from './fixtures/help-docs/pictures.md?raw';

const doc = (meta: Record<string, string>, body: string) =>
  `---\n${Object.entries(meta)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n\n${body}`;

const GALLERY = doc(
  { id: 'design.gallery', title: 'Gallery layouts', summary: 'Lay out a gallery.' },
  'Pictures, pictures and more pictures fill a gallery: line pictures up in rows.'
);

/** The Arabic translation of the WordPress article: its opening and existing-project section, not new-project. */
const WORDPRESS_AR = doc(
  { id: 'importing.wordpress', title: 'استيراد موقع ووردبريس', summary: 'انقل صفحات موقع ووردبريس إلى Studio.' },
  'يقرأ Studio ملف تصدير WXR من ووردبريس، مع مُحتوى الصفحات.\n\n## الاستيراد إلى هذا المشروع {#existing-project}\n\nيضيف الاستيراد إلى ما هو موجود.'
);
const WORDPRESS_ZH = doc(
  { id: 'importing.wordpress', title: '导入 WordPress 网站', summary: '把 WordPress 网站带进 Studio。' },
  '## 导入到这个项目 {#existing-project}\n\n把文件导入项目，现有内容保持不变。'
);

const FILES: HelpSourceFile[] = [
  { path: 'en/importing/wordpress.md', source: WORDPRESS },
  { path: 'en/history/versions.md', source: VERSIONS },
  { path: 'en/importing/backups.md', source: BACKUPS },
  { path: 'en/media/pictures.md', source: PICTURES },
  { path: 'en/design/gallery.md', source: GALLERY },
  { path: 'ar/importing/wordpress.md', source: WORDPRESS_AR },
  { path: 'zh-CN/importing/wordpress.md', source: WORDPRESS_ZH }
];

function compile(files: HelpSourceFile[]): HelpBundle {
  const corpus = readHelpCorpus(files);
  expect(corpus.problems).toEqual([]);
  return compileHelp(corpus);
}

const BUNDLE = compile(FILES);
const refs = (text: string, locale: EditorLocale = 'en', bundle = BUNDLE) => searchHelp(bundle, { text, locale }).map((h) => h.ref);

describe('compiling Help', () => {
  it('lists every section in reading order, and each locale only with the words it has', () => {
    expect(BUNDLE.catalogue.sections.map((s) => s.ref)).toEqual([
      'design.gallery',
      'history.versions',
      'history.versions#restore',
      'history.versions#branch',
      'history.versions#new-chat',
      'importing.backups#plugin-files',
      'importing.backups#database-text',
      'importing.wordpress',
      'importing.wordpress#new-project',
      'importing.wordpress#existing-project',
      'media.pictures',
      'media.pictures#crop'
    ]);
    expect(BUNDLE.catalogue.sections[2]).toEqual({ ref: 'history.versions#restore', article: 'history.versions', anchor: 'restore' });
    expect(BUNDLE.content.locales.map((l) => l.locale)).toEqual(['en', 'ar', 'zh-CN']);
    const ar = BUNDLE.content.locales[1].articles;
    expect(ar.map((a) => [a.id, a.sections.map((s) => s.ref)])).toEqual([
      ['importing.wordpress', ['importing.wordpress', 'importing.wordpress#existing-project']]
    ]);
    // Every posting names a document the index has, and every document a section the catalogue has.
    const known = new Set(BUNDLE.catalogue.sections.map((s) => s.ref));
    expect(BUNDLE.index.docs.every((d) => known.has(d.ref))).toBe(true);
    for (const list of [...BUNDLE.index.postings, ...BUNDLE.index.labelDocs])
      for (let i = 0; i < list.length; i += BUNDLE.index.postings.includes(list) ? 2 : 1) expect(BUNDLE.index.docs[list[i]]).toBeDefined();
    // Every written form points at its own stem, and the lists are in code-unit order.
    const { forms, formTerms, terms, labels } = BUNDLE.index;
    expect(forms.length).toBeGreaterThan(0);
    expect(forms.map((f, i) => terms[formTerms[i]])).toEqual(forms.map((f) => stemHelpWord(f)));
    for (const list of [terms, forms, labels]) expect([...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(list);
  });

  it('compiles the same files to the same bytes, whatever their order or names', () => {
    // Reversed, and renamed so file names sort in another order again.
    const names = ['m', 'b', 'z', 'a', 'q', 'c', 'k'];
    const again = compile([...FILES].reverse().map((f, i) => ({ ...f, path: f.path.replace(/[^/]+\.md$/, `${names[i]}.md`) })));
    expect(JSON.stringify(again)).toBe(JSON.stringify(BUNDLE));
    expect(JSON.parse(JSON.stringify(BUNDLE))).toEqual(BUNDLE);
  });

  it('keeps a section that is deleted or renamed out of every part, so no posting is left for it', () => {
    const without = compile(
      FILES.map((f) =>
        f.path === 'en/history/versions.md'
          ? { ...f, source: VERSIONS.replace(/## Try changes on a branch[\s\S]*?(?=## Start over)/, '') }
          : f
      )
    );
    expect(refs('separately', 'en', without)).toEqual([]);
    expect(without.index.docs.map((d) => d.ref)).not.toContain('history.versions#branch');
    expect(readHelpSection(without.content, 'history.versions#branch', 'en')).toEqual({
      status: 'unavailable',
      ref: 'history.versions#branch',
      reason: 'unknown'
    });

    const renamed = compile(
      FILES.map((f) => (f.path === 'en/history/versions.md' ? { ...f, source: VERSIONS.replace('{#branch}', '{#copy}') } : f))
    );
    expect(refs('separately', 'en', renamed)).toEqual(['history.versions#copy']);
    expect(readHelpSection(renamed.content, 'history.versions#branch', 'en')).toMatchObject({ status: 'unavailable', reason: 'unknown' });

    // An index left over from before the deletion never points one of its old sections at another.
    expect(searchHelp({ ...without, index: BUNDLE.index }, { text: 'separately', locale: 'en' })).toEqual([]);
    // Nor does a catalogue that no longer lists a section the index and content still have.
    const catalogue = { sections: BUNDLE.catalogue.sections.filter((s) => s.ref !== 'history.versions#branch') };
    expect(searchHelp({ ...BUNDLE, catalogue }, { text: 'separately', locale: 'en' })).toEqual([]);
  });

  it('drops the words of a heading once it is reworded, keeping its reference', () => {
    const reworded = compile(
      FILES.map((f) =>
        f.path === 'en/media/pictures.md' ? { ...f, source: PICTURES.replace('## Crop a picture', '## Trim an image') } : f
      )
    );
    expect(refs('corners', 'en', reworded)).toEqual(['media.pictures#crop']); // its text is unchanged
    expect(refs('trim')).toEqual([]);
    expect(refs('trim', 'en', reworded)).toEqual(['media.pictures#crop']);
    // `crop` is left only in its running text.
    const score = (bundle: HelpBundle) => searchHelp(bundle, { text: 'crop', locale: 'en' })[0].score;
    expect(score(reworded)).toBeLessThan(score(BUNDLE));
    expect(readHelpSection(reworded.content, 'media.pictures#crop', 'en')).toMatchObject({
      status: 'ok',
      section: { heading: 'Trim an image' }
    });
  });

  it('refuses a corpus with problems', () => {
    const corpus = readHelpCorpus([{ path: 'en/a.md', source: doc({ id: 'a', title: 'A', summary: 'A.' }, '[x](help:nowhere)') }]);
    expect(() => compileHelp(corpus)).toThrow(/problem/);
  });
});

describe('reading a Help section', () => {
  it('returns the section a reference names, with its anchor and its content', () => {
    const read = readHelpSection(BUNDLE.content, 'importing.wordpress#existing-project', 'en');
    expect(read).toMatchObject({
      status: 'ok',
      section: {
        ref: 'importing.wordpress#existing-project',
        article: 'importing.wordpress',
        anchor: 'existing-project',
        articleTitle: 'Import a WordPress site',
        heading: 'Import into this project',
        locale: 'en',
        destinations: ['import.wordpress', 'history.versions']
      }
    });
    if (read.status !== 'ok') throw new Error('unreachable');
    const source = readHelpCorpus(FILES).locales.get('en')!.get('importing.wordpress')!.sections[2];
    expect(read.section.markdown).toBe(source.markdown);
    expect(read.section.text).toBe(source.text);
    expect(read.section.markdown).toMatch(/^Import adds to what is there[\s\S]*### Before you start[\s\S]*nothing is duplicated\.$/);
    expect(readHelpSection(BUNDLE.content, 'importing.wordpress', 'en')).toMatchObject({
      status: 'ok',
      section: { ref: 'importing.wordpress', anchor: null, heading: 'Import a WordPress site' }
    });
  });

  it('opens an article with no opening text at its first section', () => {
    expect(readHelpSection(BUNDLE.content, 'importing.backups', 'en')).toMatchObject({
      status: 'ok',
      section: { ref: 'importing.backups#plugin-files', anchor: 'plugin-files', heading: 'Backup files from migration plugins' }
    });
  });

  it('says a reference is unavailable when it is malformed, or names nothing the content has', () => {
    for (const ref of ['', 'Importing WordPress', 'importing.wordpress#Existing', 'importing.wordpress#', 'help:importing.wordpress'])
      expect(readHelpSection(BUNDLE.content, ref, 'en'), ref).toEqual({ status: 'unavailable', ref, reason: 'invalid' });
    for (const ref of ['importing.nothing', 'importing.wordpress#gone', 'importing.backups#plugin-files-old'])
      expect(readHelpSection(BUNDLE.content, ref, 'en'), ref).toEqual({ status: 'unavailable', ref, reason: 'unknown' });
    expect(readHelpSection({ locales: [] }, 'importing.wordpress', 'en')).toMatchObject({ status: 'unavailable', reason: 'unknown' });
  });

  it("reads a translated section in the locale's words and falls back to English for the rest, under the translated title", () => {
    expect(readHelpSection(BUNDLE.content, 'importing.wordpress#existing-project', 'ar')).toMatchObject({
      status: 'ok',
      section: {
        heading: 'الاستيراد إلى هذا المشروع',
        articleTitle: 'استيراد موقع ووردبريس',
        locale: 'ar',
        anchor: 'existing-project',
        markdown: 'يضيف الاستيراد إلى ما هو موجود.',
        text: 'يضيف الاستيراد إلى ما هو موجود.',
        // The translation names no destinations: the editor actions are Studio's, so they are English's.
        destinations: ['import.wordpress', 'history.versions']
      }
    });
    // A whole-article reference opens at the opening, read in English where the locale has not translated it.
    expect(readHelpSection(BUNDLE.content, 'importing.wordpress', 'zh-CN')).toMatchObject({
      status: 'ok',
      section: { ref: 'importing.wordpress', anchor: null, locale: 'en', articleTitle: '导入 WordPress 网站' }
    });
    expect(readHelpSection(BUNDLE.content, 'importing.wordpress#new-project', 'ar')).toMatchObject({
      status: 'ok',
      section: { heading: 'Start a new project from WordPress', articleTitle: 'استيراد موقع ووردبريس', locale: 'en' }
    });
    // A locale with no translations at all reads English.
    expect(readHelpSection(BUNDLE.content, 'history.versions#restore', 'zh-TW')).toMatchObject({
      status: 'ok',
      section: { heading: 'Restore a saved version', articleTitle: 'Saved versions and branches', locale: 'en' }
    });
  });
});

describe('searching Help', () => {
  it('finds a product name, and puts a section whose heading names it first', () => {
    expect(refs('WordPress')).toEqual([
      'importing.wordpress#new-project',
      'importing.wordpress',
      'importing.backups#plugin-files',
      // Only in the code example it shows (`import.wordpress`), so last.
      'importing.wordpress#existing-project'
    ]);
  });

  it('finds an alias, even one no text repeats', () => {
    expect(refs('WXR')[0]).toBe('importing.wordpress');
    expect(refs('WXR export')[0]).toBe('importing.wordpress');
    expect(refs('restore point')).toEqual(['history.versions']);
  });

  it('puts a section first when the query is its exact heading or control label', () => {
    expect(refs('Saved versions')[0]).toBe('history.versions#restore');
    expect(refs('branch')[0]).toBe('history.versions#branch');
    expect(refs('New chat')[0]).toBe('history.versions#new-chat');
    expect(refs('start a new project from wordpress')[0]).toBe('importing.wordpress#new-project');
  });

  it('keeps file names whole and finds them by their parts', () => {
    expect(refs('.wpress')).toEqual(['importing.backups#plugin-files']);
    expect(refs('wpress')).toEqual(['importing.backups#plugin-files']);
    // `.sql.gz` is the dump file, not every mention of SQL.
    expect(refs('.sql.gz')).toEqual(['importing.backups#plugin-files']);
    // The file name set apart in code counts for more than SQL in running text.
    expect(refs('sql')).toEqual(['importing.backups#plugin-files', 'importing.backups#database-text']);
    expect(refs('.xml')).toEqual(['importing.wordpress#new-project']);
  });

  it('finds common inflections and a small misspelling', () => {
    expect(refs('version')).toEqual(refs('versions'));
    expect(refs('importing')).toContain('importing.wordpress#existing-project');
    expect(refs('WordPres')).toEqual(refs('WordPress'));
    expect(refs('Wrodpress')).toEqual(refs('WordPress'));
    expect(refs('versoin')).toEqual(refs('version'));
    // Too short to guess at: `chta` is not `chat`.
    expect(refs('chta')).toEqual([]);
  });

  it('ranks a title or heading above a section that only mentions the word, however often', () => {
    expect(refs('pictures')).toEqual(['media.pictures', 'media.pictures#crop', 'design.gallery']);
  });

  it('lists each matching section of one article on its own', () => {
    const hits = searchHelp(BUNDLE, { text: 'project', locale: 'en' });
    expect(hits.map((h) => [h.ref, h.heading])).toEqual([
      ['importing.wordpress#new-project', 'Start a new project from WordPress'],
      ['importing.wordpress#existing-project', 'Import into this project'],
      ['history.versions', 'Saved versions and branches'],
      ['history.versions#branch', 'Try changes on a branch']
    ]);
    expect(new Set(hits.map((h) => h.ref)).size).toBe(hits.length);
  });

  it('finds nothing for empty input, joining words alone, a short word in running text, or words no section has', () => {
    for (const text of ['', '   ', '?!', 'the and of', 'how do I', 'go', 'kubernetes', 'zz top']) expect(refs(text), text).toEqual([]);
  });

  it('needs most of the words of a longer query, and leaves the rest of the list empty', () => {
    // Three of its four words: import, old, site, WordPress.
    expect(refs('how do I import my old site from WordPress?')).toEqual(['importing.wordpress', 'importing.wordpress#new-project']);
    expect(refs('crop pictures kubernetes')).toEqual(['media.pictures#crop']);
    expect(refs('kubernetes docker pictures')).toEqual([]);
  });

  it('returns full search results with ranks, scores, titles and a bounded plain excerpt', () => {
    const [hit] = searchHelp(BUNDLE, { text: 'Saved versions', locale: 'en' });
    expect(hit).toEqual({
      ref: 'history.versions#restore',
      article: 'history.versions',
      anchor: 'restore',
      articleTitle: 'Saved versions and branches',
      heading: 'Restore a saved version',
      locale: 'en',
      rank: 1,
      score: expect.any(Number),
      excerpt: 'Open Saved versions and pick the one to go back to.'
    });
    expect(searchHelp(BUNDLE, { text: 'WordPress', locale: 'en', limit: 1 })).toHaveLength(1);
    expect(searchHelp(BUNDLE, { text: 'WordPress', locale: 'en', limit: 0 })).toHaveLength(1);
  });

  it('finds a translated section once, in its locale, by its own words or its English ones', () => {
    const wxr = searchHelp(BUNDLE, { text: 'WXR', locale: 'ar' });
    expect(wxr.map((h) => [h.ref, h.locale])).toEqual([['importing.wordpress', 'ar']]);
    expect(wxr[0].articleTitle).toBe('استيراد موقع ووردبريس');
    expect(wxr[0].excerpt).toBe('يقرأ Studio ملف تصدير WXR من ووردبريس، مع مُحتوى الصفحات.');
    // Words only the English text has still find it, shown in Arabic.
    expect(searchHelp(BUNDLE, { text: 'nothing on your old site changes', locale: 'ar' }).map((h) => [h.ref, h.locale])).toEqual([
      ['importing.wordpress', 'ar']
    ]);
    // An untranslated section is found and shown in English, under the Arabic title.
    expect(searchHelp(BUNDLE, { text: 'Welcome', locale: 'ar' })[0]).toMatchObject({
      ref: 'importing.wordpress#new-project',
      locale: 'en',
      articleTitle: 'استيراد موقع ووردبريس'
    });
    // Another locale's words are not searched.
    expect(refs('ووردبريس', 'zh-CN')).toEqual([]);
    expect(refs('ووردبريس', 'en')).toEqual([]);
  });

  it('matches Arabic with or without its vowel marks, and Chinese without spaces', () => {
    expect(refs('محتوى', 'ar')).toEqual(['importing.wordpress']);
    expect(refs('مُحتوَى', 'ar')).toEqual(['importing.wordpress']);
    expect(refs('الاستيراد', 'ar')).toEqual(['importing.wordpress#existing-project']);
    expect(searchHelp(BUNDLE, { text: '导入', locale: 'zh-CN' }).map((h) => [h.ref, h.locale])).toEqual([
      ['importing.wordpress#existing-project', 'zh-CN']
    ]);
    expect(refs('导入项目', 'zh-CN')).toEqual(['importing.wordpress#existing-project']);
    expect(refs('导出', 'zh-CN')).toEqual([]);
    // Every pair of a run must be there, not just the first.
    expect(refs('导入网页', 'zh-CN')).toEqual([]);
  });

  it('breaks ties by reading order and cuts at ten the same way every time', () => {
    const ids = ['zulu', 'alpha', 'mike', 'bravo', 'yankee', 'charlie', 'xray', 'delta', 'whiskey', 'echo', 'victor', 'foxtrot'];
    const many = doc(
      { id: 'test.many', title: 'Many', summary: 'Twelve alike.' },
      ids.map((id) => `## Topic ${id} {#${id}}\n\nThe gadget panel.`).join('\n\n')
    );
    const bundle = compile([{ path: 'en/many.md', source: many }]);
    const first = searchHelp(bundle, { text: 'gadget', locale: 'en' });
    expect(first.map((h) => h.anchor)).toEqual(ids.slice(0, 10));
    expect(first.map((h) => h.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(new Set(first.map((h) => h.score)).size).toBe(1);
    expect(searchHelp(bundle, { text: 'gadget', locale: 'en' })).toEqual(first);
    expect(searchHelp(compile([{ path: 'en/other-name.md', source: many }]), { text: 'gadget', locale: 'en' })).toEqual(first);
  });
});

describe('searching Help at its edges', () => {
  /** Refs found for `text` in a one-article corpus with these sections. */
  const find = (body: string, text: string, limit?: number) =>
    searchHelp(compile([{ path: 'en/edge.md', source: doc({ id: 'edge', title: 'Edge cases', summary: 'Edges.' }, body) }]), {
      text,
      locale: 'en',
      limit
    }).map((h) => h.ref);

  it('compares a whole label as written, so Save is not Saved', () => {
    expect(find('## Saved copies {#saved}\n\nOld copies stay.\n\n## Save {#save}\n\nKeep your changes.', 'Save')).toEqual([
      'edge#save',
      'edge#saved'
    ]);
  });

  it('finds a label that is only a stopword or a short word, and code inside bold on its own', () => {
    const body = 'Type **in** for inches.\n\n## Fields {#fields}\n\nFill in **the `ID` field** first.';
    expect(find(body, 'in')).toEqual(['edge']);
    expect(find(body, 'ID')).toEqual(['edge#fields']);
  });

  it('finds a joined word as separate words only when two of them mean something', () => {
    // `in-app` is only ever itself: not every mention of `app`, and not wherever another joined word holds `in`.
    expect(find('Buy **in-app** extras.\n\n## Menus {#menus}\n\nThe app menu, once logged-in.', 'in-app')).toEqual(['edge']);
    expect(find('Files go in wp content.\n\n## Menus {#menus}\n\nThe content menu.', 'wp-content')).toEqual(['edge']);
  });

  it('finds an extension at the end of a longer file name, and an extension by its stemmed word', () => {
    expect(find('Upload `backup.sql.gz` here.', '.sql.gz')).toEqual(['edge']);
    expect(find('Upload `backup.sql.gz` here.', '.gz')).toEqual(['edge']);
    expect(find('Each `.svelte` component.\n\n## Frameworks {#frameworks}\n\nSvelte is the framework.', 'svelte')).toEqual([
      'edge',
      'edge#frameworks'
    ]);
  });

  it('keeps a stem of three letters whole', () => {
    expect(find('Adding a block is quick.', 'add')).toEqual(['edge']);
    expect(find('It was added.', 'add')).toEqual(['edge']);
  });

  it('finds a misspelling of an inflected word, and never guesses from a short stem', () => {
    expect(find('Publishing comes later.', 'publishign')).toEqual(['edge']);
    expect(find('Fix it first.', 'files')).toEqual([]);
    // Two forms of one word count once, whichever comes first.
    expect(find('Ask the publisher.', 'publish published')).toEqual(['edge']);
    expect(find('Ask the publisher.', 'published publish')).toEqual(['edge']);
  });

  it('reads a CJK run that starts outside the Basic Multilingual Plane', () => {
    expect(find('𠮷野家吃饭。', '野家')).toEqual(['edge']);
    expect(find('去𠮷野家吃饭。', '𠮷野')).toEqual(['edge']);
  });

  it('never returns more than ten, whatever limit it is given', () => {
    const body = Array.from({ length: 12 }, (_, i) => `## Topic ${i} {#topic-${i}}\n\nThe gadget panel.`).join('\n\n');
    const sizes = new Map([
      [Number.NaN, 10],
      [Infinity, 10],
      [50, 10],
      [-1, 1],
      [-Infinity, 1],
      [2.5, 2]
    ]);
    for (const [limit, size] of sizes) expect(find(body, 'gadget', limit).length, String(limit)).toBe(size);
    // A short word written two ways is still short, whichever way comes first.
    expect(find('Adjust the grid axes.', 'ax axes')).toEqual(find('Adjust the grid axes.', 'axes ax'));
  });
});

describe('Help search words', () => {
  it('reads words, file names and CJK runs as the terms search compares', () => {
    expect(tokenizeHelpText('Restoring a .sql.gz in wp-content, Café ＷＸＲ').map((t) => [t.kind, t.term, t.parts])).toEqual([
      ['word', 'restor', []],
      ['extension', '.sql.gz', ['sql', 'gz']],
      ['joined', 'wp-content', ['wp', 'content']],
      ['word', 'caf', []],
      ['word', 'wxr', []]
    ]);
    expect(tokenizeHelpText('导入WordPress网站').map((t) => [t.kind, t.term, t.parts])).toEqual([
      ['cjk', '导入', ['导入']],
      ['word', 'wordpress', []],
      ['cjk', '网站', ['网站']]
    ]);
    expect(tokenizeHelpText('把文件导入')[0].parts).toEqual(['把文', '文件', '件导', '导入']);
  });

  it('counts one edit, including two swapped neighbours', () => {
    expect(withinOneEdit('wordpres', 'wordpress')).toBe(true);
    expect(withinOneEdit('wrodpress', 'wordpress')).toBe(true);
    expect(withinOneEdit('wordpresx', 'wordpress')).toBe(true);
    expect(withinOneEdit('wpress', 'wordpress')).toBe(false);
    expect(withinOneEdit('wrodpres', 'wordpress')).toBe(false);
    expect(withinOneEdit('wordpresss', 'wordpress')).toBe(true);
    expect(withinOneEdit('wordpressxx', 'wordpress')).toBe(false);
    expect(withinOneEdit('wordprss', 'wordpress')).toBe(true);
    expect(withinOneEdit('wordpress', 'wordprss')).toBe(true);
  });

  it('cuts a long excerpt at a word, within its bound', () => {
    const long = 'word '.repeat(100);
    const cut = excerpt(long);
    expect([...cut].length).toBeLessThanOrEqual(200);
    expect(cut).toMatch(/word…$/);
    // A word the bound falls inside is left out whole.
    expect(excerpt('abcdef '.repeat(50))).toBe('abcdef '.repeat(27) + 'abcdef…');
    expect([...excerpt('导'.repeat(300))].length).toBe(200);
    // Characters outside the Basic Multilingual Plane are never split in half.
    const astral = excerpt('𠮷'.repeat(300));
    expect([...astral].length).toBe(200);
    expect(astral).toBe('𠮷'.repeat(199) + '…');
    expect(excerpt('Line one.\nLine two.')).toBe('Line one. Line two.');
  });
});
