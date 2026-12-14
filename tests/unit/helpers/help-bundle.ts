/**
 * Studio Help compiled from the test articles (tests/unit/fixtures/help-docs) and an Arabic translation of one of them,
 * and the files a build installs it as (help-service.test.ts, help-service-threads.test.ts, help-requests.test.ts).
 */
import { compileHelp } from '@shared/help-docs/bundle';
import { readHelpCorpus } from '@shared/help-docs/corpus';
import { HELP_MANIFEST_FILE, HELP_PART_FILES, packHelp, type HelpPart, type HelpSemanticEntry } from '@shared/help-docs/package';
import type { HelpBundle } from '@shared/help-docs/types';
import { sha256Hex } from '@shared/sha256';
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

/** The Studio version the test Help is packed for. */
export const HELP_VERSION = '1.0.0';

/**
 * The test Help's files by name, as a build installs them. A part given in `parts` is written as that text instead, under
 * a manifest that names it as it is: data a build got wrong, rather than a file changed since.
 */
export function helpFiles(parts: Partial<Record<HelpPart, string>> = {}): Record<string, string> {
  // Without the semantic data (built from the pinned model, which tests don't load), the manifest names none of it.
  const { manifest, files } = packHelp(HELP_BUNDLE, HELP_VERSION, {} as HelpSemanticEntry);
  const out = Object.fromEntries(files.map((f) => [f.file, f.text]));
  const named = structuredClone(manifest);
  for (const [part, text] of Object.entries(parts) as Array<[HelpPart, string]>) {
    out[HELP_PART_FILES[part]] = text;
    named.files[part] = { ...named.files[part], sha256: sha256Hex(text), bytes: Buffer.byteLength(text) };
  }
  return { ...out, [HELP_MANIFEST_FILE]: JSON.stringify(named) };
}
