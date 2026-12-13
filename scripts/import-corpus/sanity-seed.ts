/**
 * Makes an empty Sanity dataset hold the import corpus's reference posts (#5589), as the Sanity seed (#5597), so its
 * query replies can be recorded (`record.ts`, #5607). It writes through Sanity's HTTP API with an Editor token kept in a
 * file (mode 0600, never printed), and deletes nothing it didn't make:
 *
 *   npx tsx scripts/import-corpus/sanity-seed.ts fill    --project <id> [--dataset production] [--state .tmp/sanity-seed]
 *   npx tsx scripts/import-corpus/sanity-seed.ts change  # before the recorder's `changed` capture
 *   npx tsx scripts/import-corpus/sanity-seed.ts delete  # before its `deleted` capture
 *   npx tsx scripts/import-corpus/sanity-seed.ts restore # puts both back
 *
 * The token is read from `<state>/token` (made in the project's API settings, and deleted there after). `fill` uploads
 * the pictures and creates the authors, categories (with a parent) and posts, each post in a transaction of its own and
 * in the manifest's order, so a query ordered by `_createdAt` reads them as the reference lists them. A post that isn't
 * published is a draft (`drafts.` before its ID), which a query of published documents leaves out.
 * tests/import-corpus/sanity/README.md says what Sanity can't hold.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { toPortableText } from './sanity-portable-text';

const REF = resolve(dirname(fileURLToPath(import.meta.url)), '../../tests/import-corpus/reference');
const CHANGED = 'compost-heap';
const DELETED = 'harvest-supper';
const API = 'v2021-10-21';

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
type State = { project: string; dataset: string; deleted?: Record<string, unknown> };

const args = process.argv.slice(2);
const option = (name: string, fallback?: string) => {
  const at = args.indexOf(`--${name}`);
  return at > 0 && args[at + 1] ? args[at + 1]! : fallback;
};
const stateDir = resolve(option('state', '.tmp/sanity-seed')!);
const stateFile = join(stateDir, 'state.json');
const token = () => {
  const file = join(stateDir, 'token');
  if (!existsSync(file)) throw new Error(`No ${file}: save an Editor token there first.`);
  return readFileSync(file, 'utf8').trim();
};
// A project's ID and a dataset's name as Sanity makes them, checked before either goes into an address the token is sent to.
const checked = (s: State): State => {
  if (!/^[a-z0-9-]{1,64}$/.test(s.project)) throw new Error(`${s.project} isn't a Sanity project ID.`);
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(s.dataset)) throw new Error(`${s.dataset} isn't a Sanity dataset name.`);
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

/** A request to the project's API with the token, its reply's JSON given the shape `T` the caller knows the endpoint answers with. */
async function call<T>(s: Pick<State, 'project'>, path: string, init: { json?: unknown; bytes?: Buffer; type?: string } = {}): Promise<T> {
  const headers: Record<string, string> = { authorization: `Bearer ${token()}` };
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  if (init.bytes) headers['content-type'] = init.type ?? 'application/octet-stream';
  const res = await fetch(`https://${s.project}.api.sanity.io/${API}${path}`, {
    method: init.json !== undefined || init.bytes ? 'POST' : 'GET',
    headers,
    body: init.bytes ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path.split('?')[0]}: ${res.status} ${text.slice(0, 600)}`);
  return (text ? JSON.parse(text) : {}) as T;
}
const mutate = (s: State, mutations: unknown[]) => call<unknown>(s, `/data/mutate/${s.dataset}?returnIds=true`, { json: { mutations } });
const query = async <T>(s: State, groq: string): Promise<T> =>
  (await call<{ result: T }>(s, `/data/query/${s.dataset}?query=${encodeURIComponent(groq)}&perspective=raw`)).result;

const ref = (id: string) => ({ _type: 'reference', _ref: id, _key: id });
const TYPE_OF: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic'
};

function read(file: string): { front: Front; body: string } {
  const m = readFileSync(join(REF, file), 'utf8').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file} has no front matter.`);
  return { front: load(m[1]!) as Front, body: m[2]! };
}

async function fill(): Promise<void> {
  const project = option('project');
  if (!project) throw new Error('fill needs --project <id>.');
  const s = checked({ project, dataset: option('dataset', 'production')! });
  if ((await query<number>(s, 'count(*[!string::startsWith(_type, "sanity.") && !(_id in path("_.**"))])')) > 0)
    throw new Error(`${s.dataset} holds documents already: fill needs an empty dataset.`);
  save(s);
  const manifest = JSON.parse(readFileSync(join(REF, 'manifest.json'), 'utf8')) as Manifest;

  // Each picture once; a missing one is a weak reference to an asset since deleted, which Sanity's CDN answers with 404.
  const assets = new Map<string, { _ref: string; _weak?: true }>();
  const refused = new Set<string>();
  for (const name of manifest.pictures.present) {
    const ext = name.slice(name.lastIndexOf('.'));
    try {
      const up = await call<{ document: { _id: string } }>(s, `/assets/images/${s.dataset}?filename=${encodeURIComponent(name)}`, {
        bytes: readFileSync(join(REF, 'posts/pictures', name)),
        type: TYPE_OF[ext]
      });
      assets.set(name, { _ref: up.document._id });
    } catch (e) {
      // Sanity's image pipeline can't decode a HEIC, so Studio can't hold one either: it is left out of its post. Any
      // other picture refused stops the fill, so none goes missing from the dataset unnoticed.
      if (ext !== '.heic' || !/: 422 /.test(String(e))) throw e;
      refused.add(name);
      console.log(`Sanity refused ${name}, so it is left out.`);
    }
  }
  for (const name of manifest.pictures.missing) {
    const hash = createHash('sha1').update(name).digest('hex');
    assets.set(name, { _ref: `image-${hash}-1600x1067-${name.slice(name.lastIndexOf('.') + 1)}`, _weak: true });
  }
  const assetOf = (src: string) => {
    if (refused.has(basename(src))) return null;
    const a = assets.get(basename(src));
    if (!a) throw new Error(`No picture ${src} in the manifest.`);
    return a;
  };

  const authorId = (name: string) => `author-${slugify(name)}`;
  const categoryId = (name: string) => `category-${slugify(name)}`;
  await mutate(
    s,
    manifest.authors.map((name) => ({
      createOrReplace: { _id: authorId(name), _type: 'author', name, slug: { _type: 'slug', current: slugify(name) } }
    }))
  );
  for (const c of manifest.categories)
    await mutate(s, [
      {
        createOrReplace: {
          _id: categoryId(c.name),
          _type: 'category',
          title: c.name,
          slug: { _type: 'slug', current: slugify(c.name) },
          ...(c.parent ? { parent: { _type: 'reference', _ref: categoryId(c.parent) } } : {})
        }
      }
    ]);

  for (const p of manifest.posts) {
    const { front, body } = read(p.file);
    const published = p.status === 'published';
    // Sanity has no private or scheduled document without a paid plan's releases: each is a draft.
    const doc = {
      _id: `${published ? '' : 'drafts.'}post-${slugify(p.slug)}`,
      _type: 'post',
      title: p.title,
      slug: { _type: 'slug', current: p.slug },
      publishedAt: p.date,
      ...(front.description ? { excerpt: front.description } : {}),
      ...(front.image && assetOf(front.image)
        ? { mainImage: { _type: 'image', asset: { _type: 'reference', ...assetOf(front.image)! } } }
        : {}),
      body: toPortableText(body, assetOf),
      authors: p.authors.map((a) => ref(authorId(a))),
      categories: p.categories.map((c) => ref(categoryId(c))),
      ...(p.tags.length ? { tags: p.tags } : {})
    };
    await mutate(s, [{ createOrReplace: doc }]);
    console.log(`Made ${p.slug}${published ? '' : ' as a draft'}.`);
  }
}

/** The published post `slug`'s title, which `change` and `restore` edit. */
const titleOf = async (s: State, slug: string): Promise<string> => {
  const [post] = await query<{ title?: unknown }[]>(s, `*[_id == "post-${slug}"]{title}`);
  if (!post) throw new Error(`${slug} isn't published.`);
  if (typeof post.title !== 'string') throw new Error(`${slug}'s title isn't text.`);
  return post.title;
};

const run: Record<string, () => Promise<void>> = {
  fill,
  async change() {
    const s = state();
    const title = (await titleOf(s, CHANGED)).replace(/ \(updated\)$/, '');
    await mutate(s, [{ patch: { id: `post-${CHANGED}`, set: { title: `${title} (updated)` } } }]);
    console.log(`Changed ${CHANGED}'s title.`);
  },
  async delete() {
    const s = state();
    // Unpublished as Studio does it: the published document goes, and a draft of it stays. `create` refuses the whole
    // transaction if a draft is there already, so unpublished edits are never written over; the post is kept for
    // `restore` only once it is gone.
    const [post] = await query<Record<string, unknown>[]>(s, `*[_id == "post-${DELETED}"]`);
    if (!post) throw new Error(`${DELETED} isn't published.`);
    const { _id, _rev, _updatedAt, ...rest } = post;
    await mutate(s, [{ create: { ...rest, _id: `drafts.${String(_id)}` } }, { delete: { id: _id } }]);
    save({ ...s, deleted: post });
    console.log(`Unpublished ${DELETED}.`);
  },
  async restore() {
    const s = state();
    // The unpublished post first, so a missing changed one never keeps it from coming back.
    if (s.deleted) {
      const { _rev, _updatedAt, ...rest } = s.deleted;
      // `create`, so a post published again since (from Studio) is never written over.
      await mutate(s, [{ create: rest }, { delete: { id: `drafts.${String(rest._id)}` } }]);
      save({ project: s.project, dataset: s.dataset });
    }
    const title = await titleOf(s, CHANGED);
    await mutate(s, [{ patch: { id: `post-${CHANGED}`, set: { title: title.replace(/ \(updated\)$/, '') } } }]);
    console.log('Restored both.');
  }
};

const command = Object.hasOwn(run, args[0] ?? '') ? run[args[0]!] : undefined;
if (!command) {
  console.error('Usage: sanity-seed.ts fill --project <id> [--dataset production] | change | delete | restore [--state .tmp/sanity-seed]');
  process.exit(2);
}
command().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
