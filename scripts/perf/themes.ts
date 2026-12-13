/** Signed catalogues for measuring Browse themes in the built app, with a different picture for every design. */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { CatalogueIndex, CatalogueKit, CatalogueTheme } from '@catalogue/catalogue-index';
import { PACK_FORMAT } from '@catalogue/pack';
import { SCHEMA_VERSION } from '@shared/types';
import { signCatalogueIndex } from '../../src/main/packs/catalogue-index';
import { newPackKeyPair } from '../../src/main/packs/signing';
import { CATALOGUE_INDEX_FILE, FIXTURE_IMAGES_DIR, FIXTURE_KEY_FILE, FIXTURE_KEY_ID } from '../../src/main/packs/theme-catalogue-source';
import { pngChunk } from './fixtures';

const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');

/** A 640 by 400 indexed PNG. The page bands share pixels, each palette (and so each digest) is different. */
function pictures() {
  const width = 640;
  const height = 400;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 3], 8);
  const rows = Buffer.alloc(height * (width + 1));
  for (let y = 0; y < height; y++) rows.fill(y < 50 ? 0 : y < 300 ? 1 : 2, y * (width + 1) + 1, (y + 1) * (width + 1));
  const start = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), pngChunk('IHDR', header)]);
  const end = Buffer.concat([pngChunk('IDAT', deflateSync(rows)), pngChunk('IEND', Buffer.alloc(0))]);
  return (i: number) => {
    const palette = Buffer.from([31, 32, 33, i * 71, (i >> 8) * 43, i * 29, 255, 250, 245]);
    return { width, height, bytes: Buffer.concat([start, pngChunk('PLTE', palette), end]) };
  };
}

const subjects = [
  ['Café', 'hospitality', 'Menu'],
  ['Bakery', 'shop', 'Order'],
  ['Photographer', 'portfolio', 'Portfolio'],
  ['Clinic', 'business', 'Services'],
  ['Journal', 'publication', 'Posts']
] as const;

/** The search finds the last design by a tag and a word in the design's name, ignoring accents. */
export const THEME_QUERY = 'cafe waterfront';

export function writeThemeFixture(dir: string, count: number) {
  const cover = pictures();
  mkdirSync(join(dir, FIXTURE_IMAGES_DIR), { recursive: true });
  const themes: CatalogueTheme[] = [];
  const perTheme = count === 66 ? 5 : 10;
  const publishedAt = '2026-01-01T00:00:00Z';
  for (let start = 0; start < count; start += perTheme) {
    const theme = `collection-${themes.length + 1}`;
    const siteKits: CatalogueKit[] = [];
    const covers = [];
    for (let n = start + 1; n <= Math.min(start + perTheme, count); n++) {
      const [subject, type, page] = subjects[n === count ? 0 : (n - 1) % subjects.length];
      const id = `design-${n}`;
      const name = `${subject} ${n}`;
      siteKits.push({
        id,
        name,
        description: `A welcoming ${subject.toLowerCase()} website with a home page, ${page.toLowerCase()} and directions.`,
        siteTypes: [type],
        tags: ['local', n === count ? 'waterfront' : 'town'],
        samplePictures: true,
        home: 'home',
        pages: [
          { key: 'home', title: 'Home' },
          { key: 'inside', title: page },
          { key: 'visit', title: 'Visit' }
        ]
      });
      const { width, height, bytes } = cover(n);
      const sha256 = sha(bytes);
      writeFileSync(join(dir, FIXTURE_IMAGES_DIR, sha256), bytes);
      covers.push({
        kit: id,
        page: 'home',
        viewport: 'desktop' as const,
        alt: name,
        width,
        height,
        url: `https://themes.example.com/${id}.png`,
        sha256,
        size: bytes.length
      });
    }
    themes.push({
      id: theme,
      name: `Collection ${themes.length + 1}`,
      author: 'SiteOrigin',
      license: 'GPL-3.0-or-later',
      description: 'Friendly designs for small businesses.',
      tags: ['friendly', 'editorial'],
      firstPublishedAt: publishedAt,
      releases: [
        {
          version: '1.0.0',
          digest: sha(theme),
          publishedAt,
          status: 'listed',
          archive: { url: `https://themes.example.com/${theme}.sopack`, size: 500_000, sha256: sha(`${theme}.sopack`) },
          compatibility: { format: PACK_FORMAT, schemaVersion: SCHEMA_VERSION, app: { min: '0.0.1' } },
          offers: {
            siteKits,
            covers,
            fonts: ['Inter', 'Fraunces'],
            styleVariations: [
              { id: 'day', name: 'Day', swatches: ['#ffffff', '#101418'] },
              { id: 'dusk', name: 'Dusk', swatches: ['#121110', '#f2f2f2'] }
            ]
          }
        }
      ]
    });
  }
  const now = Date.now();
  const index: CatalogueIndex = {
    format: 1,
    sequence: 1,
    revoked: [],
    themes,
    issuedAt: new Date(now - 3600_000).toISOString(),
    expiresAt: new Date(now + 86400_000).toISOString()
  };
  const keys = newPackKeyPair();
  writeFileSync(join(dir, CATALOGUE_INDEX_FILE), signCatalogueIndex(index, keys.privateKey, FIXTURE_KEY_ID));
  writeFileSync(join(dir, FIXTURE_KEY_FILE), keys.publicKey);
  // Signing key and dates are fresh. Only the contents (including every picture's digest) identify the fixture.
  return sha(JSON.stringify(themes)).slice(0, 12);
}
