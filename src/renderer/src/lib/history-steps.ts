import type { HistoryInfo } from '@shared/api';

type Entry = HistoryInfo['entries'][number];

/**
 * What choosing an entry in History does (#199): an applied one is undone with every applied change after it, an
 * undone one is redone with every undone change before it. `text` is the short action shown on the row, `name` says
 * the whole of it for a screen reader, `done` says what happened once it has, and `said` is how much of that the
 * dialog's footer shows: the count alone, since the Current row then shows where History stands.
 */
export interface HistoryStep {
  direction: 'undo' | 'redo';
  /** How many changes it undoes or redoes. */
  count: number;
  text: string;
  name: string;
  done: string;
  said: string;
}

const changes = (n: number) => `${n} change${n === 1 ? '' : 's'}`;

/** The step for `entries[index]` (entries oldest first, as History keeps them). */
export function historyStep(entries: readonly Entry[], index: number): HistoryStep {
  const cursor = appliedCount(entries);
  const label = `“${entries[index].label}”`;
  if (index < cursor) {
    const count = cursor - index;
    const said = `Undid ${changes(count)}.`;
    return count === 1
      ? { direction: 'undo', count, text: 'Undo', name: `Undo ${label}`, done: `Undid ${label}.`, said }
      : {
          direction: 'undo',
          count,
          text: `Undo ${changes(count)}`,
          name: `Undo ${label} and ${changes(count - 1)} after it`,
          done: `Undid ${changes(count)}, back to before ${label}.`,
          said
        };
  }
  const count = index + 1 - cursor;
  const said = `Redid ${changes(count)}.`;
  return count === 1
    ? { direction: 'redo', count, text: 'Redo', name: `Redo ${label}`, done: `Redid ${label}.`, said }
    : {
        direction: 'redo',
        count,
        text: `Redo ${changes(count)}`,
        name: `Redo ${changes(count)}, up to ${label}`,
        done: `Redid ${changes(count)}, up to ${label}.`,
        said
      };
}

/**
 * A run: the same change made again and again in a row (an image's focus nudged into place, one heading retyped), shown
 * as one row. Entries join a run when they share a label, who made them and a day. Whether they are applied does not
 * split one: the point History stands at can fall inside a run, which keeps its shape as History moves through it, so
 * the row a person was steering by stays where it was (#5941). `from` and `to` index History, oldest first.
 */
export interface HistoryRun {
  /** The oldest entry's ID: newer changes joining the run leave it as it was. */
  key: string;
  from: number;
  to: number;
  size: number;
}

/**
 * Split `entries` (oldest first) into runs. `day` names the day an entry was made in: a run never crosses midnight, so
 * it sits under one day heading. Nor does one cross the last publish (#5310): `published` is the newest entry it holds.
 */
export function historyRuns(entries: readonly Entry[], day: (iso: string) => string, published?: number | null): HistoryRun[] {
  const runs: HistoryRun[] = [];
  entries.forEach((e, i) => {
    const run = runs.at(-1);
    const prev = entries[i - 1];
    const joins =
      !!run &&
      !!prev &&
      i - 1 !== published &&
      prev.label === e.label &&
      prev.source === e.source &&
      (prev.guestName ?? '') === (e.guestName ?? '') &&
      day(prev.time) === day(e.time);
    if (joins) {
      run.to = i;
      run.size++;
    } else runs.push({ key: e.id, from: i, to: i, size: 1 });
  });
  return runs;
}

/**
 * What choosing a whole run does: an applied run is undone, all of it, with every change after it; an undone run is
 * redone, all of it, with every undone change before it. A run History stands partway through goes by where its row
 * is: closed, its row is where History stands, and undoes as much of the run as is applied, back to before it; open
 * (`open`), its row heads the list of its changes, above the undone ones, and redoes the rest of it. `index` is the
 * entry the step goes to.
 */
export function runStep(entries: readonly Entry[], run: HistoryRun, open = false): HistoryStep & { index: number } {
  const cursor = appliedCount(entries);
  const index = run.from < cursor && !(open && cursor <= run.to) ? run.from : run.to;
  const step = historyStep(entries, index);
  if (run.size === 1) return { ...step, index };
  const label = `“${entries[run.from].label}”`;
  // How many of the run's own changes the step takes: all of them, or, partway through it, those still applied.
  const own = step.direction === 'undo' ? Math.min(cursor, run.to + 1) - run.from : run.to + 1 - Math.max(cursor, run.from);
  const which = own === run.size ? `all ${run.size}` : `${own} of the ${run.size}`;
  const others = step.count - own;
  const name =
    step.direction === 'undo'
      ? `Undo ${which} ${label} changes${others ? ` and ${changes(others)} after them` : ''}`
      : `Redo ${which} ${label} changes${others ? `, and ${changes(others)} before them` : ''}`;
  return { ...step, index, name };
}

/** How many entries are applied: they come first, so this is History's undo position. */
export function appliedCount(entries: readonly Entry[]): number {
  const i = entries.findIndex((e) => !e.applied);
  return i < 0 ? entries.length : i;
}

/**
 * A live-session guest's step that Undo would take back next (#2192), from History as it is shown: its id and revision
 * (what the author confirms), and the question that names it. Null when the next Undo takes back the author's own
 * step, or nothing. `live`: a live session is running now, so taking it back reaches everyone in it.
 */
export function guestUndo(
  entries: readonly Entry[],
  live: boolean
): { entryId: string; revision: number; title: string; body: string; label: string } | null {
  const entry = entries[appliedCount(entries) - 1];
  const guest = entry?.guestName;
  if (!guest) return null;
  const ai = entry.source === 'ai';
  const whose = ai ? `the AI’s change for ${guest}` : `${guest}’s change`;
  const body = `The latest change is ${ai ? `the AI’s, made for ${guest}` : `${guest}’s`}, not yours. Undo takes it back${live ? ` for everyone in the live session, and tells ${guest} if they are still in it` : ''}. Redo puts it back.`;
  return { entryId: entry.id, revision: entry.revision, title: `Undo ${whose}?`, body, label: entry.label };
}

/**
 * Where History marks the last publish (#5310), from the change it stood at as what was published was taken: `at` is the
 * index of the newest entry (oldest first) the published website holds, -1 when no change had been applied then. A
 * change made again after it was taken, as one keeps being typed, holds edits that weren't published: it counts as
 * newer, and `partway` says the publish fell inside it. Null when that can't be said: nothing known, or that change gone
 * from History since (trimmed away, or undone and replaced), which can't be told apart and would place it differently.
 */
export function publishedBoundary(
  entries: readonly Entry[],
  at: { id: string; revision: number } | null | undefined
): { at: number; partway?: true } | null {
  if (at === undefined) return null;
  if (at === null) return { at: -1 };
  const i = entries.findIndex((e) => e.id === at.id);
  if (i < 0) return null;
  return entries[i].revision > at.revision ? { at: i - 1, partway: true } : { at: i };
}
