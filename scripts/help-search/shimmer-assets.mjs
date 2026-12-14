#!/usr/bin/env node
/**
 * Check or refresh the pinned Shimmer assets in resources/help-search/shimmer/ (#5773). Run by hand, never by a build
 * or a test, which read the committed files offline.
 *
 *   node scripts/help-search/shimmer-assets.mjs --check
 *     Hash the committed files against source.json. No network.
 *   node scripts/help-search/shimmer-assets.mjs --download
 *     Fetch the files at source.json's revision and keep them only if every size and hash matches.
 *   node scripts/help-search/shimmer-assets.mjs --download --revision <40-character commit>
 *     Move to another revision: fetch its files and write their sizes and hashes to source.json, so the change is
 *     reviewed as a diff. Then regenerate the reference data (docs/help-search-shimmer.md).
 *
 * Only config.json, model.safetensors and tokenizer.json are fetched. The repository's sparse_encoder.py is remote
 * code for Sentence Transformers and is never downloaded or run.
 */
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../resources/help-search/shimmer');
const FILES = ['config.json', 'model.safetensors', 'tokenizer.json'];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const readSource = () => JSON.parse(readFileSync(join(DIR, 'source.json'), 'utf8'));

function check() {
  const source = readSource();
  let ok = true;
  for (const name of FILES) {
    const bytes = readFileSync(join(DIR, name));
    const expected = source.files[name];
    const matches = expected && bytes.length === expected.bytes && sha256(bytes) === expected.sha256;
    console.log(`${matches ? 'ok' : 'MISMATCH'}  ${name}  ${bytes.length} B  ${sha256(bytes)}`);
    ok &&= Boolean(matches);
  }
  return ok;
}

async function download(revision) {
  const source = readSource();
  const pinned = revision === undefined || revision === source.revision;
  revision ??= source.revision;
  if (!/^[0-9a-f]{40}$/.test(revision)) throw new Error('--revision must be a full 40-character commit hash');
  const fetched = {};
  for (const name of FILES) {
    const url = `https://huggingface.co/${source.repo}/resolve/${revision}/${name}`;
    const response = await fetch(url, { redirect: 'follow' });
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    const expected = source.files[name];
    if (pinned && (bytes.length !== expected.bytes || sha256(bytes) !== expected.sha256)) {
      throw new Error(`${name} at ${revision} does not match source.json; nothing was written`);
    }
    fetched[name] = bytes;
  }
  // Staged in a directory of its own, created fresh, then moved into place on the same filesystem.
  const staging = mkdtempSync(join(DIR, '.download-'));
  try {
    for (const [name, bytes] of Object.entries(fetched)) writeFileSync(join(staging, name), bytes, { flag: 'wx' });
    for (const name of Object.keys(fetched)) renameSync(join(staging, name), join(DIR, name));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
  if (!pinned) {
    source.revision = revision;
    source.url = `https://huggingface.co/${source.repo}/tree/${revision}`;
    for (const [name, bytes] of Object.entries(fetched)) source.files[name] = { bytes: bytes.length, sha256: sha256(bytes) };
    writeFileSync(join(DIR, 'source.json'), `${JSON.stringify(source, null, 2)}\n`);
    console.log(`Moved to ${revision}. Review source.json, then regenerate the reference data.`);
  }
  return check();
}

const args = process.argv.slice(2);
const at = args.indexOf('--revision');
const revision = at >= 0 ? args[at + 1] : undefined;
if (at >= 0 && (!revision || revision.startsWith('--'))) {
  console.error('--revision needs a full commit hash');
  process.exit(2);
}
if (args.includes('--check')) process.exit(check() ? 0 : 1);
else if (args.includes('--download')) process.exit((await download(revision)) ? 0 : 1);
else {
  console.error('Usage: shimmer-assets.mjs --check | --download [--revision <commit>]');
  process.exit(2);
}
