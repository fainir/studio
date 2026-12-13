/**
 * Makes a local Strapi 5 hold the import corpus's reference content (#5589), as the Strapi seed (#5597), so its REST
 * replies can be recorded (`record.ts`, #5607). Strapi runs locally with no account:
 *
 *   npx create-strapi-app@latest strapi-seed --skip-cloud --no-run --dbclient=sqlite --no-example --ts --use-npm
 *   npx tsx scripts/import-corpus/strapi-seed.ts schema --project ../strapi-seed   # then build and start Strapi
 *   npx tsx scripts/import-corpus/strapi-seed.ts fill   [--url http://127.0.0.1:1337] [--state .tmp/strapi-seed]
 *   npx tsx scripts/import-corpus/strapi-seed.ts change # before the recorder's `changed` capture
 *   npx tsx scripts/import-corpus/strapi-seed.ts delete # before its `deleted` capture
 *
 * `schema` writes five collection types into the project: posts, pages, authors, categories (with a parent) and tags,
 * and takes SVG off the uploads the project refuses.
 * `fill`, on a Strapi with no admin yet, registers a made-up admin, makes a full-access token to fill with and a
 * read-only one to record with, uploads the pictures and creates every entry. The admin's password and both tokens go to
 * `<state>/keys.json` (mode 0600, never printed): `STRAPI_TOKEN` for the recorder is its `readOnly` token.
 * tests/import-corpus/strapi/README.md says what Strapi can't hold.
 */
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import sharp from 'sharp';
import { toBlocks, type Media } from './strapi-blocks';

const REF = resolve(dirname(fileURLToPath(import.meta.url)), '../../tests/import-corpus/reference');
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
  pictures?: string[];
};
type RefPage = { file: string; title: string; slug: string; parent?: string; order: number };
type Manifest = {
  authors: string[];
  categories: { name: string; parent?: string }[];
  posts: RefPost[];
  pages: RefPage[];
  pictures: { present: string[]; missing: string[] };
};
type Keys = { url: string; admin: { email: string; password: string }; fullAccess: string; readOnly: string };

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at > 0 && args[at + 1] ? args[at + 1]! : fallback;
};
const url = option('url', 'http://127.0.0.1:1337').replace(/\/$/, '');
const state = resolve(option('state', '.tmp/strapi-seed'));
const keysFile = join(state, 'keys.json');

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// ---------------------------------------------------------------------------------------------------------------------
// The content types.

const relation = (target: string, kind: 'manyToMany' | 'manyToOne') => ({
  type: 'relation',
  relation: kind,
  target: `api::${target}.${target}`
});
const TYPES: Record<string, { plural: string; display: string; draftAndPublish: boolean; attributes: Record<string, unknown> }> = {
  author: {
    plural: 'authors',
    display: 'Author',
    draftAndPublish: false,
    attributes: { name: { type: 'string', required: true }, slug: { type: 'uid', targetField: 'name' } }
  },
  category: {
    plural: 'categories',
    display: 'Category',
    draftAndPublish: false,
    attributes: {
      name: { type: 'string', required: true },
      slug: { type: 'uid', targetField: 'name' },
      parent: relation('category', 'manyToOne')
    }
  },
  tag: {
    plural: 'tags',
    display: 'Tag',
    draftAndPublish: false,
    attributes: { name: { type: 'string', required: true }, slug: { type: 'uid', targetField: 'name' } }
  },
  post: {
    plural: 'posts',
    display: 'Post',
    draftAndPublish: true,
    attributes: {
      title: { type: 'string', required: true },
      slug: { type: 'uid', targetField: 'title' },
      date: { type: 'date' },
      excerpt: { type: 'text' },
      body: { type: 'blocks' },
      cover: { type: 'media', multiple: false, allowedTypes: ['images'] },
      authors: relation('author', 'manyToMany'),
      categories: relation('category', 'manyToMany'),
      tags: relation('tag', 'manyToMany')
    }
  },
  page: {
    plural: 'pages',
    display: 'Page',
    draftAndPublish: true,
    attributes: {
      title: { type: 'string', required: true },
      slug: { type: 'uid', targetField: 'title' },
      body: { type: 'blocks' },
      order: { type: 'integer' },
      parent: relation('page', 'manyToOne')
    }
  }
};

function schema(): void {
  const project = resolve(option('project', ''));
  if (!existsSync(join(project, 'package.json'))) throw new Error('Name the Strapi project with --project <folder>.');
  for (const [name, t] of Object.entries(TYPES)) {
    const dir = join(project, 'src/api', name);
    const write = (path: string, text: string) => {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), text);
    };
    write(
      `content-types/${name}/schema.json`,
      JSON.stringify(
        {
          kind: 'collectionType',
          collectionName: t.plural,
          info: { singularName: name, pluralName: t.plural, displayName: t.display },
          options: { draftAndPublish: t.draftAndPublish },
          attributes: t.attributes
        },
        null,
        2
      ) + '\n'
    );
    const factory = (kind: string) =>
      `import { factories } from '@strapi/strapi';\n\nexport default factories.createCore${kind}('api::${name}.${name}');\n`;
    write(`controllers/${name}.ts`, factory('Controller'));
    write(`routes/${name}.ts`, factory('Router'));
    write(`services/${name}.ts`, factory('Service'));
  }
  // The new project's upload settings refuse SVG files; the reference content has an SVG logo, as many sites do.
  const plugins = join(project, 'config/plugins.ts');
  if (existsSync(plugins)) writeFileSync(plugins, readFileSync(plugins, 'utf8').replace(/^\s*'image\/svg\+xml',\n/m, ''));
  console.log(
    `Wrote ${Object.keys(TYPES).length} content types into ${project}/src/api and let it take SVG files. Build and start Strapi, then run fill.`
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Strapi's APIs.

// oxlint-disable-next-line typescript/no-explicit-any -- the seeding script reads loose JSON from the CMS's own API
async function call(path: string, init: { method?: string; json?: unknown; form?: FormData; token?: string } = {}): Promise<any> {
  const headers: Record<string, string> = {};
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  if (init.json !== undefined) headers['content-type'] = 'application/json';
  const method = init.method ?? (init.json !== undefined || init.form ? 'POST' : 'GET');
  const res = await fetch(`${url}${path}`, {
    method,
    headers,
    body: init.form ?? (init.json !== undefined ? JSON.stringify(init.json) : undefined)
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${text.slice(0, 600)}`);
  return res.headers.get('content-type')?.includes('json') && text ? JSON.parse(text) : {};
}

const keys = (): Keys => {
  if (!existsSync(keysFile)) throw new Error(`No ${keysFile}: run fill first.`);
  return JSON.parse(readFileSync(keysFile, 'utf8')) as Keys;
};

function read(file: string): { front: Front; body: string } {
  const m = readFileSync(join(REF, file), 'utf8').match(/^---\n([\s\S]*?)\n---\n?([\s\S]*)$/);
  if (!m) throw new Error(`${file} has no front matter.`);
  return { front: load(m[1]!) as Front, body: m[2]! };
}

async function fill(): Promise<void> {
  const manifest = JSON.parse(readFileSync(join(REF, 'manifest.json'), 'utf8')) as Manifest;
  const init = await call('/admin/init');
  if (init.data?.hasAdmin) throw new Error(`${url} has an admin already: fill needs a fresh Strapi.`);

  // A made-up admin: the recorder keeps example.com addresses as they are, and the REST API never shows them.
  const admin = { email: 'editor@example.com', password: `Hs1-${randomBytes(15).toString('base64url')}` };
  mkdirSync(state, { recursive: true });
  writeFileSync(keysFile, JSON.stringify({ url, admin, fullAccess: '', readOnly: '' } satisfies Keys, null, 2), { mode: 0o600 });
  const registered = await call('/admin/register-admin', {
    json: { firstname: 'Hillside', lastname: 'Editor', email: admin.email, password: admin.password }
  });
  const jwt: string = registered.data.token;
  const token = async (name: string, type: 'full-access' | 'read-only'): Promise<string> =>
    (await call('/admin/api-tokens', { token: jwt, json: { name, description: 'The import corpus (#5597)', type, lifespan: null } })).data
      .accessKey;
  const fullAccess = await token('Seed', 'full-access');
  const readOnly = await token('Import corpus recorder', 'read-only');
  writeFileSync(keysFile, JSON.stringify({ url, admin, fullAccess, readOnly } satisfies Keys, null, 2));
  chmodSync(keysFile, 0o600);
  const api = (path: string, init: { method?: string; json?: unknown; form?: FormData } = {}) =>
    call(`/api/${path}`, { ...init, token: fullAccess });

  // Each picture once; a missing one keeps the record Blocks would hold of a file since deleted from the library.
  const media = new Map<string, Media & { id: number }>();
  for (const name of manifest.pictures.present) {
    const file = join(REF, 'posts/pictures', name);
    const form = new FormData();
    form.append('files', new Blob([readFileSync(file)]), name);
    const [up] = await api('upload', { form });
    // Strapi measures neither an SVG nor a HEIC, and a picture in Blocks must say its size.
    if (up.width == null || up.height == null) {
      const { width, height } = await sharp(file).metadata();
      Object.assign(up, { width, height });
    }
    media.set(name, up);
  }
  const now = new Date().toISOString();
  const picture = (src: string): Media => {
    const name = basename(src);
    const ext = name.slice(name.lastIndexOf('.'));
    // A missing picture is the copy Blocks keep of a file since deleted from the media library.
    return (
      media.get(name) ?? {
        name,
        url: `/uploads/${name.replace(/\.[^.]+$/, '')}_deleted${ext}`,
        hash: `${name.replace(/\.[^.]+$/, '')}_deleted`,
        ext,
        mime: 'image/jpeg',
        size: 184.2,
        width: 1600,
        height: 1067,
        formats: null,
        provider: 'local',
        provider_metadata: null,
        previewUrl: null,
        createdAt: now,
        updatedAt: now
      }
    );
  };

  const made = async (plural: string, data: Record<string, unknown>, status?: 'published' | 'draft') =>
    (await api(`${plural}${status ? `?status=${status}` : ''}`, { json: { data } })).data.documentId as string;
  const authors = new Map<string, string>();
  for (const name of manifest.authors) authors.set(name, await made('authors', { name, slug: slugify(name) }));
  const categories = new Map<string, string>();
  for (const c of manifest.categories)
    categories.set(
      c.name,
      await made('categories', { name: c.name, slug: slugify(c.name), ...(c.parent ? { parent: categories.get(c.parent) } : {}) })
    );
  const tags = new Map<string, string>();
  for (const name of new Set(manifest.posts.flatMap((p) => p.tags))) tags.set(name, await made('tags', { name, slug: slugify(name) }));

  for (const p of manifest.posts) {
    const { front, body } = read(p.file);
    const cover = front.image ? media.get(basename(front.image)) : undefined;
    // Strapi has no private or scheduled entry: each is a draft, which the REST API leaves out unless asked.
    await made(
      'posts',
      {
        title: p.title,
        slug: slugify(p.slug),
        date: p.date,
        excerpt: front.description ?? null,
        body: toBlocks(body, picture),
        ...(cover ? { cover: cover.id } : {}),
        authors: p.authors.map((a) => authors.get(a)),
        categories: p.categories.map((c) => categories.get(c)),
        tags: p.tags.map((t) => tags.get(t))
      },
      p.status === 'published' ? 'published' : 'draft'
    );
  }
  const pages = new Map<string, string>();
  // A page after its parent.
  for (let left = [...manifest.pages]; left.length;) {
    const next = left.find((p) => !p.parent || pages.has(p.parent));
    if (!next) throw new Error('A page names a parent the manifest has not.');
    left = left.filter((p) => p !== next);
    const parent = next.parent ? pages.get(next.parent) : undefined;
    pages.set(
      next.slug,
      await made(
        'pages',
        {
          title: next.title,
          slug: next.slug,
          order: next.order,
          body: toBlocks(read(next.file).body, picture),
          ...(parent ? { parent } : {})
        },
        'published'
      )
    );
  }

  const count = async (plural: string, status: string) =>
    (await api(`${plural}?status=${status}&pagination[withCount]=true&pagination[pageSize]=1`)).meta.pagination.total as number;
  console.log(
    `Filled ${url}: ${media.size} pictures uploaded, ${await count('posts', 'published')} posts published and ${(await count('posts', 'draft')) - (await count('posts', 'published'))} drafts, ${pages.size} pages, ${categories.size} categories, ${tags.size} tags, ${authors.size} authors.`
  );
  console.log(`The keys are in ${keysFile}: STRAPI_TOKEN for the recorder is its "readOnly" token.`);
}

async function postBySlug(slug: string, token: string): Promise<{ documentId: string; title: string }> {
  const r = await call(`/api/posts?filters[slug][$eq]=${encodeURIComponent(slug)}&status=published`, { token });
  if (!r.data?.[0]) throw new Error(`No published post ${slug}.`);
  return r.data[0];
}

async function change(): Promise<void> {
  const { fullAccess } = keys();
  const post = await postBySlug(CHANGED, fullAccess);
  await call(`/api/posts/${post.documentId}?status=published`, {
    method: 'PUT',
    token: fullAccess,
    json: { data: { title: `${post.title.replace(/ \(updated\)$/, '')} (updated)` } }
  });
  console.log(`Changed ${CHANGED}'s title. Record the "changed" capture now.`);
}

async function remove(): Promise<void> {
  const { fullAccess } = keys();
  const post = await postBySlug(DELETED, fullAccess);
  await call(`/api/posts/${post.documentId}`, { method: 'DELETE', token: fullAccess });
  console.log(`Deleted ${DELETED}. Record the "deleted" capture now.`);
}

const run = { schema: async () => schema(), fill, change, delete: remove }[args[0] as 'schema' | 'fill' | 'change' | 'delete'];
if (!run) {
  console.error(
    'Usage: strapi-seed.ts schema --project <folder> | fill | change | delete [--url http://127.0.0.1:1337] [--state .tmp/strapi-seed]'
  );
  process.exit(2);
}
run().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
