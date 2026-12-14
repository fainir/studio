import { flushSync } from 'react-dom';
import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronRight, Plus, X } from 'lucide-react';
import type { StyleValue } from '@shared/types';
import {
  MAX_AREA_TRACKS,
  areaNameError,
  gridAreaRectError,
  gridAreaRects,
  serializeGridAreas,
  type GridAreaRect
} from '@shared/grid-areas';
import { Tooltip } from '../components/Tooltip';
import { GridDiagram, areaPlace, diagramRows } from './GridDiagram';
import { gridHintHandlers } from '../lib/grid-hint';

const EDGES = [
  ['columnStart', 'Column start'],
  ['columnEnd', 'Column end'],
  ['rowStart', 'Row start'],
  ['rowEnd', 'Row end']
] as const;
type Edge = (typeof EDGES)[number][0];
/** Each edge's opposite along its axis. */
const PAIR: Record<Edge, Edge> = { columnStart: 'columnEnd', columnEnd: 'columnStart', rowStart: 'rowEnd', rowEnd: 'rowStart' };
const AXES = [
  ['column', 'Columns'],
  ['row', 'Rows']
] as const;

const areaCells = areaPlace;

/** A name no area has yet: area-1, area-2… */
function freshName(rects: GridAreaRect[]): string {
  for (let n = rects.length + 1; ; n++) if (!rects.some((r) => r.name === `area-${n}`)) return `area-${n}`;
}

/**
 * The first cell no area covers, reading across the grid's `width` columns then down (a full grid gets a new row, not
 * a new column), as a one-cell area; null when every cell is taken.
 */
function freeCell(rects: GridAreaRect[], name: string, width = MAX_AREA_TRACKS): GridAreaRect | null {
  const across = Math.min(MAX_AREA_TRACKS, Math.max(width, ...rects.map((r) => r.columnEnd)));
  for (let row = 1; row <= MAX_AREA_TRACKS; row++)
    for (let column = 1; column <= across; column++) {
      const cell = { name, columnStart: column, columnEnd: column, rowStart: row, rowEnd: row };
      if (!gridAreaRectError(cell, rects)) return cell;
    }
  return null;
}

/**
 * A grid's named areas (#4599): the list, with Add and Remove, and an editor for one area at a time with its name and
 * the cells it covers. Nothing is written until the whole set is valid: a name or placement that cannot be written stays
 * in its field with the reason. A size with no areas of its own shows the ones showing through, and its first change
 * saves a set of its own.
 */
export function GridAreasControl({
  label,
  value,
  under,
  clears,
  columns,
  rows,
  rowSizes,
  hint,
  emptyNote,
  describedBy,
  onSet
}: {
  label: string;
  value: StyleValue | undefined;
  /** What shows through where nothing is set here. */
  under: StyleValue | undefined;
  /** Removing the last area removes the rule; otherwise it writes `none`, so no areas from elsewhere come back. */
  clears: boolean;
  /** The grid's columns at the same size, each as its share of the width, so the map draws them in proportion. */
  columns?: number[];
  /** The grid's row sizes at the same size (Row sizes), for how many rows the map draws. */
  rows?: StyleValue;
  /** The rows' heights as the page lays them out, where it measures them. */
  rowSizes?: number[];
  /** The map is the page's layout at the previewed size: pointing at an area outlines it on the canvas. */
  hint?: boolean;
  /** On a phone: why there are none here, when All sizes' areas do not reach phones. */
  emptyNote?: string;
  describedBy?: string;
  onSet: (v: StyleValue | null) => unknown;
}) {
  // What was sent and has not come back as the saved value yet, oldest first ('' for the rule removed): the list shows
  // the newest, and the next change is made to it, so two made before the first save lands both hold.
  const saved = value === undefined ? '' : String(value);
  // Each save is its own entry, so a value sent twice is told apart by which save it was.
  const sent = useRef<Array<{ text: string }>>([]);
  const [pending, setPending] = useState<string | null>(null);
  useEffect(() => {
    const at = sent.current.findIndex((e) => e.text === saved);
    sent.current = at < 0 ? [] : sent.current.slice(at + 1);
    setPending(sent.current.at(-1)?.text ?? null);
  }, [saved]);
  const shownValue = pending === null ? (value ?? under) : pending === '' ? under : pending;
  const rects = gridAreaRects(shownValue);
  const latest = useRef(rects);
  latest.current = rects;

  // A key per area, kept through a rename, so its editor stays open while its name changes.
  const keys = useRef<number[]>([]);
  const nextKey = useRef(0);
  const known = useRef<string[]>([]);
  const names = rects.map((r) => r.name);
  if (names.join('\n') !== known.current.join('\n')) {
    // Areas the list already had keep their keys; a set from elsewhere (an undo, another size) starts afresh.
    // An area renamed in place (an undo of a rename) keeps the key of the one it replaces, unless that key is taken.
    const prior = known.current;
    const used = new Set<number>();
    const take = (k: number | undefined) => {
      const key = k === undefined || used.has(k) ? nextKey.current++ : k;
      used.add(key);
      return key;
    };
    const kept = names.map((n) => (prior.includes(n) ? take(keys.current[prior.indexOf(n)]) : undefined));
    keys.current = names.map(
      (n, i) => kept[i] ?? take(prior.length === names.length && !names.includes(prior[i]) ? keys.current[i] : undefined)
    );
    known.current = names;
  }
  while (keys.current.length < rects.length) keys.current.push(nextKey.current++);
  keys.current.length = rects.length;

  const [open, setOpen] = useState<number | null>(null);
  /** The control that opened the editor (the area in the map, or its row), for focus to go back to as it closes. */
  const opener = useRef<HTMLElement | null>(null);
  const toggle = (key: number, from: HTMLElement) => {
    opener.current = from;
    setOpen(open === key ? null : key);
  };
  const hints = useMemo(() => gridHintHandlers('self'), []);
  useEffect(() => hints.clear, [hints]);
  const root = useRef<HTMLDivElement>(null);
  const focus = (selector: string) => requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(selector)?.focus());
  /** Closes the open editor, focus going back to the control it was opened from while that is there, else its row. */
  const close = (key: number) => {
    setOpen(null);
    const from = opener.current;
    opener.current = null;
    if (from?.isConnected) requestAnimationFrame(() => from.focus());
    else focus(`[data-area="${key}"] [data-area-open]`);
  };
  const id = useId();

  const save = (next: GridAreaRect[]) => {
    const text = next.length ? serializeGridAreas(next) : null;
    if (next.length && !text) return false;
    const written = text ?? (clears ? null : 'none');
    const mark = { text: written ?? '' };
    sent.current.push(mark);
    setPending(mark.text);
    // A refused save is dropped alone: a newer one still showing stays.
    const refused = () => {
      const at = sent.current.indexOf(mark);
      if (at < 0) return;
      sent.current.splice(at, 1);
      setPending(sent.current.at(-1)?.text ?? null);
    };
    const result = onSet(written);
    // A save that lands makes every older one moot: only it stays, until the saved value moves on. Otherwise a value
    // sent twice (out to B and back to A, saved as one) would leave B waiting, and a later B from someone else would
    // be taken for it.
    const landed = () => {
      const at = sent.current.indexOf(mark);
      if (at > 0) sent.current = sent.current.slice(at);
    };
    void Promise.resolve(result).then((r) => (r === null || r === false ? refused() : landed()), refused);
    return true;
  };

  const width = columns?.length || undefined;
  /** Adds an area at a cell (one pressed in the map), or at the first free one. */
  const add = (at?: { row: number; column: number }) => {
    const name = freshName(latest.current);
    const cell = at
      ? { name, columnStart: at.column, columnEnd: at.column, rowStart: at.row, rowEnd: at.row }
      : freeCell(latest.current, name, width);
    if (!cell || gridAreaRectError(cell, latest.current)) return;
    opener.current = null;
    const key = nextKey.current++;
    keys.current = [...keys.current, key];
    known.current = [...known.current, name];
    if (save([...latest.current, cell])) {
      setOpen(key);
      focus(`[data-area-editor="${key}"] input`);
    }
  };
  const remove = (key: number) => {
    const at = keys.current.indexOf(key);
    if (at < 0) return;
    const next = latest.current.filter((_, i) => i !== at);
    keys.current = keys.current.filter((k) => k !== key);
    known.current = next.map((r) => r.name);
    if (open === key) setOpen(null);
    const after = keys.current[Math.min(at, keys.current.length - 1)];
    save(next);
    focus(after === undefined ? '[data-area-add]' : `[data-area="${after}"] [data-area-open]`);
  };
  /** A change to one area, checked against the others first. Returns why it cannot be made, or null once it is. */
  const change = (key: number, rect: GridAreaRect): string | null => {
    const at = keys.current.indexOf(key);
    if (at < 0) return null;
    const others = latest.current.filter((_, i) => i !== at);
    const error = gridAreaRectError(rect, others);
    if (error) return error;
    const was = latest.current[at];
    if (JSON.stringify(was) === JSON.stringify(rect)) return null;
    known.current = latest.current.map((r, i) => (i === at ? rect.name : r.name));
    save(latest.current.map((r, i) => (i === at ? rect : r)));
    return null;
  };

  // On a phone that All sizes' areas do not reach (emptyNote says why), none is said for phones.
  const count = !rects.length && emptyNote ? 'None on phones' : rects.length === 1 ? '1 area' : `${rects.length || 'No'} areas`;
  const inherited = value === undefined && pending === null && rects.length > 0;
  const openName = open === null ? null : (rects[keys.current.indexOf(open)]?.name ?? null);
  return (
    <div
      className="style-areas"
      ref={root}
      role="group"
      aria-label={label}
      aria-describedby={describedBy}
      // Escape closes the open area's editor from its map region or row too, back to where it was opened from.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || open === null || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        close(open);
      }}
    >
      <div className="style-areas-head">
        <span className="style-areas-count" id={`${id}-count`}>
          {count}
        </span>
        <Tooltip label="Add area">
          <button
            type="button"
            className="icon-btn sm"
            aria-label="Add area"
            data-area-add
            aria-disabled={!freeCell(rects, freshName(rects), width) || undefined}
            onClick={() => add()}
          >
            <Plus aria-hidden="true" />
          </button>
        </Tooltip>
      </div>
      {/* Always drawn, empty cells and all: a grid with no areas yet shows where one can go. */}
      {columns && columns.length > 0 && (
        <GridDiagram
          label={`${label} map`}
          columns={columns ?? []}
          rows={diagramRows(rows, rects, rowSizes?.length ?? 0)}
          rowSizes={rowSizes}
          hint={hint ? 'self' : false}
          onCell={(row, column) => add({ row, column })}
          areas={rects}
          active={openName}
          inherited={inherited}
          areaAction="open"
          onArea={(name) => {
            const at = rects.findIndex((r) => r.name === name);
            const key = keys.current[at];
            const from = root.current?.querySelector<HTMLElement>(`[data-diagram-area="${CSS.escape(name)}"]`);
            if (key !== undefined && from) toggle(key, from);
          }}
        />
      )}
      {!rects.length && emptyNote && <p className="style-custom-hint">{emptyNote}</p>}
      {inherited && <p className="style-custom-hint">Showing the areas from elsewhere. A change here saves areas of its own.</p>}
      {rects.length > 0 && (
        <ul>
          {rects.map((r, i) => {
            const key = keys.current[i];
            return (
              <li key={key} data-area={key} className="style-area">
                <div className="style-area-head">
                  <button
                    type="button"
                    className="style-area-open"
                    data-area-open
                    aria-expanded={open === key}
                    aria-controls={`${id}-${key}`}
                    {...(hint ? hints.on(r) : {})}
                    onClick={(e) => toggle(key, e.currentTarget)}
                  >
                    <ChevronRight className="style-area-chevron" aria-hidden="true" />
                    <span className="style-area-name">{r.name}</span>
                    <span className="style-area-cells">{areaCells(r)}</span>
                  </button>
                  <Tooltip label="Remove">
                    <button type="button" className="icon-btn sm" aria-label={`Remove area ${r.name}`} onClick={() => remove(key)}>
                      <X aria-hidden="true" />
                    </button>
                  </Tooltip>
                </div>
                {open === key && (
                  <AreaEditor
                    id={`${id}-${key}`}
                    areaKey={key}
                    rect={r}
                    onChange={(next) => change(key, next)}
                    onClose={() => close(key)}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/** One area's name and cells, each field committed on Enter or leaving it, and checked before anything is written. */
function AreaEditor({
  id,
  areaKey,
  rect,
  onChange,
  onClose
}: {
  id: string;
  areaKey: number;
  rect: GridAreaRect;
  onChange: (next: GridAreaRect) => string | null;
  onClose: () => void;
}) {
  const [name, setName] = useState(rect.name);
  const [edges, setEdges] = useState<Record<Edge, string>>(() => edgeText(rect));
  // Why the draft cannot be written, and which fields it is about.
  const [problem, setProblem] = useState<{ text: string; on: 'name' | 'cells' } | null>(null);
  const problemId = useId();
  const box = useRef<HTMLDivElement>(null);
  // Opened below the map and the list, it is brought into view whole: its fields and Done, not just its name.
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'nearest' });
  }, []);
  // The saved area changing (a commit landing, an undo) brings the fields to it.
  const savedKey = JSON.stringify(rect);
  useEffect(() => {
    setName(rect.name);
    setEdges(edgeText(rect));
    setProblem(null);
  }, [savedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Leaving an edge field writes the draft, except for another edge field of the same area: moving an area means
   * changing its start and then its end, and the start alone can come after the old end. The draft is written when
   * focus leaves the edges (or on Enter, the arrows and Done). Name writes as it is left, as any field does.
   */
  const leaveField = (to: EventTarget | null) => {
    if (to instanceof HTMLInputElement && box.current?.querySelector('.style-area-edges')?.contains(to)) return;
    commit(name, edges);
  };
  /** Writes the draft when it can be; false, with the reason shown, when it cannot. */
  const commit = (nextName: string, nextEdges: Record<Edge, string>): boolean => {
    // An emptied name puts the area's name back.
    if (!nextName) {
      setName(rect.name);
      nextName = rect.name;
    }
    const nameError = areaNameError(nextName);
    if (nameError) {
      setProblem({ text: nameError, on: 'name' });
      return false;
    }
    const n = (e: Edge) => (/^\d+$/.test(nextEdges[e].trim()) ? Number(nextEdges[e].trim()) : NaN);
    const next: GridAreaRect = {
      name: nextName,
      columnStart: n('columnStart'),
      columnEnd: n('columnEnd'),
      rowStart: n('rowStart'),
      rowEnd: n('rowEnd')
    };
    const error = onChange(next);
    // A name another area has is the name's fault; anything else is where the cells are.
    setProblem(error ? { text: error, on: /already called/.test(error) ? 'name' : 'cells' } : null);
    return !error;
  };
  const invalid = (on: 'name' | 'cells') => (problem?.on === on ? { 'aria-invalid': true, 'aria-describedby': problemId } : {});
  const keys = (e: KeyboardEvent<HTMLInputElement>, edge?: Edge) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      onClose();
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      commit(name, edges);
      return;
    }
    if (!edge || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const now = Number(edges[edge]) || rect[edge];
    const stepped = Math.min(MAX_AREA_TRACKS, Math.max(1, now + (e.key === 'ArrowUp' ? 1 : -1)));
    const next = { ...edges, [edge]: String(stepped) };
    // A start stepped past its end takes the end along, and an end stepped before its start the start, so stepping
    // moves the area rather than stopping at an error.
    const pair = PAIR[edge];
    const other = Number(next[pair]) || rect[pair];
    if (edge.endsWith('Start') ? stepped > other : stepped < other) next[pair] = String(stepped);
    setEdges(next);
    commit(name, next);
  };

  return (
    <div
      ref={box}
      className="style-area-editor"
      id={id}
      role="group"
      aria-label={`Edit area ${rect.name}`}
      data-area-editor={areaKey}
      // Escape closes it from anywhere in it (Done too); a field's own Escape is handled first.
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <label className="style-area-field">
        <span>Name</span>
        <input
          className={`input sm mono${problem?.on === 'name' ? ' is-invalid' : ''}`}
          value={name}
          spellCheck={false}
          {...invalid('name')}
          // Spaces would split the name into two cells, so they never go in.
          onChange={(e) => setName(e.target.value.replace(/\s+/g, ''))}
          onBlur={() => commit(name, edges)}
          onKeyDown={(e) => keys(e)}
        />
      </label>
      <div className="style-area-edges" role="group" aria-label="Cells it covers">
        <span aria-hidden="true" />
        <span className="style-area-edge-head" aria-hidden="true">
          Start
        </span>
        <span className="style-area-edge-head" aria-hidden="true">
          End
        </span>
        {AXES.map(([axis, words]) => (
          <Fragment key={axis}>
            <span className="style-area-axis" aria-hidden="true">
              {words}
            </span>
            {EDGES.filter(([edge]) => edge.startsWith(axis)).map(([edge, fieldName]) => (
              <input
                key={edge}
                className={`input sm${problem?.on === 'cells' ? ' is-invalid' : ''}`}
                inputMode="numeric"
                aria-label={fieldName}
                value={edges[edge]}
                {...invalid('cells')}
                onChange={(e) => setEdges({ ...edges, [edge]: e.target.value.replace(/\s+/g, '') })}
                onBlur={(e) => leaveField(e.relatedTarget)}
                onKeyDown={(e) => keys(e, edge)}
              />
            ))}
          </Fragment>
        ))}
      </div>
      {problem && (
        <div className="field-error style-custom-error" id={problemId} role="alert">
          {problem.text} <span className="field-saved">Not saved.</span>
        </div>
      )}
      {/* Done writes the draft first: one that cannot be written stays open, with the reason. Pressing it leaves the
          field focused, so its blur does not check the draft a second time. */}
      <button type="button" className="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={() => commit(name, edges) && onClose()}>
        Done
      </button>
    </div>
  );
}

const edgeText = (r: GridAreaRect): Record<Edge, string> => ({
  columnStart: String(r.columnStart),
  columnEnd: String(r.columnEnd),
  rowStart: String(r.rowStart),
  rowEnd: String(r.rowEnd)
});

const CUSTOM = '\u0000custom';

/**
 * A grid item's Grid area: one of the names its grid gives its areas, Auto to place it as its order says, or a name
 * typed in (for areas a size or placement not shown here gives the grid). A name its grid does not have is kept, and
 * said so.
 */
export function GridAreaControl({
  label,
  value,
  underText,
  names,
  describedBy,
  onSet
}: {
  label: string;
  value: StyleValue | undefined;
  /** What shows through where nothing is set here. */
  underText: string;
  /** The named areas of the grid around the item, at the sizes the edit reaches. */
  names: string[];
  describedBy?: string;
  onSet: (v: StyleValue | null) => unknown;
}) {
  const set = typeof value === 'string' ? value : undefined;
  const [custom, setCustom] = useState(false);
  const [text, setText] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const problemId = useId();
  const field = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    setCustom(false);
    setProblem(null);
  }, [set]);
  useEffect(() => {
    if (custom) field.current?.focus();
  }, [custom]);
  const missing = set !== undefined && set !== 'auto' && !names.includes(set);
  const commit = () => {
    const name = text.trim();
    if (!name) return setCustom(false);
    const error = name === 'auto' ? null : areaNameError(name);
    if (error) return setProblem(error);
    setProblem(null);
    if (name === set) setCustom(false);
    else onSet(name);
  };
  return (
    <div className="style-area-pick">
      <select
        ref={picker}
        className={`select sm grow style-select${set === undefined ? ' is-inherited' : ' is-set'}`}
        value={custom ? CUSTOM : (set ?? '')}
        aria-label={label}
        aria-describedby={describedBy}
        onChange={(e) => {
          const v = e.target.value;
          if (v === CUSTOM) {
            setText(set && set !== 'auto' ? set : '');
            setProblem(null);
            setCustom(true);
          } else {
            // The custom field is put away here: choosing what is already saved may write nothing.
            setCustom(false);
            setProblem(null);
            // After a custom name, the choice is written even when it matches the saved one: that name may be on its way.
            if (custom || v !== (set ?? '')) onSet(v === '' ? null : v);
          }
        }}
      >
        <option value="">{underText || 'Not placed by name'}</option>
        <option value="auto">Auto</option>
        {missing && <option value={set}>{set} (not in this grid)</option>}
        {names.length > 0 && (
          <optgroup label="This grid's areas">
            {names.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </optgroup>
        )}
        <option value={CUSTOM}>Custom name…</option>
      </select>
      {custom && (
        <input
          ref={field}
          className={`input sm mono${problem ? ' is-invalid' : ''}`}
          value={text}
          spellCheck={false}
          placeholder="For example main"
          aria-label={`${label} name`}
          aria-invalid={!!problem || undefined}
          aria-describedby={problem ? problemId : undefined}
          onChange={(e) => setText(e.target.value.replace(/\s+/g, ''))}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              // Focus goes back to the menu it came from rather than being lost with the field.
              flushSync(() => {
                setCustom(false);
                setProblem(null);
              });
              picker.current?.focus();
            }
          }}
        />
      )}
      {problem && (
        <div className="field-error style-custom-error" id={problemId} role="alert">
          {problem}
        </div>
      )}
    </div>
  );
}

/** A set of named areas in words: "No areas", or how many and their names. */
export function describeGridAreas(value: StyleValue): string {
  const rects = gridAreaRects(value);
  if (!rects.length) return 'No areas';
  return `${rects.length === 1 ? '1 area' : `${rects.length} areas`} (${rects.map((r) => r.name).join(', ')})`;
}
