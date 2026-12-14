/**
 * The batch a committed WordPress import records in the project's migration record (#5770, shared/wordpress-migration):
 * built from the plan the import committed, the plan as the review made it (for the posts and pages already here that
 * importing left as they were), the library IDs its pictures were given, and the files the library refused, against the
 * project as it was before the import. Pure: the caller gives the batch its ID and time.
 */
import type { ProjectState } from '@shared/types';
import { isImageBlock } from '@shared/richtext';
import { RSS_HREF } from '@shared/rss-files';
import {
  MAX_MIGRATION_MISSING,
  MAX_MIGRATION_SHORTCODES,
  WORDPRESS_SEO_FIELDS,
  type MigrationItemTarget,
  type MigrationMediaReason,
  type WordpressMigrationBatch,
  type WordpressMigrationItem,
  type WordpressMigrationUrl,
  type WordpressSeoSources
} from '@shared/wordpress-migration';
import {
  fileLinks,
  onWebsite,
  outside,
  pageFileLinks,
  widgetPictures,
  type PlannedPage,
  type PlannedPost,
  type PostImportPlan
} from './plan';

export interface MigrationBatchInput {
  id: string;
  importedAt: string;
  /** The plan the import committed (selectPlan's). */
  plan: PostImportPlan;
  /** The plan as the review made it, the posts and pages already here that the import leaves as they are among it. */
  reviewed: PostImportPlan;
  /** Each picture's and file's library ID, by media key, for those that came. */
  assetIds: ReadonlyMap<string, string>;
  /** The media keys of each file the library refused as the import added it. */
  refused: Iterable<ReadonlySet<string>>;
  /** The project as it was before the import. */
  before: ProjectState;
}

/** Why a query address can't be kept: the website's addresses have none. */
const QUERY_REASON = 'an address with a query can’t be an address of the website';
/** Why the address a post or page already here has at the source now is not kept, when importing left it as it was. */
const SKIPPED_REASON = 'the post or page already here was left as it is, so its address at the source now is not kept';

/** The batch, or null for an import that names no WordPress post, page or address. */
export function migrationBatch(input: MigrationBatchInput): WordpressMigrationBatch | null {
  const { plan, reviewed } = input;
  if (plan.source.kind !== 'wordpress') return null;
  const collectionId = plan.collection.id;
  const lower = (s: string) => s.toLowerCase();
  const items: WordpressMigrationItem[] = [];
  const urls: WordpressMigrationUrl[] = [];
  const seen = new Set<string>();
  const url = (row: WordpressMigrationUrl) => {
    const k = `${row.kind}\n${lower(row.from)}`;
    if (seen.has(k)) return;
    seen.add(k);
    urls.push(row);
  };
  // The redirects the project had, and the page addresses an export delivered, by their address in lowercase.
  const redirects = new Map(
    (input.before.site.redirects ?? []).flatMap((r) => (typeof r?.from === 'string' ? [[lower(r.from), r] as const] : []))
  );
  const publishedPages = input.before.published?.pages ?? {};
  const mediaByKey = new Map(plan.media.map((m) => [m.key, m]));
  const refused = [...input.refused];

  /** An item's own old address: where it is now, sent on to it, kept by the project already, or lost. */
  const itemUrl = (
    kind: 'post' | 'page',
    p: PlannedPost | PlannedPage,
    target: MigrationItemTarget,
    pending: (at: string) => boolean,
    skipped: boolean
  ) => {
    const from = p.oldPath ?? p.migration?.queryAddress;
    if (!from) return;
    const lost = (reason?: string) => url({ kind, from, status: 'unmapped', target, ...(reason ? { reason } : {}) });
    if (!p.oldPath) return lost(QUERY_REASON);
    if (p.lostAddress) return lost(p.lostReason);
    if (p.redirectFrom) {
      if (skipped) return lost(SKIPPED_REASON);
      return url({ kind, from, status: 'redirect', target, to: p.route, ...(pending(p.redirectFrom) ? { pending: true } : {}) });
    }
    const at = onWebsite(plan.mount, p.oldPath);
    if (at === null) return lost(outside(plan.mount));
    // WordPress's static front page, whose address stays with the Home page.
    if ('frontPage' in p && p.frontPage)
      return url({ kind, from, status: 'matched', target: { kind: 'page', pageId: input.before.site.homePageId }, to: '/' });
    if (lower(at) === lower(p.route))
      return url({ kind, from, status: 'matched', target, to: p.route, ...(pending(at) ? { pending: true } : {}) });
    const was = redirects.get(lower(at));
    if (was) return url({ kind, from, status: 'existing', target, to: typeof was.to === 'string' ? was.to : p.route });
    if (kind === 'page' && 'pageId' in p && publishedPages[lower(at)] === p.pageId)
      return url({ kind, from, status: 'existing', target, to: p.route });
    // Let go of by the author, or by nothing the import could tell.
    return lost();
  };

  const postTarget = (p: PlannedPost): MigrationItemTarget => ({ kind: 'entry', collectionId, entryId: p.entryId });
  const pageTarget = (p: PlannedPage): MigrationItemTarget => ({ kind: 'page', pageId: p.pageId });
  const postPending = (at: string) => !!plan.postAddresses[lower(at)]?.pending;

  for (const p of plan.posts) {
    const target = postTarget(p);
    itemUrl('post', p, target, postPending, false);
    const media = new Set<string>([
      ...(p.featured ? [p.featured] : []),
      ...(p.socialImage ? [p.socialImage] : []),
      ...p.body.flatMap((b) => (isImageBlock(b) ? [b.assetId] : [])),
      ...fileLinks(p.body)
    ]);
    items.push(item(p, target, media));
  }
  for (const p of plan.pages) {
    const target = pageTarget(p);
    itemUrl('page', p, target, () => p.draft, false);
    // A page already here keeps its own pictures: only the files its text links to come.
    const media = new Set<string>([
      ...(p.existing
        ? []
        : [
            ...(p.socialImage ? [p.socialImage] : []),
            ...p.sections.flatMap((x) => x.flatMap((b) => (isImageBlock(b) ? [b.assetId] : []))),
            ...widgetPictures(p)
          ]),
      ...pageFileLinks(p)
    ]);
    items.push(item(p, target, media));
  }
  // The posts and pages already here the import left as they were: their addresses are still the old site's.
  const brought = new Set([...plan.posts.map((p) => p.key), ...plan.pages.map((p) => p.key)]);
  for (const p of reviewed.posts) if (p.existing && !brought.has(p.key)) itemUrl('post', p, postTarget(p), () => false, true);
  for (const p of reviewed.pages) if (p.existing && !brought.has(p.key)) itemUrl('page', p, pageTarget(p), () => false, true);

  // The category, tag, author and posts-page archives, each as the import decided.
  const archived = new Map(plan.archiveRedirects.map((r) => [lower(r.from), r]));
  for (const a of plan.archiveSeen ?? []) {
    const target = {
      kind: 'collection' as const,
      collectionId,
      ...(a.taxonomy && a.termId ? { taxonomy: a.taxonomy, termId: a.termId } : {}),
      ...(a.authorId ? { authorId: a.authorId } : {})
    };
    const { kind } = a;
    if (a.status === 'unmapped') url({ kind, from: a.address, status: 'unmapped', target, ...(a.reason ? { reason: a.reason } : {}) });
    else if (a.status === 'redirect') {
      const r = a.route === null ? undefined : archived.get(lower(a.route));
      // One the import's choice leaves out is no redirect it makes.
      if (r) url({ kind, from: a.address, status: 'redirect', target, to: r.to, ...(r.pending ? { pending: true } : {}) });
    } else url({ kind, from: a.address, status: a.status, target, to: a.to });
  }

  // The old site's feed.
  const feed = { kind: 'feed' as const };
  const oldFeed = (route: string) => `${plan.mount}${route}`;
  if (plan.feedRedirect?.lost)
    url({ kind: 'feed', from: plan.feedRedirect.from, status: 'unmapped', target: feed, reason: plan.feedRedirect.lost });
  else if (plan.feedRedirect) url({ kind: 'feed', from: oldFeed(plan.feedRedirect.from), status: 'redirect', target: feed, to: RSS_HREF });
  if (plan.feedKept) url({ kind: 'feed', from: oldFeed(plan.feedKept), status: 'existing', target: feed, to: RSS_HREF });

  if (!items.length && !urls.length) return null;
  return {
    id: input.id,
    importedAt: input.importedAt,
    ...(plan.source.siteKey ? { site: plan.source.siteKey } : {}),
    items,
    urls
  };

  /** What item `p` brought, with the pictures and files of `media` (its media keys) that did not come. */
  function item(p: PlannedPost | PlannedPage, target: MigrationItemTarget, media: ReadonlySet<string>): WordpressMigrationItem {
    const seo: WordpressSeoSources = {};
    const sources = p.migration?.seo ?? {};
    for (const field of WORDPRESS_SEO_FIELDS) {
      if (field === 'socialImage') {
        // The picture it is shared with, from its SEO plugin, once it is in the library.
        const plugin = p.socialImage && input.assetIds.has(p.socialImage) ? p.migration?.social?.[p.socialImage] : undefined;
        if (plugin) seo.socialImage = plugin;
        continue;
      }
      // A value it is given; a canonical address naming its own ("") gives none.
      const value = p.seo?.[field];
      if (typeof value === 'string' && value && sources[field]) seo[field] = sources[field];
    }
    const missing = new Map<string, { ref: string; reason: MigrationMediaReason; file?: true }>();
    const miss = (ref: string, reason: MigrationMediaReason, file: boolean) => {
      const k = `${reason}\n${file ? 1 : 0}\n${ref}`;
      if (!missing.has(k) && missing.size < MAX_MIGRATION_MISSING)
        missing.set(k, { ref: ref.slice(0, 1000), reason, ...(file ? { file: true } : {}) });
    };
    for (const m of plan.missing)
      if (m.key === p.key) miss(m.ref, m.downloadFailed ? 'download-failed' : m.notFound ? 'not-found' : 'missing', !!m.file);
    for (const keys of refused)
      for (const k of keys)
        if (media.has(k)) {
          const m = mediaByKey.get(k);
          miss(m?.ref ?? k, 'refused', !!m?.file);
        }
    const shortcodes = [...new Set(p.migration?.shortcodes ?? [])].filter((s) => s.length <= 80).slice(0, MAX_MIGRATION_SHORTCODES);
    return {
      key: p.key,
      target,
      seo,
      ...(shortcodes.length ? { shortcodes } : {}),
      ...(missing.size ? { missing: [...missing.values()] } : {})
    };
  }
}
