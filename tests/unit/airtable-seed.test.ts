/**
 * The Airtable seed's script (scripts/import-corpus/airtable-markdown.ts, #5597): the reference content as the Markdown
 * an Airtable rich text field holds. What Airtable made of it was recorded (tests/import-corpus/airtable/blog/), and
 * these keep the seed to that recording as a sync reads it: Airtable writes the same text its own way (no escapes, a
 * link whose words are its address as `<address>`, a newline at the end), which reads the same.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { toAirtableMarkdown } from '../../scripts/import-corpus/airtable-markdown';
import { markdownRichText } from '../../src/main/sources/richtext';

const REF = 'tests/import-corpus/reference';
const RECORDING = 'tests/import-corpus/airtable/blog/bodies/baseline-1.json';
const body = (file: string) => readFileSync(`${REF}/${file}`, 'utf8').replace(/^---\n[\s\S]*?\n---\n?/, '');

type AirRecord = { fields: { Slug: string; Body?: string; Draft?: boolean; Gallery?: { filename: string }[] } };
const recorded = (JSON.parse(readFileSync(RECORDING, 'utf8')) as { records: AirRecord[] }).records;
const manifest = JSON.parse(readFileSync(`${REF}/manifest.json`, 'utf8')) as {
  posts: { file: string; slug: string; status: string }[];
  pictures: { missing: string[] };
};

describe('the Airtable seed', () => {
  it('writes each post’s text as the recording holds it, read as a sync reads it', () => {
    // Every post once, its Draft box ticked where it isn't published.
    expect(recorded.map((r) => r.fields.Slug).sort()).toEqual(manifest.posts.map((p) => p.slug).sort());
    for (const p of manifest.posts) {
      const r = recorded.find((x) => x.fields.Slug === p.slug)!;
      expect(r.fields.Draft === true, p.slug).toBe(p.status !== 'published');
      expect(markdownRichText(toAirtableMarkdown(body(p.file)).markdown), p.slug).toEqual(markdownRichText(r.fields.Body ?? ''));
    }
  });

  it('attaches each picture a post shows to its Gallery, the missing one aside', () => {
    for (const p of manifest.posts) {
      const shown = toAirtableMarkdown(body(p.file)).pictures.map((src) => basename(src));
      const attached = (recorded.find((x) => x.fields.Slug === p.slug)!.fields.Gallery ?? []).map((a) => a.filename);
      expect(attached, p.slug).toEqual(shown.filter((name) => !manifest.pictures.missing.includes(name)));
    }
  });
});
