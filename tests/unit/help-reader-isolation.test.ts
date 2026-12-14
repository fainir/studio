/**
 * Reading a Help section loads nothing of search (#5785): not the tokenizer, the search code, the compiler, the
 * article parser or the Markdown and YAML libraries behind it, nor, through the main process's Help service, its search
 * thread's task (#5803). Each is replaced by a stand-in that records being loaded, and the reader is imported fresh and
 * used on content written out by hand, with no index anywhere.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { packHelp, type HelpSemanticEntry } from '@shared/help-docs/package';
import type { HelpContent } from '@shared/help-docs/types';
import type { ThreadHandle } from '../../src/main/thread-pool';

const HEAVY = [
  '@shared/help-docs/tokenize',
  '@shared/help-docs/search',
  '@shared/help-docs/hybrid',
  '@shared/help-docs/bundle',
  '@shared/help-docs/article',
  '@shared/help-docs/corpus',
  'js-yaml',
  'mdast-util-from-markdown',
  // The main process's Help search, which lives on a thread of its own (#5803).
  '../../src/main/help/engine',
  '../../src/main/thread-tasks/help-search',
  // The semantic data and its scorer (#5804).
  '@shared/help-docs/semantic',
  '@shared/help-search/shimmer/scorer',
  '@shared/help-search/shimmer/tokenizer',
  '../../src/main/help/semantic'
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

  // The installed Help (#5789): opening it for a reader reads the manifest and the content, and loads nothing of search.
  it('opens the installed content without loading the tokenizer, the index code or a parser', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'help-isolation-'));
    try {
      const index = { docs: [], terms: [], postings: [], forms: [], formTerms: [], labels: [], labelDocs: [] };
      // The reader never asks what the manifest says of the semantic data, so it can say nothing.
      const { files } = packHelp({ catalogue: { sections: [] }, content: CONTENT, index }, '1.0.0', {} as HelpSemanticEntry);
      // Only the manifest and the content are there: the reader must not need the others.
      for (const f of files) if (f.file === 'manifest.json' || f.file === 'content.json') writeFileSync(join(dir, f.file), f.text);
      vi.resetModules();
      const loaded: string[] = [];
      for (const id of HEAVY)
        vi.doMock(id, () => {
          loaded.push(id);
          return {};
        });
      const { openHelpContent } = await import('../../src/main/help/resources');
      const { readHelpSection } = await import('@shared/help-docs/reader');
      const opened = await openHelpContent(dir, '1.0.0');
      if (opened.status !== 'ok') throw new Error(opened.problems.join('\n'));
      expect(opened.value.content).toEqual(CONTENT);
      expect(readHelpSection(opened.value.content, 'importing.wordpress', 'en')).toMatchObject({ status: 'ok' });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(loaded).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('lists and reads through the main process’s Help service without loading any of them or starting a thread', async () => {
    vi.resetModules();
    const loaded: string[] = [];
    for (const id of HEAVY)
      vi.doMock(id, () => {
        loaded.push(id);
        return {};
      });
    const { createHelpService } = await import('../../src/main/help/service');
    const spawn = vi.fn<() => ThreadHandle>();
    const index = { docs: [], terms: [], postings: [], forms: [], formTerms: [], labels: [], labelDocs: [] };
    // The reader never opens the semantic data, so the manifest's entry for it is not needed here.
    const { files } = packHelp({ catalogue: { sections: [] }, content: CONTENT, index }, '1.0.0', {} as HelpSemanticEntry);
    const service = createHelpService({
      resources: { dir: '/help', appVersion: '1.0.0' },
      spawn,
      readText: async (path) => files.find((f) => path.endsWith(f.file))!.text
    });
    try {
      await expect(service.list('en')).resolves.toHaveLength(2);
      await expect(service.read('importing.wordpress#existing-project', 'en')).resolves.toMatchObject({ status: 'ok' });
      await expect(service.search({ text: ' … ', locale: 'en' })).resolves.toEqual([]);
    } finally {
      service.stop();
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(loaded).toEqual([]);
    expect(spawn).not.toHaveBeenCalled();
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
