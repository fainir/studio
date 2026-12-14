/**
 * A collection's comments (#5768, shared/comments.ts): the setting collection.create and collection.update keep, checked
 * against its provider's own settings, with an address of the author's own held to an https origin; the diagnostics a
 * hand edit gets; the assistant asking the author before comments load from such an address (engine/comment-review);
 * SiteOrigin Studio's hidden windows leaving comment services out (quietRequest); and Collection settings' draft.
 * Every provider here is a fixture registered for the test: SiteOrigin Studio ships none yet.
 */
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditOperation } from '@shared/ops';
import type { CollectionComments, ProjectState } from '@shared/types';
import { FIXTURE_COMMENTS, HOSTED_COMMENTS } from './fixtures/comment-adapter';

const env = vi.hoisted(() => ({ userData: '' }));
vi.mock('electron', () => ({ app: { getPath: () => env.userData, isPackaged: false } }));

const { createStarterState } = await import('@catalogue/starters');
const { applyOperations } = await import('@pipeline/apply');
const { validateState } = await import('@pipeline/validate');
const { validateOperation } = await import('@shared/ops');
const comments = await import('@shared/comments');
const { quietRequest } = await import('@shared/integrations');
const { commentHostChange, commentHostText } = await import('@engine/comment-review');
const { formRoutingPrompt, formRoutingQuestion, formRoutingReview } = await import('@engine/form-routing');
const { draftCommentsProblem, draftNewComments, schemaDraftOf, schemaUpdateOp, settleDraft } = await import('@shared/content');
const { ProjectSession } = await import('../../src/main/project/session');

const { checkCollectionComments, commentHost, commentOwnOrigins, forgetCommentHosts, registerCommentAdapter, rememberCommentHosts } =
  comments;

let unregister: Array<() => void> = [];
beforeAll(() => {
  unregister = [registerCommentAdapter(FIXTURE_COMMENTS), registerCommentAdapter(HOSTED_COMMENTS)];
});
afterAll(() => unregister.forEach((u) => u()));

const dirs: string[] = [];
const temp = (name: string) => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), `so-comments-${name}-`)));
  dirs.push(d);
  return d;
};
beforeEach(() => {
  env.userData = temp('userdata');
});
afterEach(() => {
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
  forgetCommentHosts();
});

const HOST = 'https://comments.example.com';
const on = (settings: Record<string, string> = {}, more: Partial<CollectionComments> = {}): CollectionComments => ({
  provider: 'fixture-comments',
  enabled: true,
  clickToLoad: true,
  settings: { host: HOST, siteId: 'blog', ...settings },
  ...more
});

/** The blank starter with a Posts and a News collection. */
function blog(): ProjectState {
  return applyOperations(createStarterState('blank', 'Comments', false), [
    { type: 'collection.create', collectionId: 'posts' },
    { type: 'collection.create', collectionId: 'news', name: 'News' }
  ]).state;
}
const update = (collectionId: string, value: CollectionComments | null): EditOperation =>
  ({ type: 'collection.update', collectionId, comments: value }) as EditOperation;
const withComments = (s: ProjectState, collectionId: string, value: CollectionComments | null) =>
  applyOperations(s, [update(collectionId, value)]).state;

describe('an address of the author’s own comment service', () => {
  it('is kept as its https origin: lower case, an international name in ASCII, the default port left out', () => {
    expect(commentHost('https://Comments.Example.com')).toBe(HOST);
    expect(commentHost(' https://comments.example.com/ ')).toBe(HOST);
    expect(commentHost('HTTPS://comments.example.com:443')).toBe(HOST);
    expect(commentHost('https://comments.example.com:8443')).toBe('https://comments.example.com:8443');
    expect(commentHost('https://kommentare.bücher.example')).toBe('https://kommentare.xn--bcher-kva.example');
  });

  it.each([
    ['plain http', 'http://comments.example.com'],
    ['no scheme', 'comments.example.com'],
    ['a protocol-relative address', '//comments.example.com'],
    ['a path', 'https://comments.example.com/remark42'],
    ['a path the browser would erase', 'https://comments.example.com/a/..'],
    ['a bare query', 'https://comments.example.com?'],
    ['a fragment', 'https://comments.example.com/#x'],
    ['a user name', 'https://admin@comments.example.com'],
    ['a user name and password', 'https://admin:pw@comments.example.com'],
    ['a backslash', 'https://comments.example.com\\evil.example'],
    ['an IPv4 address', 'https://203.0.113.7'],
    ['an IPv4 address in hex', 'https://0xcb.0.113.7'],
    ['an IPv6 address', 'https://[2001:db8::1]'],
    ['localhost', 'https://localhost'],
    ['a name under localhost', 'https://comments.localhost'],
    ['a .local name', 'https://comments.local'],
    ['an .internal name', 'https://comments.corp.internal'],
    ['a name with no dot', 'https://comments'],
    ['a trailing dot', 'https://comments.example.com.'],
    ['port 0', 'https://comments.example.com:0'],
    ['a port too high', 'https://comments.example.com:70000'],
    ['an empty port', 'https://comments.example.com:'],
    ['a javascript: address', 'javascript:alert(1)'],
    ['a space inside', 'https://comments .example.com'],
    ['an underscore', 'https://comm_ents.example.com']
  ])('refuses %s', (_why, value) => {
    expect(commentHost(value)).toBeNull();
  });
});

describe('checking a collection’s comments', () => {
  it('keeps the setting with each value trimmed and the host as its origin, leaving out empty optional settings', () => {
    const c = checkCollectionComments({
      provider: 'fixture-comments',
      enabled: false,
      clickToLoad: false,
      settings: { host: 'HTTPS://Comments.Example.com/', siteId: ' blog ', theme: '  ' }
    });
    expect(c).toEqual({
      ok: true,
      value: { provider: 'fixture-comments', enabled: false, clickToLoad: false, settings: { host: HOST, siteId: 'blog' } }
    });
  });

  it.each([
    [
      'an unknown provider',
      { ...on(), provider: 'disqus' },
      'provider',
      /“disqus” is not a comment provider SiteOrigin Studio has \(fixture-comments, hosted-comments\)/
    ],
    ['a setting the provider has not', on({ secret: 'x' }), 'settings.secret', /has no setting “secret”/],
    ['a required setting left out', { ...on(), settings: { host: HOST } }, 'settings.siteId', /needs its Site ID/],
    [
      'an unsafe host',
      on({ host: 'http://comments.example.com' }),
      'settings.host',
      /Enter the https:\/\/ address your own Fixture Comments is served from/
    ],
    ['a value the provider refuses', on({ siteId: 'my blog' }), 'settings.siteId', /letters, digits, hyphens and underscores/],
    ['a value too long', on({ siteId: 'x'.repeat(41) }), 'settings.siteId', /longer than 40 characters/],
    ['a value on two lines', on({ theme: 'dark\nlight' }), 'settings.theme', /not one line/],
    ['a value that is not text', on({ theme: 3 as never }), 'settings.theme', /not text/],
    ['an on/off that is not true or false', { ...on(), enabled: 'yes' }, 'enabled', /not true or false/],
    ['a key it doesn’t take', { ...on(), consent: true }, undefined, /doesn’t take/]
  ])('refuses %s', (_why, input, field, message) => {
    const c = checkCollectionComments(input);
    expect(c.ok).toBe(false);
    if (c.ok) return;
    expect(c.message).toMatch(message);
    expect(c.field).toBe(field);
  });

  it('names the addresses comments load from only while they are on and usable', () => {
    expect(commentOwnOrigins(on())).toEqual([HOST]);
    expect(commentOwnOrigins(on({}, { enabled: false }))).toEqual([]);
    expect(commentOwnOrigins(on({ host: 'http://comments.example.com' }))).toEqual([]);
    expect(commentOwnOrigins({ provider: 'hosted-comments', enabled: true, clickToLoad: true, settings: { shortname: 'x' } })).toEqual([]);
    expect(commentOwnOrigins(undefined)).toEqual([]);
  });
});

describe('collection.create and collection.update', () => {
  it('keep the setting as checked, and null removes it', () => {
    let s = applyOperations(createStarterState('blank', 'Comments', false), [
      {
        type: 'collection.create',
        collectionId: 'posts',
        comments: on({ host: 'https://Comments.Example.com:443/' }, { clickToLoad: false })
      } as EditOperation
    ]).state;
    expect(s.collections.posts.settings.comments).toEqual({
      provider: 'fixture-comments',
      enabled: true,
      clickToLoad: false,
      settings: { host: HOST, siteId: 'blog' }
    });
    // Turned off, its provider and settings stay; an update that says nothing of comments leaves them as they are.
    s = withComments(s, 'posts', on({}, { enabled: false }));
    s = applyOperations(s, [{ type: 'collection.update', collectionId: 'posts', name: 'Journal' }]).state;
    expect(s.collections.posts.settings.comments).toEqual(on({}, { enabled: false }));
    s = withComments(s, 'posts', null);
    expect(s.collections.posts.settings.comments).toBeUndefined();
  });

  it('are refused, before anything is applied, for comments that can’t be used', () => {
    const op = update('posts', on({ host: 'https://user@comments.example.com' }));
    const v = validateOperation(op);
    expect(v.ok).toBe(false);
    if (!v.ok) expect(v.message).toMatch(/https:\/\/ address your own Fixture Comments/);
    expect(validateOperation(update('posts', { ...on(), provider: 'nobody' })).ok).toBe(false);
    expect(validateOperation(update('posts', on())).ok).toBe(true);
    // The engine refuses it too, for a caller that skips the schema.
    expect(() => applyOperations(blog(), [op])).toThrow(/Posts: Enter the https:\/\/ address/);
  });
});

describe('a hand edit’s comments', () => {
  it('get a warning while they can’t be used, and none once corrected', () => {
    const s = structuredClone(blog());
    s.collections.posts.settings.comments = { ...on(), provider: 'gone-provider' };
    const found = validateState(s).filter((d) => d.code === 'COLLECTION_COMMENTS_INVALID');
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', site: 'comments', owner: { kind: 'collection', id: 'posts' } });
    expect(found[0].message).toMatch(/^The Posts collection: its entries’ pages show no comments until they are corrected or removed/);
    s.collections.posts.settings.comments = on();
    expect(validateState(s).some((d) => d.code === 'COLLECTION_COMMENTS_INVALID')).toBe(false);
  });
});

describe('the comments a batch has load from the author’s own address', () => {
  it('is a change for a new address, a changed one, one turned on again, and one kept under a new provider', () => {
    const none = blog();
    const added = commentHostChange(none, withComments(none, 'posts', on()));
    expect(added?.added).toEqual([{ collection: 'Posts', provider: 'Fixture Comments', hosts: [HOST] }]);
    expect(commentHostText(added!)).toBe(
      `Comments on Posts entries load Fixture Comments from ${HOST}, whose code runs in the browser of every visitor who opens one.`
    );
    const posts = withComments(none, 'posts', on());
    const moved = commentHostChange(posts, withComments(posts, 'posts', on({ host: 'https://other.example.com' })));
    expect(moved?.added[0].hosts).toEqual(['https://other.example.com']);
    const off = withComments(posts, 'posts', on({}, { enabled: false }));
    expect(commentHostChange(off, posts)?.added[0].hosts).toEqual([HOST]);
  });

  it('is a change for one collection even when another already loads from that address', () => {
    const news = withComments(blog(), 'news', on());
    const both = withComments(news, 'posts', on());
    expect(commentHostChange(news, both)?.added).toEqual([{ collection: 'Posts', provider: 'Fixture Comments', hosts: [HOST] }]);
  });

  it('is no change when comments are turned off, removed, only change how they load, or the collection goes', () => {
    const posts = withComments(blog(), 'posts', on());
    expect(commentHostChange(posts, withComments(posts, 'posts', on({}, { enabled: false })))).toBeNull();
    expect(commentHostChange(posts, withComments(posts, 'posts', null))).toBeNull();
    expect(commentHostChange(posts, withComments(posts, 'posts', on({}, { clickToLoad: false })))).toBeNull();
    expect(commentHostChange(posts, withComments(posts, 'posts', on({ theme: 'dark' })))).toBeNull();
    expect(commentHostChange(posts, applyOperations(posts, [{ type: 'collection.remove', collectionId: 'posts' }]).state)).toBeNull();
    // Nor is a provider with no address of the author's own.
    const hosted = { provider: 'hosted-comments', enabled: true, clickToLoad: true, settings: { shortname: 'blog' } };
    expect(commentHostChange(blog(), withComments(blog(), 'posts', hosted))).toBeNull();
  });

  it('is asked about in the app’s words, naming every address whole', () => {
    const change = commentHostChange(blog(), withComments(blog(), 'posts', on()))!;
    const q = formRoutingQuestion([], { comments: change });
    expect(q.text).toMatch(
      /^Let the assistant change where your collections load comments from\? Comments on Posts entries load Fixture Comments from https:\/\/comments\.example\.com/
    );
    expect(q.allow).toBe('Allow this change');
    expect(formRoutingPrompt([], { comments: change }).comments).toEqual({ added: change.added });
  });
});

describe('an AI batch at commit', () => {
  const AI = { label: 'AI', source: 'ai', collectionWrite: { kind: 'schema', collectionId: 'posts', action: 'update' } } as const;

  it('is refused when it has comments load from an address of the author’s own, and nothing of it is saved', async () => {
    const s = await ProjectSession.create(temp('session'), blog());
    const r = await s.apply({ operations: [update('posts', on())] }, AI);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('SCOPE_MISMATCH');
    expect(r.error?.message).toMatch(
      /Only the user can allow a collection’s comments to load from an address of their own: code from https:\/\/comments\.example\.com/
    );
    const review = formRoutingReview(r.error);
    expect(review?.changes).toEqual([]);
    expect(review?.comments).toEqual({ added: [{ collection: 'Posts', provider: 'Fixture Comments', hosts: [HOST] }] });
    expect(s.state.collections.posts.settings.comments).toBeUndefined();
    expect(s.revision).toBe(0);
    await s.close();
  });

  it('lands once the author allows exactly that review, at the revision it was asked at', async () => {
    const s = await ProjectSession.create(temp('session'), blog());
    const batch = { operations: [update('posts', on())] };
    const review = formRoutingReview((await s.apply(batch, AI)).error)!;
    const grant = s.grantFormRouting(review.id);
    expect(grant).not.toBeNull();
    const r = await s.apply(batch, { ...AI, formRouting: grant! });
    expect(r.ok).toBe(true);
    expect(s.state.collections.posts.settings.comments).toEqual(on());
    await s.close();
  });

  it('lands without asking when it turns comments off, removes them, or only changes how they load', async () => {
    const s = await ProjectSession.create(temp('session'), withComments(blog(), 'posts', on()));
    expect((await s.apply({ operations: [update('posts', on({}, { clickToLoad: false }))] }, AI)).ok).toBe(true);
    expect((await s.apply({ operations: [update('posts', on({}, { enabled: false, clickToLoad: false }))] }, AI)).ok).toBe(true);
    expect((await s.apply({ operations: [update('posts', null)] }, AI)).ok).toBe(true);
    expect(s.state.collections.posts.settings.comments).toBeUndefined();
    await s.close();
  });

  it('is never asked about when the author makes the change in the editor', async () => {
    const s = await ProjectSession.create(temp('session'), blog());
    expect((await s.apply({ operations: [update('posts', on())] }, { label: 'Change Posts settings' })).ok).toBe(true);
    expect(s.state.collections.posts.settings.comments).toEqual(on());
    await s.close();
  });
});

describe('SiteOrigin Studio’s hidden windows', () => {
  it('leave out requests to the author’s own comment service once a build has it, and to a provider’s own code always', () => {
    expect(quietRequest(`${HOST}/web/embed.js`, 'script')).toBe(false);
    expect(quietRequest('https://cdn.fixture-comments.example/client.js', 'script')).toBe(true);
    rememberCommentHosts(withComments(blog(), 'posts', on()).collections);
    expect(quietRequest(`${HOST}/web/embed.js`, 'script')).toBe(true);
    expect(quietRequest(`${HOST}/api/v1/find?site=blog`, 'xhr')).toBe(true);
    // Only that origin: the same name at another port, or another host, still loads.
    expect(quietRequest('https://comments.example.com:8443/web/embed.js', 'script')).toBe(false);
    expect(quietRequest('https://example.com/web/embed.js', 'script')).toBe(false);
  });

  it('keep an address left out while the project is open, after comments turn off, and forget it when it closes', () => {
    const posts = withComments(blog(), 'posts', on());
    rememberCommentHosts(posts.collections);
    rememberCommentHosts(withComments(posts, 'posts', on({}, { enabled: false })).collections);
    expect(quietRequest(`${HOST}/web/embed.js`, 'script')).toBe(true);
    forgetCommentHosts();
    expect(quietRequest(`${HOST}/web/embed.js`, 'script')).toBe(false);
    // Comments that are off, or can't be used, leave nothing out.
    rememberCommentHosts(withComments(blog(), 'posts', on({}, { enabled: false })).collections);
    expect(quietRequest(`${HOST}/web/embed.js`, 'script')).toBe(false);
  });
});

describe('Collection settings', () => {
  it('saves nothing for a draft whose comments are as saved, and the setting whole once they change', () => {
    const s = withComments(blog(), 'posts', on());
    const posts = s.collections.posts;
    const draft = schemaDraftOf(posts);
    expect(draft.comments).toEqual(on());
    expect(schemaUpdateOp(posts, draft)).toBeNull();
    const off = { ...draft, comments: { ...draft.comments!, enabled: false } };
    expect(schemaUpdateOp(posts, off)).toEqual({ type: 'collection.update', collectionId: 'posts', comments: on({}, { enabled: false }) });
    expect(schemaUpdateOp(posts, { ...draft, comments: null })).toEqual({
      type: 'collection.update',
      collectionId: 'posts',
      comments: null
    });
    // Typed with spaces and capitals, the address is saved as the engine keeps it.
    const typed = { ...draft, comments: { ...draft.comments!, settings: { host: ' HTTPS://Other.Example.com/ ', siteId: 'blog' } } };
    expect(schemaUpdateOp(posts, typed)?.comments).toEqual(on({ host: 'https://other.example.com' }));
  });

  it('turns comments on with the first provider, loading on a click, and refuses to save settings that can’t be used', () => {
    const posts = blog().collections.posts;
    expect(draftNewComments()).toEqual({ provider: 'fixture-comments', enabled: true, clickToLoad: true, settings: {} });
    const draft = { ...schemaDraftOf(posts), comments: draftNewComments() };
    expect(draftCommentsProblem(posts, draft)).toEqual({ message: 'Fixture Comments needs its Server address.', field: 'settings.host' });
    expect(settleDraft(posts, draft)).toBe('Comments: Fixture Comments needs its Server address.');
    const typed = { ...draft, comments: { ...draft.comments!, settings: { host: 'http://comments.example.com', siteId: 'blog' } } };
    expect(settleDraft(posts, typed)).toMatch(/^Comments: Enter the https:\/\/ address/);
    const good = { ...draft, comments: { ...draft.comments!, settings: { host: HOST, siteId: 'blog' } } };
    expect(typeof settleDraft(posts, good)).toBe('object');
  });

  it('never stops the rest of the settings being saved over comments a hand edit broke', () => {
    const s = structuredClone(blog());
    s.collections.posts.settings.comments = { ...on(), provider: 'gone-provider' };
    const draft = { ...schemaDraftOf(s.collections.posts), name: 'Journal' };
    expect(draftCommentsProblem(s.collections.posts, draft)).toBeNull();
    expect(schemaUpdateOp(s.collections.posts, settleDraft(s.collections.posts, draft) as typeof draft)).toEqual({
      type: 'collection.update',
      collectionId: 'posts',
      name: 'Journal'
    });
  });
});
