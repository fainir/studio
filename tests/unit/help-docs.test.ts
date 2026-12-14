/**
 * One Studio Help article read from Markdown (#5772): its sections in order, each with the plain text search reads
 * and the Markdown the reader shows, markers and IDs left out of both, and every way an article can be wrong reported
 * with its file, line and column.
 */
import { describe, expect, it } from 'vitest';
import { classifyHelpPath, parseHelpArticle, parseHelpRef } from '@shared/help-docs/article';
import { HELP_DESTINATIONS } from '@shared/help-docs/destinations';
import { HELP_REF_MAX } from '@shared/help-docs/ref';
import WORDPRESS from './fixtures/help-docs/wordpress.md?raw';

const FILE = 'en/importing/wordpress.md';

/** An English article with the given body under valid metadata (which takes lines 1 to 5). */
const article = (body: string, meta = 'id: test.article\ntitle: Test article\nsummary: A short test article.') =>
  `---\n${meta}\n---\n\n${body}`;

/** The problems an article's source has, as `line:column message`. */
const problems = (source: string, file = 'en/test.md') =>
  parseHelpArticle(file, source).problems.map((p) => {
    expect(p.file).toBe(file);
    return `${p.line}:${p.column} ${p.message}`;
  });

describe('a Help article', () => {
  it('reads nested Markdown, punctuation and a fenced metadata lookalike into ordered sections', () => {
    const { article, problems: found } = parseHelpArticle(FILE, WORDPRESS);
    expect(found).toEqual([]);
    expect(article).toMatchObject({
      locale: 'en',
      id: 'importing.wordpress',
      title: 'Import a WordPress site',
      summary: 'Bring the pages, posts and pictures of a WordPress site into Studio.',
      aliases: ['WXR export', 'move from WordPress']
    });
    expect(article!.sections.map((s) => [s.ref, s.heading, s.destinations, s.line])).toEqual([
      ['importing.wordpress', 'Import a WordPress site', [], 10],
      ['importing.wordpress#new-project', 'Start a new project from WordPress', ['welcome.wordpress'], 12],
      ['importing.wordpress#existing-project', 'Import into this project', ['import.wordpress', 'history.versions'], 23]
    ]);
    // Bold labels and code are set apart for search; italics, headings and fenced code stay running text.
    expect(article!.sections.map((s) => s.terms)).toEqual([['export file'], ['Welcome', '.xml'], []]);

    const [opening, steps, existing] = article!.sections;
    expect(opening.text).toBe('Studio reads a WordPress export file (WXR), so nothing on your old site changes.');
    expect(opening.markdown).toBe('Studio reads a WordPress **export file** (WXR), so nothing on your old site changes.');

    expect(steps.text).toBe(
      [
        'Open Welcome.',
        'Choose Import from WordPress, then pick your .xml file.',
        'Pages become pages.',
        'Posts become posts — dates, authors & tags included!',
        'See moving an existing site or the WordPress guide.'
      ].join('\n')
    );
    expect(steps.markdown).toBe(
      [
        '1. Open **Welcome**.',
        '2. Choose *Import from WordPress*, then pick your `.xml` file.',
        '   - Pages become pages.',
        '   - Posts become posts — dates, authors & tags included!',
        '',
        'See [moving an existing site](help:importing.wordpress#existing-project) or the [WordPress guide](https://wordpress.org/documentation/article/tools-export-screen/).'
      ].join('\n')
    );
    expect(steps.references).toEqual([{ article: 'importing.wordpress', section: 'existing-project', line: 21, column: 5 }]);

    // The fence is code: its metadata, heading and marker lookalikes are neither sections nor destinations, and are
    // read as written.
    expect(existing.text).toBe(
      [
        'Import adds to what is there; your project keeps a version first.',
        'Before you start',
        'The export file starts like this, and Studio checks it is one:',
        '--- id: not.an-article title: A fenced example that looks like metadata --- ## Not a section {#not-a-section} <!-- destination: import.wordpress -->',
        'Tip: run the import again at any time, nothing is duplicated.'
      ].join('\n')
    );
    expect(existing.markdown).toBe(
      [
        'Import adds to what is there; your project keeps a version first.',
        '',
        '### Before you start',
        '',
        'The export file starts like this, and Studio checks it is one:',
        '',
        '```yaml',
        '---',
        'id: not.an-article',
        'title: A fenced example that looks like metadata',
        '---',
        '## Not a section {#not-a-section}',
        '<!-- destination: import.wordpress -->',
        '```',
        '',
        '> Tip: run the import again at any time, nothing is duplicated.'
      ].join('\n')
    );

    // Markers and IDs stay out of what search and the reader see, outside the fenced example.
    for (const s of article!.sections) {
      const outside = s.markdown.replace(/```yaml[\s\S]*?```/, '');
      expect(outside).not.toMatch(/destination:|\{#/);
      expect(s.text.replace(/--- id: not[\s\S]*-->/, '')).not.toMatch(/destination:|\{#|<!--/);
      expect(s.heading).not.toMatch(/\{#/);
    }
  });

  it('sets apart bold labels, and code on its own even inside bold', () => {
    expect(parseHelpArticle(FILE, article('Fill in **the `ID` field**, then `.wpress`.')).article!.sections[0].terms).toEqual([
      'the ID field',
      'ID',
      '.wpress'
    ]);
  });

  it('reads the same with a byte order mark and Windows line endings', () => {
    const windows = parseHelpArticle(FILE, '﻿' + WORDPRESS.replace(/\n/g, '\r\n'));
    expect(windows.problems).toEqual([]);
    expect(windows.article).toEqual(parseHelpArticle(FILE, WORDPRESS).article);
  });

  it('keeps references when the file or a visible heading is renamed', () => {
    const renamed = WORDPRESS.replace(
      '## Import into this project {#existing-project}',
      '## Add WordPress content to an open project {#existing-project}'
    );
    const moved = parseHelpArticle('en/moving/from-wordpress.md', renamed).article!;
    const original = parseHelpArticle(FILE, WORDPRESS).article!;
    expect(moved.sections.map((s) => s.ref)).toEqual(original.sections.map((s) => s.ref));
    expect(moved.sections[2].heading).toBe('Add WordPress content to an open project');
  });

  it('reads the heading text around inline code and emphasis, and lets an article open straight with a section', () => {
    const { article: a } = parseHelpArticle('en/test.md', article('## Use `help:` *links*! {#links}\n\nText.'));
    expect(a!.sections).toHaveLength(1);
    expect(a!.sections[0]).toMatchObject({ ref: 'test.article#links', heading: 'Use help: links!', text: 'Text.', markdown: 'Text.' });
  });

  it('keeps code exactly as written in the reader text, indentation and trailing spaces included', () => {
    const { article: a, problems: found } = parseHelpArticle(
      'en/test.md',
      article('    opening code  \n\n## Example {#example}\n\n\n    indented  \n    code  \n\n\n## Next {#next}\n\nText.\n\n')
    );
    expect(found).toEqual([]);
    expect(a!.sections.map((s) => s.markdown)).toEqual(['    opening code  ', '    indented  \n    code  ', 'Text.']);
    expect(a!.sections.map((s) => s.text)).toEqual(['opening code', 'indented code', 'Text.']);
  });

  it('reads a long run of blank lines in one pass', () => {
    const { article: a } = parseHelpArticle(
      'en/test.md',
      article(`One.${'\n'.repeat(200_000)}Two.\n\n## Next {#next}\n\nText.${'\n'.repeat(200_000)}`)
    );
    expect(a!.sections.map((s) => s.markdown)).toEqual([`One.${'\n'.repeat(200_000)}Two.`, 'Text.']);
  });

  it('leaves a draft out without checking its body', () => {
    const draft = parseHelpArticle('en/test.md', article('# Anything <b>goes</b>', 'id: Not Valid\ndraft: true'));
    expect(draft).toEqual({ article: null, draft: true, problems: [] });
  });

  it('refuses an article or section whose reference would be too long to open', () => {
    const meta = (id: string) => `id: ${id}\ntitle: T\nsummary: s`;
    const section = (id: string) => `Text.\n\n## A section {#${id}}\n\nText.`;
    const longest = 'a'.repeat(HELP_REF_MAX - 'setup#'.length);
    const { article: kept } = parseHelpArticle('en/a.md', article(section(longest), meta('setup')));
    expect(kept?.sections.map((s) => parseHelpRef(s.ref)?.section)).toEqual([null, longest]);
    expect(problems(article(section(`${longest}a`), meta('setup')))).toEqual([expect.stringMatching(/^\d+:1 section ID "a+" is too long/)]);
    expect(problems(article('Text.', meta('a'.repeat(HELP_REF_MAX))))).toEqual([]);
    expect(problems(article('Text.', meta('a'.repeat(HELP_REF_MAX + 1))))).toEqual(['2:1 "id" must be at most 200 characters']);
  });

  it('reports malformed metadata where it is', () => {
    expect(problems('No metadata.')).toEqual(['1:1 must open with its metadata between --- lines']);
    expect(problems('---\nid: a\n\nText.')).toEqual(['1:1 its metadata is never closed with a --- line']);
    expect(problems(article('Text.', 'id: a\ntitle: [unclosed\nsummary: s'))).toEqual([
      expect.stringMatching(/^4:1 its metadata is not valid YAML: /)
    ]);
    expect(problems(article('Text.', 'id: a\nid: b\ntitle: T\nsummary: s'))).toEqual([
      expect.stringMatching(/^3:\d+ its metadata is not valid YAML: duplicated mapping key/)
    ]);
    expect(problems(article('Text.', 'id: Import WordPress\ntitle: T\nsummary: s\ncolour: red\ndraft: maybe'))).toEqual([
      '2:1 "id" must be lowercase words joined by hyphens, in dot-separated parts, like importing.wordpress',
      '5:1 its metadata has an unknown setting "colour"',
      '6:1 "draft" must be true or false'
    ]);
    expect(problems(article('Text.', 'title: T\nsummary: ' + 'x'.repeat(201)))).toEqual([
      '1:1 "id" is required',
      '3:1 "summary" must be at most 200 characters'
    ]);
    expect(problems(article('Text.', 'id: a\ntitle: T\nsummary: s\naliases: [one, One]'))).toEqual([
      '5:1 "aliases" lists the same name twice'
    ]);
    expect(problems(article('Text.', '"id": Not Valid\ntitle: T\nsummary: s\n\'colour\': red\naliases:\n  - one\n  - 42\n  - ""'))).toEqual(
      [
        '2:1 "id" must be lowercase words joined by hyphens, in dot-separated parts, like importing.wordpress',
        '5:1 its metadata has an unknown setting "colour"',
        expect.stringMatching(/^8:1 "aliases.1" /),
        '9:1 "aliases.2" must not be empty'
      ]
    );
    expect(problems(article('Text.', '- a list'))).toEqual(['1:1 its metadata must be a list of settings']);
    expect(problems('---\n---\n\nText.')).toEqual(['1:1 "id" is required', '1:1 "title" is required', '1:1 "summary" is required']);
  });

  it('reports section headings and IDs that cannot be addressed', () => {
    const source = article(
      [
        '# A title in the body',
        '',
        'Opening.',
        '',
        '## No ID here',
        '',
        'Text.',
        '',
        '## Escaped \\{#escaped}',
        '',
        'Text.',
        '',
        '## Bad ID {#Bad_ID}',
        '',
        'Text.',
        '',
        '## Closed {#closed} ##',
        '',
        'Text.',
        '',
        'Underlined {#underlined}',
        '----------',
        '',
        'Text.',
        '',
        '## First {#same}',
        '',
        'Text.',
        '',
        '## Second {#same}',
        '',
        'Text.',
        '',
        '### Nested {#nested}',
        '',
        '- ## In a list {#in-list}',
        '',
        '## Empty {#empty}',
        '',
        '##Glued {#glued}',
        '---',
        '',
        'Text.',
        '',
        '## {#no-words}',
        '',
        'Text.',
        '',
        '## See [importing](help:importing.wordpress) {#linked}',
        '',
        'Text.',
        '',
        '## **Glued**{#glued-bold}',
        '',
        'Text.',
        '',
        '## Last {#last}',
        '',
        'Text.'
      ].join('\n')
    );
    expect(problems(source)).toEqual([
      '7:1 uses a # heading: the title belongs in the metadata, and sections start at ##',
      '11:1 section "No ID here" needs an ID, like ## No ID here {#no-id-here}',
      '15:1 section "Escaped {#escaped}" needs an ID, like ## Escaped {#escaped} {#escaped-escaped}',
      '19:1 section ID "Bad_ID" must be lowercase words joined by hyphens, like existing-project',
      '23:1 section "Closed" ends with closing #s: end it with its ID, {#section-id}, instead',
      '27:1 section "Underlined" is underlined: write it as ## Underlined {#section-id}',
      '36:1 section ID "same" is already used on line 32',
      '40:1 gives an ID to a heading that does not start a section: only ## headings outside lists and quotes do',
      '42:3 gives an ID to a heading that does not start a section: only ## headings outside lists and quotes do',
      '44:1 section "Empty" has no text under its heading',
      '46:1 section "##Glued" is underlined: write it as ## ##Glued {#section-id}',
      '51:1 section "no-words" has an ID but no heading text',
      '55:1 section "See importing" has a link in its heading: put the link in the text under it',
      '59:1 section "Glued{#glued-bold}" needs an ID, like ## Glued{#glued-bold} {#glued-glued-bold}'
    ]);
  });

  it('reports destinations that are unknown, repeated or away from their heading', () => {
    expect(HELP_DESTINATIONS).toEqual(['import.wordpress', 'welcome.wordpress', 'history.versions']);
    const source = article(
      [
        '<!-- destination: import.wordpress -->',
        '',
        '## Steps {#steps}',
        '',
        '<!-- destination: import.everything -->',
        '<!-- destination: history.versions -->',
        '<!-- destination: history.versions -->',
        '',
        '1. One',
        '',
        '   <!-- destination: welcome.wordpress -->',
        '',
        'Done. <!-- destination: welcome.wordpress -->',
        '',
        '<!-- destination: welcome.wordpress -->',
        '',
        '## Only a marker {#only-marker}',
        '',
        '<!-- destination: import.wordpress -->'
      ].join('\n')
    );
    expect(problems(source)).toEqual([
      '7:1 puts a destination marker before any text: move it under the heading of the section it belongs to',
      '11:1 names the destination "import.everything", which Studio does not have',
      '13:1 names the destination "history.versions" twice in one section',
      "17:4 puts a destination marker away from its section's heading: it must come straight after it",
      "19:7 puts a destination marker away from its section's heading: it must come straight after it",
      "21:1 puts a destination marker away from its section's heading: it must come straight after it",
      '23:1 section "Only a marker" has no text under its heading'
    ]);
  });

  it('allows only declarative Markdown: no HTML, images, reference links or unsafe addresses', () => {
    const source = article(
      [
        '<div>Block HTML</div>',
        '',
        'Inline <b>HTML</b> and <!-- a comment -->.',
        '',
        '![A picture](picture.png)',
        '',
        '[Reference link][ref]',
        '',
        '[ref]: https://example.com',
        '',
        '[Script](javascript:alert(1)) [Encoded](jav&#x61;script:alert(1)) [File](file:///etc/passwd) [Relative](../other.md) [Phone](tel:5551234)',
        '',
        '[Not a reference](help:Importing/WordPress) [Empty section](help:importing.wordpress#) [Mail](mailto:help@example.com) [Web](https://example.com) <https://example.com/auto>',
        '',
        '[Plain web](http://example.com) [Shouting](HTTPS://example.com) [Help](HELP:importing.wordpress) [Protocol-relative](//example.com) [Data](data:text/html,x)'
      ].join('\n')
    );
    expect(problems(source)).toEqual([
      '7:1 uses HTML, which Help articles leave out',
      '9:8 uses HTML, which Help articles leave out',
      '9:15 uses HTML, which Help articles leave out',
      '9:24 uses HTML, which Help articles leave out',
      '11:1 uses an image, which Help articles do not support yet',
      '13:1 uses a reference-style link: write the address in the link itself, [text](help:article.id#section-id)',
      '15:1 uses a reference-style link: write the address in the link itself, [text](help:article.id#section-id)',
      '17:1 links to "javascript:alert(1)": link to another article with help:article.id#section-id, or to a web page with https:',
      '17:31 links to "javascript:alert(1)": link to another article with help:article.id#section-id, or to a web page with https:',
      '17:67 links to "file:///etc/passwd": link to another article with help:article.id#section-id, or to a web page with https:',
      '17:94 links to "../other.md": link to another article with help:article.id#section-id, or to a web page with https:',
      '17:118 links to "tel:5551234": link to another article with help:article.id#section-id, or to a web page with https:',
      '19:1 links to "help:Importing/WordPress", which is not a reference like help:importing.wordpress#existing-project',
      '19:45 links to "help:importing.wordpress#", which is not a reference like help:importing.wordpress#existing-project',
      '21:1 links to "http://example.com": link to another article with help:article.id#section-id, or to a web page with https:',
      '21:98 links to "//example.com": link to another article with help:article.id#section-id, or to a web page with https:',
      '21:133 links to "data:text/html,x": link to another article with help:article.id#section-id, or to a web page with https:'
    ]);
    expect(parseHelpArticle('en/test.md', article('[Help](HELP:importing.wordpress)')).article!.sections[0].references).toEqual([
      { article: 'importing.wordpress', section: null, line: 7, column: 1 }
    ]);
  });

  it('reports a file outside the corpus and an article with nothing in it', () => {
    expect(problems(article(''))).toEqual(['6:1 has no text after its metadata']);
    expect(problems(article('Text.'), 'fr/test.md')).toEqual(['1:1 is not an article: "fr" is not one of Studio\'s locales']);
  });
});

describe('Help paths', () => {
  it('leaves templates, drafts, contributor notes and other files out of the corpus', () => {
    expect(classifyHelpPath('en/importing/wordpress.md')).toEqual({ kind: 'article', locale: 'en' });
    expect(classifyHelpPath('zh-CN/importing/wordpress.md')).toEqual({ kind: 'article', locale: 'zh-CN' });
    expect(classifyHelpPath('en/guide.MD')).toEqual({ kind: 'article', locale: 'en' });
    expect(classifyHelpPath('EN/guide.md')).toMatchObject({ kind: 'misplaced' });
    for (const path of [
      'README.md',
      'en/README.md',
      'en/guide/readme.md',
      'en/Readme.MD',
      'guide.md',
      'en/_template.md',
      'en/_drafts/history.md',
      '_shared/en/a.md',
      'en/.hidden.md',
      'en/picture.png',
      'CONTRIBUTING.md'
    ])
      expect(classifyHelpPath(path), path).toMatchObject({ kind: 'skipped' });
    expect(classifyHelpPath('english/importing.md')).toMatchObject({ kind: 'misplaced' });
  });

  it('reads help: references', () => {
    expect(parseHelpRef('importing.wordpress#existing-project')).toEqual({ article: 'importing.wordpress', section: 'existing-project' });
    expect(parseHelpRef('importing.wordpress')).toEqual({ article: 'importing.wordpress', section: null });
    for (const bad of [
      '',
      '#existing-project',
      'importing.wordpress#',
      'importing..wordpress',
      'importing.wordpress#a#b',
      'importing.wordpress?x=1',
      'Importing.WordPress'
    ])
      expect(parseHelpRef(bad), bad).toBeNull();
  });
});
