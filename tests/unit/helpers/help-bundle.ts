/**
 * Studio Help compiled from the test articles (tests/unit/fixtures/help-docs) and an Arabic translation of one of them,
 * with each part as the JSON text a build installs (help-service.test.ts, help-service-threads.test.ts).
 */
import { compileHelp } from '@shared/help-docs/bundle';
import { readHelpCorpus } from '@shared/help-docs/corpus';
import type { HelpBundle } from '@shared/help-docs/types';
import WORDPRESS from '../fixtures/help-docs/wordpress.md?raw';
import VERSIONS from '../fixtures/help-docs/versions.md?raw';
import BACKUPS from '../fixtures/help-docs/backups.md?raw';
import PICTURES from '../fixtures/help-docs/pictures.md?raw';

const WORDPRESS_AR = `---
id: importing.wordpress
title: استيراد موقع ووردبريس
summary: انقل صفحات موقع ووردبريس إلى Studio.
---

يقرأ Studio ملف تصدير WXR من ووردبريس.

## الاستيراد إلى هذا المشروع {#existing-project}

يضيف الاستيراد إلى ما هو موجود.
`;

function compile(): HelpBundle {
  const corpus = readHelpCorpus([
    { path: 'en/importing/wordpress.md', source: WORDPRESS },
    { path: 'en/history/versions.md', source: VERSIONS },
    { path: 'en/importing/backups.md', source: BACKUPS },
    { path: 'en/media/pictures.md', source: PICTURES },
    { path: 'ar/importing/wordpress.md', source: WORDPRESS_AR }
  ]);
  if (corpus.problems.length) throw new Error(`The test articles have problems: ${JSON.stringify(corpus.problems)}`);
  return compileHelp(corpus);
}

export const HELP_BUNDLE = compile();

/** Each part's JSON text. */
export const HELP_FILES = {
  catalogue: JSON.stringify(HELP_BUNDLE.catalogue),
  content: JSON.stringify(HELP_BUNDLE.content),
  index: JSON.stringify(HELP_BUNDLE.index)
};
