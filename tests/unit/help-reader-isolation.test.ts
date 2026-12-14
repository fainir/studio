/**
 * Reading a Help section loads nothing of search (#5785): not the tokenizer, the search code, the compiler, the
 * article parser or the Markdown and YAML libraries behind it. Each is replaced by a stand-in that records being loaded,
 * and the reader is imported fresh and used on content written out by hand, with no index anywhere.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HelpContent } from '@shared/help-docs/types';

const HEAVY = [
  '@shared/help-docs/tokenize',
  '@shared/help-docs/search',
  '@shared/help-docs/bundle',
  '@shared/help-docs/article',
  '@shared/help-docs/corpus',
  'js-yaml',
  'mdast-util-from-markdown'
];

const CONTENT: HelpContent = {
  locales: [
    {
      locale: 'en',
      articles: [
        {
          id: 'importing.wordpress',
          title: 'Import a WordPress site',
          summary: 'Bring a WordPress site into Studio.',
          sections: [
            {
              ref: 'importing.wordpress',
              anchor: null,
              heading: 'Import a WordPress site',
              markdown: 'Opening.',
              text: 'Opening.',
              destinations: []
            },
            {
              ref: 'importing.wordpress#existing-project',
              anchor: 'existing-project',
              heading: 'Import into this project',
              markdown: 'Choose **Import**.',
              text: 'Choose Import.',
              destinations: ['import.wordpress']
            }
          ]
        }
      ]
    }
  ]
};

afterEach(() => {
  for (const id of HEAVY) vi.doUnmock(id);
  vi.resetModules();
});

describe('the Help section reader', () => {
  it('reads a section without loading the tokenizer, the index code or a parser', async () => {
    vi.resetModules();
    const loaded: string[] = [];
    for (const id of HEAVY)
      vi.doMock(id, () => {
        loaded.push(id);
        return {};
      });
    const { readHelpSection } = await import('@shared/help-docs/reader');
    expect(readHelpSection(CONTENT, 'importing.wordpress#existing-project', 'ar')).toEqual({
      status: 'ok',
      section: {
        ref: 'importing.wordpress#existing-project',
        article: 'importing.wordpress',
        anchor: 'existing-project',
        articleTitle: 'Import a WordPress site',
        heading: 'Import into this project',
        locale: 'en',
        markdown: 'Choose **Import**.',
        text: 'Choose Import.',
        destinations: ['import.wordpress']
      }
    });
    expect(readHelpSection(CONTENT, 'importing.wordpress#gone', 'en')).toEqual({
      status: 'unavailable',
      ref: 'importing.wordpress#gone',
      reason: 'unknown'
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loaded).toEqual([]);
  });

  it('notices when one of them is loaded', async () => {
    vi.resetModules();
    const loaded: string[] = [];
    vi.doMock('@shared/help-docs/tokenize', () => {
      loaded.push('tokenize');
      return {};
    });
    // Search does load the tokenizer, so the stand-in above sees it.
    await import('@shared/help-docs/search').catch(() => undefined);
    expect(loaded).toEqual(['tokenize']);
  });
});
