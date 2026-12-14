/**
 * The Studio Help corpus checked as a whole (#5772): article IDs unique in each locale, `help:` links that reach a real
 * article and section, translations that match English, files left out of the corpus on purpose, and a locale that
 * reads every English section once, in its own words where it has them.
 */
import { describe, expect, it } from 'vitest';
import { readHelpCorpus, resolveHelpSections, type HelpSourceFile } from '@shared/help-docs/corpus';
import WORDPRESS from './fixtures/help-docs/wordpress.md?raw';

const doc = (meta: Record<string, string>, body: string) =>
  `---\n${Object.entries(meta)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')}\n---\n\n${body}`;

const versions = doc(
  { id: 'history.versions', title: 'Versions', summary: 'Go back to an earlier version.' },
  'Studio keeps versions.\n\n## Restore a version {#restore}\n\n<!-- destination: history.versions -->\n\nPick one. See [importing](help:importing.wordpress#existing-project).'
);

/** Each problem as `file line:column message`. */
const report = (files: HelpSourceFile[]) => readHelpCorpus(files).problems.map((p) => `${p.file} ${p.line}:${p.column} ${p.message}`);

describe('the Help corpus', () => {
  it('reads every article, leaving templates, drafts and contributor notes out', () => {
    const corpus = readHelpCorpus([
      { path: 'en/importing/wordpress.md', source: WORDPRESS },
      { path: 'en/a-versions.md', source: versions },
      // Each of these would be a problem if it were read.
      { path: 'README.md', source: '# How to write Help' },
      { path: 'en/README.md', source: '<div>notes</div>' },
      { path: 'en/_template.md', source: '---\nid: TEMPLATE\n---\n# Title' },
      { path: 'en/_drafts/half-done.md', source: '---\nid: [\n---' },
      { path: 'en/history/undo.md', source: doc({ id: 'history.undo', draft: 'true' }, '[Broken](help:nowhere)') },
      // Listed by ID, not by path: this sorts first by path and last by ID.
      { path: 'en/0-zebra.md', source: doc({ id: 'zebra', title: 'Zebra', summary: 'Last by ID.' }, 'Text.') }
    ]);
    expect(corpus.problems).toEqual([]);
    expect(corpus.skipped).toEqual(['README.md', 'en/README.md', 'en/_drafts/half-done.md', 'en/_template.md', 'en/history/undo.md']);
    expect([...corpus.locales.keys()]).toEqual(['en']);
    expect([...corpus.locales.get('en')!.keys()]).toEqual(['history.versions', 'importing.wordpress', 'zebra']);
    expect(resolveHelpSections(corpus, 'en').map((s) => s.ref)).toEqual([
      'history.versions',
      'history.versions#restore',
      'importing.wordpress',
      'importing.wordpress#new-project',
      'importing.wordpress#existing-project',
      'zebra'
    ]);
  });

  it('keeps every reference when files and headings are renamed', () => {
    const before = readHelpCorpus([
      { path: 'en/importing/wordpress.md', source: WORDPRESS },
      { path: 'en/history/versions.md', source: versions }
    ]);
    const after = readHelpCorpus([
      { path: 'en/moving/from-wordpress.md', source: WORDPRESS.replace('## Import into this project', '## Add to an open project') },
      { path: 'en/versions.md', source: versions.replace('## Restore a version', '## Go back') }
    ]);
    expect(after.problems).toEqual([]);
    const refs = (c: typeof before) => resolveHelpSections(c, 'en').map((s) => s.ref);
    expect(refs(before)).toHaveLength(5);
    expect(refs(after)).toEqual(refs(before));
    expect(resolveHelpSections(after, 'en').map((s) => s.heading)).toEqual([
      'Versions',
      'Go back',
      'Import a WordPress site',
      'Start a new project from WordPress',
      'Add to an open project'
    ]);
    // The link from Versions into the renamed WordPress section still resolves (no problem above), and still names it.
    expect(resolveHelpSections(after, 'en')[1].references.map((r) => `${r.article}#${r.section}`)).toEqual([
      'importing.wordpress#existing-project'
    ]);
  });

  it('reports duplicate IDs and broken references with their file and position', () => {
    const copy = doc({ title: 'Copy', id: 'importing.wordpress', summary: 'Same ID.' }, 'Text.');
    const broken = doc(
      { id: 'links.broken', title: 'Links', summary: 'Broken links.' },
      '[No article](help:importing.joomla) and [no section](help:importing.wordpress#everything).\n\n[A draft](help:history.undo)'
    );
    expect(
      report([
        { path: 'en/importing/wordpress.md', source: WORDPRESS },
        { path: 'en/other/copy.md', source: copy },
        { path: 'en/links.md', source: broken },
        { path: 'en/history/undo.md', source: doc({ id: 'history.undo', title: 'Undo', summary: 'Undo.', draft: 'true' }, 'Text.') }
      ])
    ).toEqual([
      'en/links.md 7:1 links to help:importing.joomla, but there is no article "importing.joomla"',
      'en/links.md 7:41 links to help:importing.wordpress#everything, but "importing.wordpress" has no section "everything"',
      'en/links.md 9:1 links to help:history.undo, but there is no article "history.undo"',
      'en/other/copy.md 3:1 uses the article ID "importing.wordpress", which en/importing/wordpress.md already uses'
    ]);
    // The first file by path keeps the ID, whatever order the files arrive in.
    const kept = readHelpCorpus([
      { path: 'en/other/copy.md', source: copy },
      { path: 'en/importing/wordpress.md', source: WORDPRESS }
    ]);
    expect(kept.locales.get('en')!.get('importing.wordpress')!.file).toBe('en/importing/wordpress.md');
  });

  it('reports translations with no English article or with sections English does not have', () => {
    expect(
      report([
        { path: 'en/importing/wordpress.md', source: WORDPRESS },
        { path: 'ar/orphan.md', source: doc({ id: 'importing.joomla', title: 'جوملا', summary: 'استيراد.' }, 'نص.') },
        {
          path: 'ar/importing/wordpress.md',
          source: doc({ id: 'importing.wordpress', title: 'ووردبريس', summary: 'استيراد.' }, 'نص.\n\n## قسم إضافي {#extra}\n\nنص.')
        },
        { path: 'english/importing.md', source: WORDPRESS },
        {
          path: 'en/history/versions.md',
          source: doc({ id: 'history.versions', title: 'Versions', summary: 'Versions.' }, '## Restore {#restore}\n\nText.')
        },
        {
          path: 'ar/history/versions.md',
          source: doc({ id: 'history.versions', title: 'الإصدارات', summary: 'العودة.' }, 'مقدمة.\n\n## استعادة {#restore}\n\nنص.')
        }
      ])
    ).toEqual([
      'ar/history/versions.md 7:1 has opening text that en/history/versions.md does not',
      'ar/importing/wordpress.md 9:1 has the section "extra", which en/importing/wordpress.md does not',
      'ar/orphan.md 2:1 translates "importing.joomla", which has no English article',
      'english/importing.md 1:1 is not an article: "english" is not one of Studio\'s locales'
    ]);
  });

  it("checks a translation's links against English, so one into an untranslated article still works", () => {
    const translated = doc(
      { id: 'history.versions', title: 'الإصدارات', summary: 'العودة.' },
      '## استعادة {#restore}\n\nانظر [الاستيراد](help:importing.wordpress#existing-project) و[قسم مفقود](help:importing.wordpress#missing).'
    );
    expect(
      report([
        { path: 'en/importing/wordpress.md', source: WORDPRESS },
        { path: 'en/history/versions.md', source: versions },
        { path: 'ar/history/versions.md', source: translated }
      ])
    ).toEqual([
      'ar/history/versions.md 9:62 links to help:importing.wordpress#missing, but "importing.wordpress" has no section "missing"'
    ]);
  });

  it('falls back to the same English section for anything a locale has not translated, never listing one twice', () => {
    const partial = doc(
      { id: 'importing.wordpress', title: 'استيراد موقع ووردبريس', summary: 'نقل الصفحات والمقالات.' },
      '## الاستيراد إلى هذا المشروع {#existing-project}\n\n<!-- destination: import.wordpress -->\n\nيضيف الاستيراد إلى ما هو موجود.'
    );
    const corpus = readHelpCorpus([
      { path: 'en/importing/wordpress.md', source: WORDPRESS },
      { path: 'en/history/versions.md', source: versions },
      { path: 'ar/importing/wordpress.md', source: partial }
    ]);
    expect(corpus.problems).toEqual([]);

    const arabic = resolveHelpSections(corpus, 'ar');
    expect(arabic.map((s) => [s.ref, s.locale, s.articleTitle, s.heading])).toEqual([
      ['history.versions', 'en', 'Versions', 'Versions'],
      ['history.versions#restore', 'en', 'Versions', 'Restore a version'],
      ['importing.wordpress', 'en', 'استيراد موقع ووردبريس', 'Import a WordPress site'],
      ['importing.wordpress#new-project', 'en', 'استيراد موقع ووردبريس', 'Start a new project from WordPress'],
      ['importing.wordpress#existing-project', 'ar', 'استيراد موقع ووردبريس', 'الاستيراد إلى هذا المشروع']
    ]);
    expect(new Set(arabic.map((s) => s.ref)).size).toBe(arabic.length);
    expect(arabic[4]).toMatchObject({
      article: 'importing.wordpress',
      destinations: ['import.wordpress'],
      text: 'يضيف الاستيراد إلى ما هو موجود.'
    });
    // A locale with nothing translated reads English throughout, and English is unchanged by the translation.
    expect(resolveHelpSections(corpus, 'zh-CN')).toEqual(
      resolveHelpSections(
        readHelpCorpus([
          { path: 'en/importing/wordpress.md', source: WORDPRESS },
          { path: 'en/history/versions.md', source: versions }
        ]),
        'en'
      )
    );
    expect(resolveHelpSections(corpus, 'en').every((s) => s.locale === 'en')).toBe(true);
  });

  it('reads an empty corpus as valid and empty', () => {
    const corpus = readHelpCorpus([]);
    expect(corpus.problems).toEqual([]);
    expect(resolveHelpSections(corpus, 'en')).toEqual([]);
  });

  it('refuses to read a corpus that has problems', () => {
    const broken = readHelpCorpus([
      { path: 'en/importing/wordpress.md', source: WORDPRESS },
      { path: 'en/links.md', source: doc({ id: 'links', title: 'Links', summary: 'Links.' }, '[Gone](help:importing.wordpress#gone)') }
    ]);
    expect(broken.problems).toHaveLength(1);
    expect(() => resolveHelpSections(broken, 'en')).toThrow(/1 problem/);
  });
});
