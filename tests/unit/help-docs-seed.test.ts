/**
 * The real Studio Help source under `documentation/` (#5784): every file is read from disk and checked as the shipped
 * corpus, the two seed articles say what the issue requires, and the template and author guide stay out of Help.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseHelpArticle } from '@shared/help-docs/article';
import { readHelpCorpus, resolveHelpSections, type HelpSourceFile } from '@shared/help-docs/corpus';

const ROOT = join(__dirname, '..', '..', 'documentation');

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}

const files: HelpSourceFile[] = walk(ROOT)
  .filter((f) => f.toLowerCase().endsWith('.md'))
  .map((f) => ({ path: relative(ROOT, f).split(sep).join('/'), source: readFileSync(f, 'utf8') }));

const corpus = readHelpCorpus(files);
// With problems the corpus cannot be resolved: the first test reports them with their file, line and column instead.
const sections = corpus.problems.length ? [] : resolveHelpSections(corpus, 'en');
const section = (ref: string) => sections.find((s) => s.ref === ref)!;

describe('the shipped Help source', () => {
  it('reads with no problems', () => {
    expect(corpus.problems.map((p) => `${p.file} ${p.line}:${p.column} ${p.message}`)).toEqual([]);
  });

  it('publishes the seed articles, and never the template or the guides', () => {
    expect([...corpus.locales.get('en')!.keys()]).toEqual(expect.arrayContaining(['history.versions', 'importing.wordpress']));
    expect(corpus.skipped).toEqual(expect.arrayContaining(['README.md', 'AUTHORING.md', '_template.md']));
    for (const s of sections) expect(s.article).not.toBe('topic.example');
  });

  it('has no placeholder or editorial notes in any published section', () => {
    for (const s of sections) expect(`${s.heading}\n${s.text}`).not.toMatch(/\b(TODO|TBD|FIXME|lorem|placeholder)\b/i);
  });

  it('gives every section its own text and a standalone answer', () => {
    for (const s of sections) expect(s.text.trim().length, s.ref).toBeGreaterThan(40);
  });
});

describe('the WordPress article', () => {
  it('names the destinations from Welcome and from an open project', () => {
    expect(section('importing.wordpress#new-project').destinations).toEqual(['welcome.wordpress']);
    expect(section('importing.wordpress#existing-project').destinations).toEqual(['import.wordpress']);
  });

  it('separates a new project, an existing one and a connected source', () => {
    expect(section('importing.wordpress#new-project').text).toMatch(/Start from a WordPress site/);
    expect(section('importing.wordpress#existing-project').text).toMatch(/one-time copy/);
    expect(section('importing.wordpress#connected-source').text).toMatch(/sync/);
  });

  it('explains the common terms and makes no promise about plugins or missing pictures', () => {
    const terms = section('importing.wordpress#file-types').text;
    for (const word of [/WXR/, /XML/, /backup/i]) expect(terms).toMatch(word);
    const pictures = section('importing.wordpress#pictures').text;
    expect(pictures).toMatch(/not included/);
    expect(pictures).toMatch(/does not recreate the site's plugins/);
  });
});

describe('the history article', () => {
  it('links the saved versions section to its destination and says which action copies', () => {
    expect(section('history.versions#saved-versions').destinations).toEqual(['history.versions']);
    expect(section('history.versions#new-chat').text).toMatch(/makes no copy/);
    expect(section('history.versions#branch').text).toMatch(/copy of the chat and the design/);
  });
});

describe('the article template', () => {
  it('is a valid article once copied into a locale folder, and links resolve in the corpus', () => {
    const template = files.find((f) => f.path === '_template.md')!;
    const copy: HelpSourceFile = { path: 'en/topic/example.md', source: template.source };
    expect(parseHelpArticle(copy.path, copy.source).problems).toEqual([]);
    const withCopy = readHelpCorpus([...files, copy]);
    expect(withCopy.problems).toEqual([]);
  });
});
