/**
 * A Help section's Markdown as the reader draws it (#5809): what an article may use becomes plain elements, a `help:`
 * link is one the reader follows, and nothing else (HTML, pictures, an address Help does not allow) reaches the page.
 */
import { createElement, type ComponentType } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { listHelpSections, readHelpSection } from '@shared/help-docs/reader';
import { HELP_BUNDLE } from './helpers/help-bundle';

// The renderer's modules sit outside the node tsconfig's file list, so they are loaded by a path built at run time.
const MARKDOWN = '../../src/renderer/src/panels/HelpMarkdown';
let HelpMarkdown: ComponentType<{ source: string; onOpen: () => void }>;

beforeAll(async () => {
  // The renderer modules read the preload bridge at import time.
  vi.stubGlobal('window', { builder: { platform: 'darwin' }, addEventListener: () => {}, removeEventListener: () => {} });
  ({ HelpMarkdown } = await import(/* @vite-ignore */ MARKDOWN));
});

const html = (source: string) => renderToStaticMarkup(createElement(HelpMarkdown, { source, onOpen: () => {} }));

describe('a Help section’s Markdown', () => {
  it('draws the text, lists, code and quotes an article uses', () => {
    expect(html('Choose **Import…** and *wait*.\\\nThen `.sql`.')).toBe(
      '<p>Choose <strong>Import…</strong> and <em>wait</em>.<br/>Then <code dir="ltr">.sql</code>.</p>'
    );
    expect(html('3. One\n4. Two')).toBe('<ol start="3"><li>One</li><li>Two</li></ol>');
    expect(html('- One\n  - Inner\n- Two')).toBe('<ul><li>One<ul><li>Inner</li></ul></li><li>Two</li></ul>');
    expect(html('- One\n\n  More')).toBe('<ul><li><p>One</p><p>More</p></li></ul>');
    expect(html('- One\n\n- Two')).toBe('<ul><li><p>One</p></li><li><p>Two</p></li></ul>');
    expect(html('```sh\nnpm <b>\n```')).toBe('<pre dir="ltr" tabindex="0"><code>npm &lt;b&gt;</code></pre>');
    expect(html('> Note\n\n---')).toBe('<blockquote><p>Note</p></blockquote><hr/>');
  });

  it('puts headings under the section’s own', () => {
    expect(html('### Steps\n\n#### Detail\n\n##### More')).toBe('<h5>Steps</h5><h6>Detail</h6><h6 aria-level="7">More</h6>');
    expect(html('> ## Quoted')).toBe('<blockquote><h5>Quoted</h5></blockquote>');
  });

  it('makes a reference a link the reader follows, and one that isn’t a reference only its words', () => {
    const link = html('[Pictures](help:importing.wordpress#pictures)');
    expect(link).toContain('data-help-link="importing.wordpress#pictures"');
    expect(link).toContain('>Pictures</a>');
    expect(html('[Bad](help:../../package.json)')).toBe('<p>Bad</p>');
  });

  it('never draws HTML, a picture or an address Help does not allow', () => {
    expect(html('<script>alert(1)</script>')).toBe('');
    expect(html('Before <img src=x onerror=alert(1)> after')).toBe('<p>Before  after</p>');
    expect(html('![A cat](https://example.com/cat.png)')).toBe('<p></p>');
    for (const url of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'tel:+15551234', 'siteorigin://open'])
      expect(html(`[Words](${url})`), url).toBe('<p>Words</p>');
  });

  it('draws every section the sample articles have, none of them empty', () => {
    for (const { ref } of listHelpSections(HELP_BUNDLE.content, 'en')) {
      const read = readHelpSection(HELP_BUNDLE.content, ref, 'en');
      if (read.status !== 'ok') throw new Error(`${ref} could not be read`);
      const text = html(read.section.markdown);
      expect(text.replace(/<[^>]*>/g, '').trim(), ref).not.toBe('');
      // No marker, heading ID or other notation of the source is left in the words (a code example may show some).
      expect(text.replace(/<pre.*?<\/pre>/gs, ''), ref).not.toMatch(/destination:|\{#|\*\*/);
    }
  });
});
