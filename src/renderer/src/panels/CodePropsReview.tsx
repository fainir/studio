import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeftRight, ChevronRight, CircleAlert, CircleCheck } from 'lucide-react';
import type { CodePropsTaken } from '@shared/api';
import { Spinner } from '../components/ui';
import { Tooltip } from '../components/Tooltip';
import {
  MAX_PROPERTIES,
  codePropsSync,
  declareFromCode,
  defaultsForCode,
  labelFromCodeName,
  removeProperties,
  sourceDefaults,
  writeDefaultsToCode,
  writePropsToCode,
  type SchemaRow
} from '../lib/prop-schema';

/**
 * Where a code component's properties and the props its code takes disagree (#5954), one property to a row: what the
 * code has, what Properties have, and on each side the choice that keeps it. Every choice changes the draft alone,
 * never the saved component: saving keeps them. Either side can always be edited by hand instead, from the line and
 * the field each row links to.
 *
 * - A prop the code takes that no property declares is added as a property, typed from the default the code writes.
 * - A default the code writes that is not the property's is taken into the property, or the property's is written
 *   into the code in place of the code's (#3152). One the save would carry into the property by itself (#2831) says so.
 * - A property the code never reads is written into the code's `$props()` with its default (#5239). A saved one is
 *   removed by hand in Properties, where its removal says what placements lose; a new component's starter ones may be
 *   removed here.
 *
 * What is settled stays counted, and listed on request, until the draft is saved or reverted, so a partial resolution
 * shows what is done as well as what is left. A difference is the property's, whatever kind it turns into on the way.
 */

/** The kinds of difference, by what is missing or unlike on either side. */
type DiffKind = 'new' | 'default' | 'unread' | 'manual' | 'invalid';
interface Diff {
  kind: DiffKind;
  /** The code name, which is also the row's key: one property, one row. */
  name: string;
  /** The property's label, or the one declaring it would give it. */
  label: string;
  /** The default the code writes, when it writes one (`computed` when it works one out). */
  code?: { value: unknown } | 'computed';
  /** The property's default. */
  prop?: unknown;
  /** The line of the code that takes it (for one the code never reads, the line of its `$props()`), from 1. */
  line?: number;
}

/** The line of `source` an offset is on, from 1. */
const lineAt = (source: string, at: number) => {
  let n = 1;
  for (let i = source.indexOf('\n'); i >= 0 && i < at; i = source.indexOf('\n', i + 1)) n++;
  return n;
};

/** Where the code takes a prop: the line of its name where `$props()` is destructured, else of the `$props()` it reads it from. */
function propLine(source: string, taken: CodePropsTaken, name: string): number | undefined {
  const at = taken.where?.props[name] ?? taken.props.find((p) => p.name === name)?.default?.at?.[0] ?? taken.where?.call;
  return at === undefined ? undefined : lineAt(source, at);
}

/** The kinds of property whose default is one plain value, handed to the code as it is. */
const PLAIN = new Set(['string', 'number', 'boolean', 'enum', 'icon']);
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** A default in words: text in quotes, on and off, anything else as the code would write it. */
const shown = (v: unknown) =>
  typeof v === 'string'
    ? `“${v}”`
    : typeof v === 'boolean'
      ? v
        ? 'On'
        : 'Off'
      : v === null
        ? 'null'
        : typeof v === 'object'
          ? JSON.stringify(v)
          : String(v);

/** A default as a row shows it, all of it, wrapping when it is long. */
function Value({ value }: { value: unknown }) {
  if (value === undefined) return <span className="cps-none">No default</span>;
  return <span className="cps-value">{shown(value)}</span>;
}

export function CodePropsReview({
  rows,
  taken,
  unreadable,
  saved,
  disabled,
  draft,
  onRows,
  onCode,
  onLine,
  onField,
  onMarks,
  untouched,
  stored
}: {
  rows: SchemaRow[];
  /** What the check found in the code as it stands, and the code it read; null while it has yet to say. */
  taken: { source: string; props: CodePropsTaken } | null;
  /** The check could not read the code as it stands (a syntax error): what it found last is from older code. */
  unreadable?: boolean;
  /** What the saved code takes, and the saved properties: the defaults the save carries over by itself (#2831). */
  saved?: { props: CodePropsTaken; properties: Record<string, unknown> } | null;
  disabled: boolean;
  /** The code or the properties have edits not saved: what was settled is remembered until they are saved or reverted. */
  draft: boolean;
  onRows: (edit: (rows: SchemaRow[]) => SchemaRow[]) => void;
  /** Put this code in the editor (Undo there takes it back). */
  onCode?: (code: string) => void;
  /** Show a line of the code. */
  onLine: (line: number) => void;
  /** Show a property in Properties, its default or its Remove button. */
  onField: (name: string, focus: 'default' | 'remove') => void;
  /** Told how each property that differs does, by code name, for Properties to mark it on its line. */
  onMarks?: (marks: Record<string, string>) => void;
  /** Properties nothing has been done to yet (a new component's starter ones), which taking the code's removes when unread. */
  untouched?: (row: SchemaRow) => boolean;
  /** The component is saved, and these are its properties: placements may have set them, so unread ones are removed by hand. */
  stored?: boolean;
}) {
  const headId = useId();
  const bodyId = useId();
  const panel = useRef<HTMLElement>(null);
  const head = useRef<HTMLElement | null>(null);
  const body = useRef<HTMLTableSectionElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  // The last check that could read the code: shown (and not acted on) while the check reads an edit, or can't.
  const last = useRef(taken);
  if (taken) last.current = taken;
  const now = taken ?? last.current;
  const stale = !taken && !!now && !!unreadable;
  const checking = !taken && !!now && !unreadable;
  const waiting = checking || stale;
  // Every property that has differed since the draft began, as it last did: those that no longer do are settled.
  const seen = useRef(new Map<string, Diff>());
  const [showSettled, setShowSettled] = useState(false);
  const [folded, setFolded] = useState(false);
  // The choice just made, by row and side: focus goes to the same side of the row now in its place, once it is.
  const refocus = useRef<{ row: number; side: number; from: Element | null } | null>(null);
  // What was last said of the progress: kept while the check reads an edit, so nothing is said again for each keystroke.
  const spoken = useRef('');

  const plan = (r: SchemaRow[], t: { source: string; props: CodePropsTaken }) => {
    const sync = codePropsSync(r, t.props);
    const declares = sync.add.length > 0 || sync.defaults.length > 0;
    const drop = declares && untouched ? r.filter((x) => sync.unread.includes(x.name.trim()) && untouched(x)) : [];
    return { sync, drop, fits: r.length - drop.length + sync.add.length <= MAX_PROPERTIES };
  };
  const work = now ? plan(rows, now) : null;
  const writes = now && onCode ? defaultsForCode(rows, now.props, now.source) : [];
  // The defaults the save takes into the properties by itself, as the code now writes them.
  const carried = new Set<string>();
  if (now && saved && stored) {
    const after = sourceDefaults(rows, saved.properties, saved.props, now.props);
    if (after !== rows) after.forEach((r, i) => r.schema.default !== rows[i].schema.default && carried.add(r.name.trim()));
  }

  // The differences as things stand, in the order the code takes its props, then the properties it never reads.
  const byName = new Map(rows.map((r) => [r.name.trim(), r]));
  const labelOf = (name: string) => String(byName.get(name)?.schema.label || '').trim() || labelFromCodeName(name);
  const diffs: Diff[] = [];
  if (now && work && !work.sync.ambiguous) {
    const { sync } = work;
    for (const p of now.props.props) {
      const row = byName.get(p.name);
      const code: Diff['code'] = p.default ? { value: p.default.value } : p.computed ? 'computed' : undefined;
      const base = { name: p.name, label: labelOf(p.name), code, line: propLine(now.source, now.props, p.name) };
      if (!row) {
        const kind: DiffKind = sync.invalid.includes(p.name) ? 'invalid' : sync.manual.includes(p.name) ? 'manual' : 'new';
        if (kind !== 'new' || sync.add.some((a) => a.name === p.name)) diffs.push({ kind, ...base });
        continue;
      }
      // A default unlike the property's, whether or not either side can take the other's as it is. The check says,
      // by the test its warning uses, while the property's default is still the one it was given (even that they
      // can't be compared); only a default edited since is compared here, until the check catches up.
      const value = row.schema.default;
      const checked = now.props.compared?.find((x) => x.name === p.name);
      const unlike =
        checked && same(checked.against, value)
          ? checked.same === false
          : sync.defaults.some((d) => d.name === p.name) ||
            writes.some((w) => w.name === p.name) ||
            (!!p.default && PLAIN.has(String(row.schema.type)) && value !== undefined && !same(p.default.value, value));
      if (unlike) diffs.push({ kind: 'default', ...base, prop: value });
    }
    const call = now.props.where?.call;
    const propsLine = call === undefined ? undefined : lineAt(now.source, call);
    for (const name of sync.unread)
      diffs.push({ kind: 'unread', name, label: labelOf(name), prop: byName.get(name)?.schema.default, line: propsLine });
  }
  const keys = diffs.map((d) => `${d.kind}:${d.name}`).join('\n');
  const differs = new Set(diffs.map((d) => d.name));

  // Remembered while there is a draft; a saved or reverted one starts again from what differs now. A prop gone from the
  // code that no property declared is settled (No longer in the code), unless it was a name half typed: one the code
  // now takes longer or shorter, which was never a difference to settle and goes.
  if (now && !waiting) {
    if (!draft) {
      seen.current = new Map(diffs.map((d) => [d.name, d]));
      if (showSettled) setShowSettled(false);
    } else {
      for (const d of diffs) seen.current.set(d.name, d);
      const inCode = new Set(now.props.props.map((p) => p.name));
      const typed = (name: string) => [...inCode].some((c) => c !== name && (c.startsWith(name) || name.startsWith(c)));
      for (const [name, d] of seen.current)
        if (
          !differs.has(name) &&
          !byName.has(name) &&
          !inCode.has(name) &&
          (d.kind === 'new' || d.kind === 'manual' || d.kind === 'invalid') &&
          typed(name)
        )
          seen.current.delete(name);
    }
  }
  const settled = draft ? [...seen.current.values()].filter((d) => !differs.has(d.name)) : [];
  const total = diffs.length + settled.length;

  // The properties that differ, marked on their lines in Properties.
  const marks = JSON.stringify(
    Object.fromEntries(
      diffs.flatMap((d) =>
        d.kind === 'default' ? [[d.name, 'Code differs']] : d.kind === 'unread' ? [[d.name, 'Not read by the code']] : []
      )
    )
  );
  const toldMarks = useRef(onMarks);
  toldMarks.current = onMarks;
  useEffect(() => toldMarks.current?.(JSON.parse(marks) as Record<string, string>), [marks]);
  useEffect(() => () => toldMarks.current?.({}), []);

  // Before the dialog's focus keeper looks (a timeout after the render). Only when the choice took focus with it, or
  // focus is still in the review: an author who has moved on is left where they are.
  useLayoutEffect(() => {
    const to = refocus.current;
    if (!to || waiting) return;
    refocus.current = null;
    const at = document.activeElement;
    if (at && at !== document.body && at.isConnected && at !== to.from) return;
    const rowsNow = body.current?.querySelectorAll<HTMLTableRowElement>(':scope > tr');
    const row = rowsNow?.length ? rowsNow[Math.min(to.row, rowsNow.length - 1)] : undefined;
    const usable = (el: Element | null | undefined) => el?.querySelector<HTMLElement>('button.cps-act:not(:disabled)');
    (usable(row?.cells[to.side]) ?? usable(row) ?? head.current)?.focus();
  }, [keys, waiting]);

  // A row scrolled to, or focused, clears the stuck column headings however tall their choices make them.
  useEffect(() => {
    const box = scroller.current;
    const headings = box?.querySelector('thead');
    if (!box || !headings || typeof ResizeObserver === 'undefined') return;
    const fit = () => box.style.setProperty('scroll-padding-top', `${headings.getBoundingClientRect().height + 4}px`);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(headings);
    return () => watch.disconnect();
  }, [diffs.length > 0, folded]);

  const ambiguous = !!work?.sync.ambiguous && !waiting;
  const visible = !!now && !!work && !work.sync.ambiguous && (diffs.length > 0 || settled.length > 0);
  const left = diffs.length;
  // All settled, as last read: a match is said only of code the check has read as it stands.
  const cleared = visible && left === 0;
  const done = cleared && !waiting;
  const progress = ambiguous
    ? 'Two properties share a code name: the code and Properties are compared again once they don’t.'
    : !visible
      ? spoken.current && 'The code and Properties match.'
      : done
        ? `The code and Properties match. ${total === 1 ? 'The difference is' : `All ${total} differences are`} settled in this draft.`
        : settled.length
          ? `${left} of ${total} differences left.`
          : `${left} ${left === 1 ? 'difference' : 'differences'} between the code and Properties.`;
  const status = (
    <span className="sr-only" role="status">
      {/* Said once when the code can't be read, and not again for each keystroke while it can't or is being read. */}
      {stale
        ? (spoken.current = 'The code can’t be read until its errors are fixed, so it isn’t compared with Properties.')
        : checking
          ? spoken.current
          : (spoken.current = progress)}
    </span>
  );
  // The status stays one node in one place whatever shows, so what it says is always heard.
  if (ambiguous)
    return (
      <>
        <section className="code-props-sync done" aria-labelledby={headId}>
          <div className="cps-head">
            <h3 className="cps-title" id={headId}>
              <span className="cps-fold">
                <CircleAlert className="cps-icon" aria-hidden="true" />
                The code and Properties can’t be compared
              </span>
            </h3>
            <span className="cps-hint">Two properties share a code name. Give each its own in Properties.</span>
          </div>
        </section>
        {status}
      </>
    );
  if (!visible || !work || !now)
    return (
      <>
        {null}
        {status}
      </>
    );
  const { sync, drop, fits } = work;
  const source = now;

  const names = (list: string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
  /** Run a choice made on a row's side, then put focus on the same side of the row that takes its place. */
  const choose = (row: number, side: number, run: () => void) => {
    refocus.current = { row, side, from: document.activeElement };
    run();
  };
  // One property's difference taken from the code into the properties, worked out from the rows as they are then.
  const takeOne = (name: string) =>
    onRows((r) => {
      const { sync: s } = plan(r, source);
      if (s.ambiguous) return r;
      const add = s.add.filter((a) => a.name === name);
      if (r.length + add.length > MAX_PROPERTIES) return r;
      return declareFromCode(r, { ...s, add, defaults: s.defaults.filter((d) => d.name === name) });
    });
  const takeAll = () =>
    onRows((r) => {
      const p = plan(r, source);
      return p.sync.ambiguous || !p.fits
        ? r
        : declareFromCode(
            r,
            p.sync,
            p.drop.map((x) => x.key)
          );
    });
  const fromCode = sync.add.length + sync.defaults.length + drop.length;
  // Everything the Properties column can write into the code at once: its unread properties, then its defaults. The
  // new props go after every default the code writes, so the defaults' places hold.
  const unreadIn = onCode && sync.unread.length ? writePropsToCode(source.source, rows, source.props, sync.unread) : null;
  const intoCount = writes.length + (unreadIn?.names.length ?? 0);
  const intoCode = intoCount
    ? writes.length
      ? writeDefaultsToCode(unreadIn?.code ?? source.source, writes)
      : (unreadIn?.code ?? null)
    : null;
  const counted = (parts: Array<[number, string]>, where: string, to: string) => {
    const said = parts.filter(([n]) => n > 0).map(([n, verb]) => `${verb} ${n}`);
    const text = said.length < 2 ? said.join('') : `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}`;
    const whole = `${text} ${said.length === 1 && parts.find(([n]) => n > 0)![1] === 'add' ? to : where}`;
    return whole[0].toUpperCase() + whole.slice(1);
  };
  const takeLabel = counted(
    [
      [sync.add.length, 'add'],
      [sync.defaults.length, 'update'],
      [drop.length, 'remove']
    ],
    'in Properties',
    'to Properties'
  );
  const intoLabel = counted(
    [
      [writes.length, 'update'],
      [unreadIn?.names.length ?? 0, 'add']
    ],
    'in the code',
    'to the code'
  );
  const labelFor = (name: string) => diffs.find((x) => x.name === name)?.label ?? labelOf(name);
  const takeScope = [
    sync.add.length ? `Adds ${names(sync.add.map((a) => labelFor(a.name)))} as ${sync.add.length === 1 ? 'a property' : 'properties'}` : '',
    sync.defaults.length
      ? `takes the code’s ${sync.defaults.length === 1 ? 'default' : 'defaults'} for ${names(sync.defaults.map((d) => labelFor(d.name)))}`
      : '',
    drop.length ? `removes ${names(drop.map((x) => String(x.schema.label || x.name)))}, which the code never reads` : ''
  ]
    .filter(Boolean)
    .join(', and ');
  const writeScope = [
    writes.length
      ? `Writes the ${writes.length === 1 ? 'default' : 'defaults'} Properties have for ${names(writes.map((w) => labelFor(w.name)))} into the code`
      : '',
    unreadIn?.names.length ? `adds ${names(unreadIn.names.map(labelFor))} to its props` : ''
  ]
    .filter(Boolean)
    .join(', and ')
    .replace(/^a/, 'A')
    .concat('.');

  /** A choice on a row's side; one that only goes somewhere (`nav`) settles nothing, so focus goes with it. */
  const act = (row: number, side: number, label: string, name: string, run: () => void, ok = true, nav = false) => (
    <button
      type="button"
      className="btn btn-sm cps-act"
      disabled={disabled || !ok}
      aria-disabled={waiting || undefined}
      aria-label={`${label}, ${name}`}
      onClick={() => !waiting && (nav ? run() : choose(row, side, run))}
    >
      {label}
    </button>
  );
  const said = (v: unknown) => (v === undefined ? 'no default' : shown(v));

  /** What one row's two sides hold: each a value and the choice that keeps it, with a line under it when one is owed. */
  const sides = (d: Diff, i: number): [ReactNode, ReactNode] => {
    const codeValue = d.code === 'computed' ? <span className="cps-none">Worked out in the code</span> : <Value value={d.code?.value} />;
    const side = (value: ReactNode, action?: ReactNode, note?: ReactNode) => (
      <>
        <div className="cps-in">
          {value}
          {action}
        </div>
        {note && <p className="cps-why">{note}</p>}
      </>
    );
    switch (d.kind) {
      case 'new': {
        // The kind of property declaring it makes, as declaring from the code types it.
        const v = d.code !== 'computed' ? d.code?.value : undefined;
        const kind = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'on/off' : 'text';
        return [
          side(
            codeValue,
            act(i, 1, 'Add to Properties', `${d.label} as a ${kind} property`, () => takeOne(d.name), rows.length < MAX_PROPERTIES)
          ),
          side(<span className="cps-none">No property</span>)
        ];
      }
      case 'default': {
        const take = sync.defaults.some((x) => x.name === d.name);
        const write = writes.filter((w) => w.name === d.name);
        return [
          side(
            codeValue,
            take &&
              act(
                i,
                1,
                'Use in Properties',
                `the code’s default ${said(d.code !== 'computed' ? d.code?.value : undefined)} for ${d.label}`,
                () => takeOne(d.name)
              ),
            // Left as it is, the save carries the code's new default into the property (#2831): said with the value
            // that wins, so leaving it is a choice too.
            carried.has(d.name) ? 'Save copies this default to Properties.' : null
          ),
          side(
            <Value value={d.prop} />,
            write.length > 0 &&
              act(i, 2, 'Use in the code', `the property’s default ${said(d.prop)} for ${d.label}`, () => {
                const next = writeDefaultsToCode(source.source, write);
                if (next !== null) onCode?.(next);
              }),
            !take && !write.length ? 'Neither takes the other’s as written: change one by hand.' : null
          )
        ];
      }
      case 'unread': {
        const toCode = onCode ? writePropsToCode(source.source, rows, source.props, [d.name]) : null;
        const row = byName.get(d.name);
        // Removed here only when nothing was done to it (a new component's starter one); otherwise in Properties,
        // with its Undo, and for a saved one the warning about its placements.
        const here = !stored && !!row && !!untouched?.(row);
        return [
          here
            ? side(
                <span className="cps-none">Not read</span>,
                act(i, 1, 'Remove property', d.label, () => onRows((r) => removeProperties(r, [d.name])))
              )
            : side(
                <span className="cps-none">Not read</span>,
                act(i, 1, 'Remove in Properties…', `${d.label}: opens it at Remove property`, () => onField(d.name, 'remove'), true, true),
                stored ? <span className="cps-warn">Removing it clears what placements set in it.</span> : null
              ),
          side(
            <Value value={d.prop} />,
            toCode && act(i, 2, 'Add to the code', d.label, () => onCode?.(toCode.code)),
            toCode || !onCode ? null : 'Take it from $props() in the code by hand.'
          )
        ];
      }
      case 'manual':
        return [
          side(codeValue, null, 'No property takes this default as written: declare it by hand.'),
          side(<span className="cps-none">No property</span>)
        ];
      case 'invalid':
        return [
          side(<span className="cps-none">Not a code name a property can have</span>, null, 'Rename it in the code.'),
          side(<span className="cps-none">No property</span>)
        ];
    }
  };

  /** What became of a property's difference, worked out from the rows and the code as they are now. */
  const outcome = (d: Diff) => {
    const row = byName.get(d.name);
    const inCode = source.props.props.find((p) => p.name === d.name);
    if (!row) return d.kind === 'new' || d.kind === 'manual' || d.kind === 'invalid' ? 'No longer in the code' : 'Property removed';
    if (!inCode) return 'No longer in the code';
    if (d.kind === 'unread') return 'Added to the code';
    if (d.kind === 'default') {
      if (d.code !== 'computed' && d.code && row.schema.default === d.code.value) return 'Properties use the code’s default';
      if (inCode.default?.value === d.prop) return 'The code uses the property’s default';
      return 'They match now';
    }
    return 'Added to Properties';
  };

  const hint = checking ? (
    <>
      <Spinner decorative /> Checking the draft…
    </>
  ) : stale ? (
    <>
      <CircleAlert aria-hidden="true" /> The code can’t be read until its errors are fixed: these are from the last version that could.
    </>
  ) : done ? (
    stored ? (
      'In this draft. Save to keep it.'
    ) : (
      'They are kept when you create the component.'
    )
  ) : stored ? (
    'Choices change the draft until you save.'
  ) : (
    'Your choices change the draft.'
  );
  const title = done
    ? 'The code and Properties match'
    : cleared
      ? 'The code and Properties matched when last read'
      : settled.length
        ? `${left} of ${total} differences left`
        : `${left} ${left === 1 ? 'difference' : 'differences'} between the code and Properties`;
  return (
    <>
      <section
        ref={panel}
        className={`code-props-sync${done ? ' done' : ''}${folded ? ' folded' : ''}`}
        aria-labelledby={headId}
        aria-busy={checking || undefined}
      >
        <div className="cps-head">
          <h3 className="cps-title" id={headId}>
            {done ? (
              // Settled, there are no rows to fold: what changed opens from the heading's line instead.
              <span className="cps-fold" ref={(el) => void (head.current = el)} tabIndex={-1}>
                <CircleCheck className="cps-icon done" aria-hidden="true" />
                {title}
              </span>
            ) : (
              <button
                type="button"
                className="cps-fold"
                ref={(el) => void (head.current = el)}
                aria-expanded={!folded}
                aria-controls={bodyId}
                onClick={() => setFolded((f) => !f)}
              >
                <ChevronRight className="cps-chevron" aria-hidden="true" />
                <ArrowLeftRight className="cps-icon" aria-hidden="true" />
                {title}
              </button>
            )}
          </h3>
          <span className={`cps-hint${stale ? ' stale' : ''}`}>{hint}</span>
          {done && (
            <button
              type="button"
              className="cps-settled-toggle"
              aria-expanded={showSettled}
              aria-controls={bodyId}
              onClick={() => setShowSettled((v) => !v)}
            >
              <ChevronRight className="cps-chevron" aria-hidden="true" />
              Show what changed ({settled.length})
            </button>
          )}
        </div>
        <div className="cps-scroll" id={bodyId} ref={scroller} hidden={done ? !showSettled : folded}>
          {!fits && (
            <p className="cps-why cps-limit">
              Adding them all would make more than {MAX_PROPERTIES} properties, the most a component can have:{' '}
              {rows.length < MAX_PROPERTIES
                ? `add up to ${MAX_PROPERTIES - rows.length} one at a time, or take fewer props in the code.`
                : 'take fewer props in the code first.'}
            </p>
          )}
          {left > 0 && (
            <table className="cps-table" role="table">
              <thead role="rowgroup">
                <tr role="row">
                  <th scope="col" role="columnheader">
                    Property
                  </th>
                  <th scope="col" role="columnheader">
                    <span className="cps-col">
                      In the code
                      {/* The whole column's choices at once, named as each row's are. */}
                      {fromCode > 1 && (
                        <Tooltip state={`${takeScope}.`}>
                          <button
                            type="button"
                            className="btn btn-sm cps-bulk"
                            disabled={disabled || !fits}
                            aria-disabled={waiting || undefined}
                            onClick={() => !waiting && ((refocus.current = { row: 0, side: 1, from: document.activeElement }), takeAll())}
                          >
                            {takeLabel}
                          </button>
                        </Tooltip>
                      )}
                    </span>
                  </th>
                  <th scope="col" role="columnheader">
                    <span className="cps-col">
                      In Properties
                      {intoCode !== null && intoCount > 1 && (
                        <Tooltip state={writeScope}>
                          <button
                            type="button"
                            className="btn btn-sm cps-bulk"
                            disabled={disabled}
                            aria-disabled={waiting || undefined}
                            onClick={() =>
                              !waiting && ((refocus.current = { row: 0, side: 2, from: document.activeElement }), onCode?.(intoCode))
                            }
                          >
                            {intoLabel}
                          </button>
                        </Tooltip>
                      )}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody ref={body} role="rowgroup">
                {diffs.map((d, i) => {
                  const [code, props] = sides(d, i);
                  return (
                    <tr key={d.name} role="row">
                      <th scope="row" role="rowheader" className="cps-name">
                        {byName.has(d.name) ? (
                          <button
                            type="button"
                            className="link-btn cps-field"
                            aria-label={`${d.label}, show it in Properties`}
                            onClick={() => onField(d.name, 'default')}
                          >
                            {d.label}
                          </button>
                        ) : (
                          <span className="cps-label">{d.label}</span>
                        )}
                        <span className="cps-where">
                          <span className="sr-only">, code name </span>
                          <code className="cps-code-name">{d.name}</code>
                          {d.line && (
                            <>
                              <span className="sr-only">, </span>
                              <Tooltip
                                state={
                                  d.kind === 'unread' ? 'Where the code takes its props, with $props()' : `Where the code takes ${d.name}`
                                }
                              >
                                <button
                                  type="button"
                                  className="link-btn cps-line"
                                  aria-label={`Line ${d.line}`}
                                  aria-disabled={stale || undefined}
                                  onClick={() => !stale && onLine(d.line!)}
                                >
                                  Line {d.line}
                                </button>
                              </Tooltip>
                            </>
                          )}
                        </span>
                      </th>
                      <td className="cps-side" role="cell">
                        {code}
                      </td>
                      <td className="cps-side" role="cell">
                        {props}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {settled.length > 0 && (
            <div className="cps-settled">
              {!done && (
                <button type="button" className="cps-settled-toggle" aria-expanded={showSettled} onClick={() => setShowSettled((v) => !v)}>
                  <ChevronRight className="cps-chevron" aria-hidden="true" />
                  {settled.length} settled
                </button>
              )}
              {showSettled && (
                <ul className="cps-settled-list">
                  {settled.map((d) => (
                    <li key={d.name}>
                      <CircleCheck aria-hidden="true" />
                      <span className="cps-settled-name">{d.label}</span>
                      <span className="sr-only">, </span>
                      <span className="cps-settled-what">{outcome(d)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>
      {status}
    </>
  );
}
