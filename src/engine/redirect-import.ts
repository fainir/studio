/**
 * Redirects pasted in bulk (Site settings, Redirects, Import redirects, #4551), checked line by line before any is
 * saved: each the way Add redirect checks one (redirectAdd), against the project with the lines before it already
 * added, so two lines for one old address, or lines that would make a loop between them, are told apart. What can be
 * added goes in as one change (one step of the history); each line that can't says why.
 */
import type { ProjectState, SiteRedirect } from '@shared/types';
import { validateOperation, type Op } from '@shared/ops';
import type { ImportLine } from '@shared/redirect-import';
import { isDraftEntry, isScheduledEntry, siteEntries } from '@shared/collections';
import {
  oldAddressNamed,
  oldAddressPath,
  pastedDestination,
  redirectRecords,
  resolveRedirects,
  splitRedirectTarget
} from '@shared/redirects';
import { normalizeOldAddress } from '@shared/routes';
import { RSS_HREF } from '@shared/rss-files';
import { buildFollowsRedirect, createSectionCheck, sectionNamer } from '@generator/redirect-sections';
import { redirectAdd } from './apply-redirects';
import { isDraftPage } from './published-state';

/**
 * How each pasted line fares: added, added with something to know (`note`: the website leaves it out for now), added
 * with a section its page does not have or that can't be checked before the build (`section`, #5729), or left out with
 * why (`problem`).
 */
export type ImportRow = { line: number; text: string } & (
  | { from: string; note?: string; section?: ImportSection; problem?: undefined }
  | { problem: string; from?: undefined; note?: undefined; section?: undefined }
);

/**
 * A section an added line sends visitors to that its page does not have (`missing`, with `stops` when the website
 * export stops on it), or that only the build can check.
 */
export type ImportSection = { missing: boolean; stops?: boolean; text: string };

export interface RedirectImportPlan {
  rows: ImportRow[];
  /** The redirects to add, one per line that can be added, in the order they go in (importOrder). */
  ops: Op<'redirect.add'>[];
}

/** The longest an old address or a destination may be, as the operation takes it. */
const LONGEST = 2000;

/** A pasted line that names two addresses. */
type NamedLine = Extract<ImportLine, { problem?: undefined }>;

/**
 * `lines` in the order they go in: the paste's, but one that goes on through an old address later lines add, which no
 * page could have ("/été/"), comes after them, since its address is only kept as that one once it is there
 * (destinationPath). Lines for one old address, in any capitals, stay in the paste's order, so the first that can be
 * added has it. One that closes a ring, each line going on to exactly the next one's old address and it to the first's,
 * comes with them all (`ring`): they make a loop if every one of them can be added (canAdd).
 */
function importOrder(state: ProjectState, lines: readonly ImportLine[]): Array<{ l: ImportLine; ring?: NamedLine[] }> {
  const fromOf = lines.map((l) => (l.problem === undefined ? normalizeOldAddress(oldAddressPath(state.site, l.from)) : null));
  const linesAt = new Map<string, number[]>();
  fromOf.forEach((from, i) => {
    if (from === null) return;
    const key = from.toLowerCase();
    const there = linesAt.get(key);
    if (there) there.push(i);
    else linesAt.set(key, [i]);
  });
  const named = lines.map((l) =>
    l.problem === undefined ? oldAddressNamed(splitRedirectTarget(pastedDestination(state.site, l.to)).path) : null
  );
  const order: Array<{ l: ImportLine; ring?: NamedLine[] }> = [];
  const waiting = new Set<number>();
  const placed = new Set<number>();
  // Walked with a list of its own rather than by calling itself: a paste can hold thousands of lines, each on from the last.
  for (const i of lines.keys()) {
    const open = [i];
    while (open.length) {
      const at = open[open.length - 1];
      if (placed.has(at)) {
        open.pop();
        continue;
      }
      const old = named[at];
      const there = old === null ? [] : (linesAt.get(old.toLowerCase()) ?? []);
      if (!waiting.has(at)) {
        waiting.add(at);
        // The first of them on top, so they go in as the paste has them. With one of them waiting already (or this
        // line one of them), none is moved ahead of it.
        if (!there.some((j) => waiting.has(j))) open.push(...there.filter((j) => !placed.has(j)).reverse());
        continue;
      }
      open.pop();
      placed.add(at);
      // Those waiting are each held up by the next, down to this one.
      const first = there.find((j) => j !== at && waiting.has(j));
      const ring = first === undefined ? [] : [...waiting].slice([...waiting].indexOf(first));
      const closed = ring.length > 0 && ring.every((j, n) => named[j] === fromOf[ring[(n + 1) % ring.length]]);
      waiting.delete(at);
      order.push({ l: lines[at], ...(closed ? { ring: ring.map((j) => lines[j] as NamedLine) } : {}) });
    }
  }
  return order;
}

/** The operation a line asks for. */
const lineOp = (state: ProjectState, l: NamedLine): Op<'redirect.add'> => ({
  type: 'redirect.add',
  from: oldAddressPath(state.site, l.from),
  to: pastedDestination(state.site, l.to),
  ...(l.temporary ? { temporary: true } : {})
});

/** Whether `state` can have what `l` asks for, whatever there is yet at the old address it goes on through. */
function canAdd(state: ProjectState, l: NamedLine): boolean {
  const op = lineOp(state, l);
  if (!validateOperation(op).ok) return false;
  const { query, hash } = splitRedirectTarget(op.to!);
  try {
    redirectAdd({ ...state, site: { ...state.site, redirects: [...(state.site.redirects ?? [])] } }, { ...op, to: `/${query}${hash}` });
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks `lines` against `state`, one at a time: a generator that yields after each line, so a long paste can be
 * checked a slice at a time (planRedirectImport runs it whole). Its value is the plan.
 */
export function* redirectImportSteps(state: ProjectState, lines: readonly ImportLine[]): Generator<void, RedirectImportPlan, void> {
  // The project as each line sees it: the site's redirects with those of the lines before added, and nothing else.
  const working: ProjectState = { ...state, site: { ...state.site, redirects: [...(state.site.redirects ?? [])] } };
  // A destination that is exactly a published page's or entry's address names that one, so the redirect follows it
  // when it moves, as one added with A page or An entry does.
  const pageAt = new Map(
    Object.values(state.pages).flatMap((p) => (isDraftPage(state, p) ? [] : [[p.route.toLowerCase(), p.id] as const]))
  );
  // One scheduled (#5504) is out of drafts already: named too, so the redirect follows it to wherever it is by its time.
  const entryAt = new Map(
    siteEntries(state).flatMap((e) => (e.entry.draft !== false ? [] : [[e.route.toLowerCase(), e.entry.id] as const]))
  );
  const rows: ImportRow[] = [];
  const ops: Op<'redirect.add'>[] = [];
  for (const { l, ring } of importOrder(state, lines)) {
    const at = { line: l.line, text: l.text };
    if (l.problem !== undefined) {
      rows.push({ ...at, problem: l.problem });
      yield;
      continue;
    }
    if (ring?.every((r) => canAdd(working, r))) {
      const from = normalizeOldAddress(oldAddressPath(state.site, l.from));
      rows.push({
        ...at,
        problem: `Sending ${from} there would make a loop of old addresses that never arrives anywhere. Choose another address.`
      });
      yield;
      continue;
    }
    const candidate = lineOp(state, l);
    if (candidate.from.length > LONGEST || candidate.to!.length > LONGEST) {
      rows.push({ ...at, problem: 'An address on this line is too long.' });
      yield;
      continue;
    }
    const valid = validateOperation(candidate);
    if (!valid.ok) {
      rows.push({ ...at, problem: /most|long|big/i.test(valid.message) ? 'An address on this line is too long.' : valid.message });
      yield;
      continue;
    }
    const before = working.site.redirects;
    try {
      const added = redirectAdd(working, candidate) as { from: string; to?: string };
      const kept = added.to !== undefined ? splitRedirectTarget(added.to) : null;
      const key = kept && !kept.query && !kept.hash && kept.path !== RSS_HREF ? kept.path.toLowerCase() : null;
      const pageId = key !== null ? pageAt.get(key) : undefined;
      const entryId = key !== null && pageId === undefined ? entryAt.get(key) : undefined;
      const target = pageId !== undefined ? { pageId } : entryId !== undefined ? { entryId } : { to: added.to! };
      const op: Op<'redirect.add'> = { type: 'redirect.add', from: added.from, ...target, ...(l.temporary ? { temporary: true } : {}) };
      // As saved: the address the engine keeps can be longer than the one typed (a "/" added), which the save refuses.
      const checked = validateOperation(op);
      if (!checked.ok) throw new Error(/most|long|big/i.test(checked.message) ? 'An address on this line is too long.' : checked.message);
      if (pageId !== undefined || entryId !== undefined) {
        // Kept as the operation will keep it, so the lines after see it as it will be: in place, at the same address, in
        // the list this line's redirect.add made (whose addresses it keeps, see redirectKeys).
        const list = working.site.redirects as SiteRedirect[];
        const { to: _to, ...rest } = list[list.length - 1];
        void _to;
        list[list.length - 1] = { ...rest, ...target } as SiteRedirect;
      }
      ops.push(op);
      rows.push({ ...at, from: added.from });
    } catch (e) {
      // A refused line leaves the project as it was, so a later line can still have its old address.
      working.site.redirects = before;
      rows.push({ ...at, problem: e instanceof Error ? e.message : String(e) });
    }
    yield;
  }
  // Told in the paste's order, whichever went in first.
  rows.sort((a, b) => a.line - b.line);
  // What the website will make of the lines added, once all of them are there: a later line can give an earlier one
  // the address it leads to.
  if (ops.length) {
    const { live, problems } = resolveRedirects(working, 'website');
    const added = new Set(rows.flatMap((r) => (r.from !== undefined ? [r.from.toLowerCase()] : [])));
    const notes = new Map<string, string>();
    for (const p of problems) {
      const key = p.from.toLowerCase();
      if (!added.has(key) || notes.has(key)) continue;
      if (p.kind === 'missing')
        notes.set(key, `The site has nothing at ${p.to} yet, so the website leaves this out until something is there.`);
      else if (p.kind === 'pending') notes.set(key, `The website leaves this out until ${p.to} has something to show.`);
    }
    for (const r of live) {
      const key = r.from.toLowerCase();
      if (!added.has(key) || notes.has(key)) continue;
      const draft = r.page ? isDraftPage(working, r.page) : r.entry ? isDraftEntry(r.entry.entry) : false;
      if (draft && r.entry && isScheduledEntry(r.entry.entry))
        notes.set(key, `${r.title} is scheduled, so the website leaves this out until its time comes.`);
      else if (draft) notes.set(key, `${r.title} is a draft, so the website leaves this out until it is published.`);
    }
    // The section each one that arrives sends visitors to, against the IDs its page will have (#5729): the build stops on
    // a redirect to a section its page does not have, so one is never taken for found.
    const check = createSectionCheck(working);
    const namer = sectionNamer(working, redirectRecords(working));
    const sections = new Map<string, ImportSection>();
    for (const r of live) {
      const key = r.from.toLowerCase();
      if (!added.has(key) || notes.has(key) || !r.hash) continue;
      const found = check({ to: r.to, page: r.page }, r.hash);
      if (found?.status === 'missing') {
        // The redirect to change: this line's, or the one further along the way that names the section.
        const by = namer(r.rule);
        const own = by.toLowerCase() === key;
        const stops = buildFollowsRedirect(working, r.from);
        const effect = stops ? 'so the website export stops on this redirect' : 'so visitors land at the top of the page';
        sections.set(key, {
          missing: true,
          stops,
          text: `${r.title} (${r.to}) has no section with the ID “${found.id}”, ${effect}. ${own ? `Choose a section the page has, or remove #${found.id}.` : `The section comes from the redirect from ${by}: choose a section the page has for it, or remove #${found.id} from it.`}`
        });
      } else if (found?.status === 'unknown')
        sections.set(key, {
          missing: false,
          text: buildFollowsRedirect(working, r.from)
            ? `Whether ${r.title} has a section with the ID “${found.id}” is only checked when the website is built.`
            : `Whether ${r.title} has a section with the ID “${found.id}” can’t be checked here, so visitors may land at the top of the page.`
        });
    }
    for (const r of rows) {
      if (r.from === undefined) continue;
      const note = notes.get(r.from.toLowerCase());
      if (note) r.note = note;
      const section = sections.get(r.from.toLowerCase());
      if (section) r.section = section;
    }
  }
  return { rows, ops };
}

/** Checks every pasted line against `state` at once (see redirectImportSteps). */
export function planRedirectImport(state: ProjectState, lines: readonly ImportLine[]): RedirectImportPlan {
  const steps = redirectImportSteps(state, lines);
  for (;;) {
    const next = steps.next();
    if (next.done) return next.value;
  }
}
