/**
 * Makes a Storyblok space hold the import corpus's reference posts (#5589), as the Storyblok seed (#5597), so its
 * Content Delivery replies can be recorded (`record.ts`, #5607). It writes through Storyblok's Management API with a
 * personal access token kept in a file (mode 0600, never printed), and deletes nothing it didn't make:
 *
 *   npx tsx scripts/import-corpus/storyblok-seed.ts fill    --space <id> [--state .tmp/storyblok-seed]
 *   npx tsx scripts/import-corpus/storyblok-seed.ts key     # a public Content Delivery token, saved to <state>/cda
 *   npx tsx scripts/import-corpus/storyblok-seed.ts change  # before the recorder's `changed` capture
 *   npx tsx scripts/import-corpus/storyblok-seed.ts delete  # before its `deleted` capture
 *   npx tsx scripts/import-corpus/storyblok-seed.ts restore # puts both back
 *   npx tsx scripts/import-corpus/storyblok-seed.ts unkey   # deletes the token `key` made
 *
 * The token is read from `<state>/token` (made in My account › Personal Access Tokens, and deleted there after). `fill`
 * adds the `post`, `author` and `category` blocks, uploads the pictures, and creates the authors and categories (with a
 * parent) in folders of their own and the posts in `blog/`, in the manifest's order. A post that isn't published is
 * saved and never published, which the Content Delivery API's published version leaves out.
 * tests/import-corpus/storyblok/README.md says what Storyblok can't hold.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import sharp from 'sharp';
import { toRichText } from './storyblok-richtext';

const REF = resolve(dirname(fileURLToPath(import.meta.url)), '../../tests/import-corpus/reference');
const MAPI = 'https://mapi.storyblok.com/v1';
const CHANGED = 'compost-heap';
const DELETED = 'harvest-supper';

type Front = { description?: string; image?: string };
type RefPost = {
  file: string;
  title: string;
  slug: string;
  date: string;
  status: string;
  authors: string[];
  categories: string[];
  tags: string[];
};
type Manifest = {
  authors: string[];
  categories: { name: string; parent?: string }[];
  posts: RefPost[];
  pictures: { present: string[]; missing: string[] };
};
type Asset = { id: number | null; filename: string };
type State = { space: string; key?: number };

const args = process.argv.slice(2);
const option = (name: string, fallback?: string) => {
  const at = args.indexOf(`--${name}`);
  return at > 0 && args[at + 1] ? args[at + 1]! : fallback;
};
const stateDir = resolve(option('state', '.tmp/storyblok-seed')!);
const stateFile = join(stateDir, 'state.json');
const token = () => {
  const file = join(stateDir, 'token');
  if (!existsSync(file)) throw new Error(`No ${file}: save a personal access token there first.`);
  return readFileSync(file, 'utf8').trim();
};
// A space's ID as Storyblok makes it, checked before it goes into an address the token is sent to.
const checked = (s: State): State => {
  if (!/^\d{1,20}$/.test(s.space)) throw new Error(`${s.space} isn't a Storyblok space ID.`);
  return s;
};
const state = (): State => {
  if (!existsSync(stateFile)) throw new Error(`No ${stateFile}: run fill first.`);
  return checked(JSON.parse(readFileSync(stateFile, 'utf8')) as State);
};
const save = (s: State) => writeFileSync(stateFile, JSON.stringify(s, null, 2));

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

/** A Management API request with the token, its reply's JSON given the shape `T` the caller knows the endpoint answers with. */
async function call<T>(s: State, method: string, path: string, json?: unknown): Promise<T> {
  // The Management API answers more than a few requests a second with 429: wait and ask again.
  for (let tries = 0; ; tries++) {
    const res = await fetch(`${MAPI}/spaces/${s.space}${path}`, {
      method,
      headers: { authorization: token(), ...(json !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: json !== undefined ? JSON.stringify(json) : undefined
    });
    const text = await res.text();
    if (res.status === 429 && tries < 8) {
      await new Promise((r) => setTimeout(r, 1000 * (tries + 1)));
      continue;
    }
    if (!res.ok) throw new Error(`${method} ${path.split('?')[0]}: ${res.status} ${text.slice(0, 600)}`);
    return (text ? JSON.parse(text) : {}) as T;
  }
}

function read(file: string): { front: Front; body: string } {
  const m = readFileSync(join(REF, file), 'utf8').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file} has no front matter.`);
  return { front: load(m[1]!) as Front, body: m[2]! };
}

/** Uploads one picture as Storyblok's own uploader does: a signed form to its bucket, then `finish_upload`. */
async function upload(s: State, name: string, bytes: Buffer): Promise<{ id: number; filename: string }> {
  let size = '';
  try {
    const m = await sharp(bytes).metadata();
    if (m.width && m.height) size = `${m.width}x${m.height}`;
  } catch {
    // A file sharp can't read (a HEIC without its codec) goes up with no size, as the uploader sends one it can't measure.
  }
  const signed = await call<{ id: number; post_url: string; fields: Record<string, string>; pretty_url: string }>(s, 'POST', '/assets', {
    filename: name,
    ...(size ? { size } : {})
  });
  const form = new FormData();
  for (const [k, v] of Object.entries(signed.fields)) form.append(k, v);
  form.append('file', new Blob([new Uint8Array(bytes)]), name);
  const put = await fetch(signed.post_url, { method: 'POST', body: form });
  if (!put.ok) throw new Error(`Uploading ${name}: ${put.status} ${(await put.text()).slice(0, 300)}`);
  await call(s, 'GET', `/assets/${signed.id}/finish_upload`);
  // The asset as the reply holds it, whether at its top or under `asset`.
  const reply = await call<{ id: number; filename: string } | { asset: { id: number; filename: string } }>(
    s,
    'GET',
    `/assets/${signed.id}`
  );
  const back = 'asset' in reply ? reply.asset : reply;
  return { id: back.id, filename: back.filename.replace(/^https:\/\/s3\.amazonaws\.com\/a\.storyblok\.com/, 'https://a.storyblok.com') };
}

const field = (type: string, pos: number, extra: Record<string, unknown> = {}) => ({ type, pos, ...extra });

async function fill(): Promise<void> {
  const space = option('space');
  if (!space) throw new Error('fill needs --space <id>.');
  const s = checked({ space });
  // A public token still tracked would be forgotten with the space it was made for, and left live.
  if (existsSync(stateFile) && (JSON.parse(readFileSync(stateFile, 'utf8')) as State).key)
    throw new Error('A public token is saved already: run unkey before fill.');
  const { stories } = await call<{ stories: { full_slug: string }[] }>(s, 'GET', '/stories?per_page=100');
  if (stories.some((x) => /^(blog|authors|categories)(\/|$)/.test(x.full_slug)))
    throw new Error('The space holds blog, authors or categories stories already: fill needs a space without them.');
  save(s);
  const manifest = JSON.parse(readFileSync(join(REF, 'manifest.json'), 'utf8')) as Manifest;

  // The blocks, as a developer would make them in the Block library.
  const blocks: Record<string, Record<string, unknown>> = {
    author: { name: field('text', 0, { required: true }) },
    category: {
      title: field('text', 0, { required: true }),
      parent: field('option', 1, { source: 'internal_stories', folder_slug: 'categories/', filter_content_type: ['category'] })
    },
    post: {
      title: field('text', 0, { required: true }),
      excerpt: field('textarea', 1),
      published_date: field('datetime', 2),
      featured_image: field('asset', 3, { filetypes: ['images'] }),
      body: field('richtext', 4),
      authors: field('options', 5, { source: 'internal_stories', folder_slug: 'authors/', filter_content_type: ['author'] }),
      categories: field('options', 6, { source: 'internal_stories', folder_slug: 'categories/', filter_content_type: ['category'] })
    }
  };
  for (const [name, schema] of Object.entries(blocks))
    await call(s, 'POST', '/components', {
      component: { name, display_name: name[0]!.toUpperCase() + name.slice(1), schema, is_root: true }
    });

  // Each picture once. A missing one is an asset uploaded and then deleted, as an author deleting it from the library
  // leaves the posts that use it.
  const assets = new Map<string, Asset>();
  for (const name of [...manifest.pictures.present, ...manifest.pictures.missing]) {
    const present = manifest.pictures.present.includes(name);
    const bytes = present
      ? readFileSync(join(REF, 'posts/pictures', name))
      : await sharp({ create: { width: 1600, height: 1067, channels: 3, background: '#7a9a5a' } })
          .jpeg()
          .toBuffer();
    const a = await upload(s, name, bytes);
    if (!present) await call(s, 'DELETE', `/assets/${a.id}`);
    assets.set(name, a);
    console.log(`Uploaded ${name}${present ? '' : ', then deleted it'}.`);
  }
  const assetOf = (src: string): Asset => {
    const a = assets.get(basename(src));
    if (!a) throw new Error(`No picture ${src} in the manifest.`);
    return a;
  };

  const folder = async (name: string, slug: string) =>
    (
      await call<{ story: { id: number } }>(s, 'POST', '/stories', {
        story: { name, slug, is_folder: true, content: { component: 'folder' } }
      })
    ).story.id;
  const story = async (body: Record<string, unknown>, publish: boolean) =>
    (await call<{ story: { id: number; uuid: string } }>(s, 'POST', '/stories', { story: body, ...(publish ? { publish: 1 } : {}) })).story;

  const authorsFolder = await folder('Authors', 'authors');
  const categoriesFolder = await folder('Categories', 'categories');
  const blogFolder = await folder('Blog', 'blog');
  const authorUuid = new Map<string, string>();
  for (const name of manifest.authors)
    authorUuid.set(
      name,
      (await story({ name, slug: slugify(name), parent_id: authorsFolder, content: { component: 'author', name } }, true)).uuid
    );
  const categoryUuid = new Map<string, string>();
  for (const c of manifest.categories)
    categoryUuid.set(
      c.name,
      (
        await story(
          {
            name: c.name,
            slug: slugify(c.name),
            parent_id: categoriesFolder,
            content: { component: 'category', title: c.name, ...(c.parent ? { parent: categoryUuid.get(c.parent) } : {}) }
          },
          true
        )
      ).uuid
    );

  for (const p of manifest.posts) {
    const { front, body } = read(p.file);
    const published = p.status === 'published';
    const image = front.image ? assetOf(front.image) : null;
    // Storyblok schedules a publication on paid plans only, and has no private story: each is saved and never published.
    await story(
      {
        name: p.title,
        slug: slugify(p.slug),
        parent_id: blogFolder,
        tag_list: p.tags,
        content: {
          component: 'post',
          title: p.title,
          excerpt: front.description ?? '',
          published_date: `${p.date.slice(0, 10)} 00:00`,
          featured_image: {
            id: image?.id ?? null,
            alt: '',
            name: '',
            focus: '',
            title: '',
            filename: image?.filename ?? '',
            copyright: '',
            fieldtype: 'asset',
            is_external_url: false
          },
          body: toRichText(body, assetOf),
          authors: p.authors.map((a) => authorUuid.get(a)!),
          categories: p.categories.map((c) => categoryUuid.get(c)!)
        }
      },
      published
    );
    console.log(`Made ${p.slug}${published ? '' : ', unpublished'}.`);
  }
}

/** The story at `blog/<slug>`, as the Management API holds it. */
const post = async (s: State, slug: string) => {
  const { stories } = await call<{ stories: { id: number; full_slug: string }[] }>(
    s,
    'GET',
    `/stories?with_slug=${encodeURIComponent(`blog/${slug}`)}`
  );
  const found = stories.find((x) => x.full_slug === `blog/${slug}`);
  if (!found) throw new Error(`No story blog/${slug}.`);
  return (
    await call<{ story: { id: number; name: string; content: { title: string } & Record<string, unknown> } }>(
      s,
      'GET',
      `/stories/${found.id}`
    )
  ).story;
};
const retitle = async (s: State, slug: string, title: (t: string) => string) => {
  const p = await post(s, slug);
  const t = title(p.content.title.replace(/ \(updated\)$/, ''));
  await call(s, 'PUT', `/stories/${p.id}`, { story: { name: t, content: { ...p.content, title: t } }, publish: 1 });
};

const run: Record<string, () => Promise<void>> = {
  fill,
  async key() {
    const s = state();
    // One token at a time: a second would leave the first live with nothing to delete it by.
    if (s.key) throw new Error('A public token is saved already: run unkey first.');
    const made = await call<{ api_key: { id: number; token: string } }>(s, 'POST', '/api_keys', {
      api_key: { access: 'public', name: 'Import corpus recording (delete after)' }
    });
    writeFileSync(join(stateDir, 'cda'), made.api_key.token, { mode: 0o600 });
    save({ ...s, key: made.api_key.id });
    console.log(`Saved a public token to ${join(stateDir, 'cda')}.`);
  },
  async unkey() {
    const s = state();
    if (!s.key) throw new Error('No token to delete: key made none.');
    await call(s, 'DELETE', `/api_keys/${s.key}`);
    save({ space: s.space });
    console.log('Deleted the public token.');
  },
  async change() {
    await retitle(state(), CHANGED, (t) => `${t} (updated)`);
    console.log(`Changed ${CHANGED}'s title.`);
  },
  async delete() {
    const s = state();
    await call(s, 'GET', `/stories/${(await post(s, DELETED)).id}/unpublish`);
    console.log(`Unpublished ${DELETED}.`);
  },
  async restore() {
    const s = state();
    await call(s, 'GET', `/stories/${(await post(s, DELETED)).id}/publish`);
    await retitle(s, CHANGED, (t) => t);
    console.log('Restored both.');
  }
};

const command = Object.hasOwn(run, args[0] ?? '') ? run[args[0]!] : undefined;
if (!command) {
  console.error('Usage: storyblok-seed.ts fill --space <id> | key | change | delete | restore | unkey [--state .tmp/storyblok-seed]');
  process.exit(2);
}
command().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
