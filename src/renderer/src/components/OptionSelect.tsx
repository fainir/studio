/**
 * A select whose options each carry a mark, a name, a line saying what the option is and, at the end, its state: a
 * select-only combobox (WAI-ARIA APG). For a choice with a good default that most people keep, where each option
 * needs a word of explanation that a native select can't show (where a website publishes, say). With few options
 * whose comparison is the point, radio cards (Segmented `cards`) are the better control.
 *
 * The button shows the chosen option's mark and name, nothing more: its state is for comparing in the list, and what
 * the select controls says it for the chosen one (a host's own card, Connected as …). A recommendation is said in
 * words, in the option's detail and the help under the select, never as a tag beside the name (#4003). In a list whose
 * options carry no mark, the chosen one's check leads its row, in a column every row keeps, as the menus' does; with
 * marks, the mark leads and the check sits at the row's end, before its state.
 *
 * Focus stays on the button; the open list's highlighted option is its `aria-activedescendant`. Closed: Down, Up,
 * Enter, Space and Alt+Down open it at the chosen option, Home and End at the first and last, and typing opens it at
 * the first option whose name starts so. Open: Up, Down, Home, End, Page Up and Page Down move, typing jumps, Enter
 * and Space choose and close, Alt+Up chooses and closes, Tab chooses the option the keys moved to (not one the pointer
 * only passed over) and moves on, Escape closes and changes nothing.
 * An unavailable option is still listed and reached by the keys, with its reason as its visible state, and it is never
 * chosen. A click on an option chooses it; a click elsewhere closes the list.
 *
 * With `search` (a long list, such as every CSS cursor), the open list starts with a field that narrows it to the
 * options whose name or value holds what is typed, and focus moves into that field: it is then the combobox, and Up,
 * Down, Page Up, Page Down, Enter, Escape and Tab work the list from it as they do from the button. Typing on the closed
 * button opens it with that letter in the field. Escape, a choice, or Tab hands focus back to the button.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Search } from 'lucide-react';
import { isImeComposing } from '../lib/ime';
import { ignoreHeldKey, openDialogs, watchDialogs } from './ui';

export interface OptionSelectOption<T extends string> {
  value: T;
  /** The option's name: what the button shows and what typing finds it by. */
  label: string;
  icon?: ReactNode;
  /** In the list, a line under the name saying what the option is (and, for one recommended, that it is). */
  detail?: ReactNode;
  /** At the end of its row in the list: Connected, say, or why it is unavailable. */
  status?: string;
  /** Options with the same group are listed together under its name, in the order the groups first appear. */
  group?: string;
  /** Listed and reachable by the keys, never chosen: `status` says why. */
  disabled?: boolean;
}

/** A field at the top of the open list that narrows it (see OptionSelect). */
export interface OptionSelectSearch {
  /** The field's accessible name. */
  label: string;
  placeholder?: string;
  /** Said in the list when nothing matches. */
  empty: string;
}

const folded = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * The options whose name or value holds the query, ignoring case and accents; every option for an empty query. In a list
 * without groups, an option whose value or name is the query comes first, then those whose name starts with it, so Enter
 * takes the one meant ("fr" is French, not the "fr" in South Africa).
 */
export function matchingOptions<T extends string>(options: Array<OptionSelectOption<T>>, query: string): Array<OptionSelectOption<T>> {
  const q = folded(query.trim());
  if (!q) return options;
  const found = options.filter((o) => folded(o.label).includes(q) || folded(o.value).includes(q));
  if (found.some((o) => o.group)) return found;
  const rank = (o: OptionSelectOption<T>) => (folded(o.value) === q || folded(o.label) === q ? 0 : folded(o.label).startsWith(q) ? 1 : 2);
  return found.sort((a, b) => rank(a) - rank(b));
}

export function OptionSelect<T extends string>({
  value,
  options: all,
  onChange,
  labelledBy,
  describedBy,
  disabled,
  className,
  testId,
  onOpenChange,
  search,
  listClassName,
  onActive,
  tabChooses = true,
  align = 'start',
  id: buttonId
}: {
  value: T;
  options: Array<OptionSelectOption<T>>;
  onChange: (v: T) => void;
  /** The visible label's ID: the select is named by it. */ labelledBy: string;
  describedBy?: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
  /** The list opened or closed. */ onOpenChange?: (open: boolean) => void;
  /** A field that narrows a long list as the author types. */ search?: OptionSelectSearch;
  /** A class for the open list, which is in the body, out of reach of the select's own. */ listClassName?: string;
  /**
   * The option the pointer or the keys are on while the list is open, null once it closes: to show what it would do
   * before it is chosen (a component's design options, lib/variant-preview).
   */
  onActive?: (v: T | null) => void;
  /** Tab chooses the option the keys moved to. Off where only a click or Enter chooses (Tab, like Escape, changes nothing). */
  tabChooses?: boolean;
  /**
   * The edge of the button a list wider than it lines up with: its start (the default), or its end, for a select at
   * the end of its line (a gallery's Sort), so the list opens back over what it orders rather than past it. A list that
   * has no room on its side lines up with the other edge.
   */
  align?: 'start' | 'end';
  /** The button's ID, for a label that names it. */
  id?: string;
}) {
  const id = useId();
  const listId = `${id}-list`;
  const optionId = (i: number) => `${id}-o${i}`;
  const [open, setOpenState] = useState(false);
  const [active, setActive] = useState(0);
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const typed = useRef({ text: '', at: 0 });
  // The highlighted option was reached by the keys, not the pointer passing over it: only then does Tab choose it.
  const keyed = useRef(false);
  // The keys are working the open list (it opened from them, or they moved in it since the pointer last did): the
  // highlighted row then shows the focus ring as well as its fill, as a menu's row does. Unlike `keyed`, opening the
  // list from the keys is enough, and a name typed that matches nothing still counts.
  const [driving, setDriving] = useState(false);
  // What the list shows: every option, or with a search, those matching what is typed.
  const options = search ? matchingOptions(all, query) : all;
  const at = options.findIndex((o) => o.value === value);
  const chosen = search ? at : Math.max(0, at);
  const current = all.find((o) => o.value === value) ?? (search ? undefined : all[0]);

  const setOpen = (o: boolean) => {
    // A name typed belongs to one opening: the next starts from its first letter.
    if (!o) typed.current = { text: '', at: 0 };
    setOpenState(o);
    onOpenChange?.(o);
  };
  // With a search, the list opens whole: the last query's places say nothing about where the choice is in it.
  const show = (at = search ? -1 : chosen, byKeys = false) => {
    if (disabled || !all.length) return;
    keyed.current = false;
    setDriving(byKeys);
    if (search) setQuery('');
    const list = search ? all : options;
    setActive(
      Math.max(
        0,
        Math.min(
          list.length - 1,
          search && at < 0
            ? Math.max(
                0,
                list.findIndex((o) => o.value === value)
              )
            : at
        )
      )
    );
    setOpen(true);
  };
  /** Closed, with focus back on the button: from the search field, where focus would otherwise be lost with the list. */
  const close = () => {
    setOpen(false);
    if (search) button.current?.focus();
  };
  // The search field takes focus as the list opens.
  useEffect(() => {
    if (open && search) field.current?.focus();
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const choose = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return false;
    if (o.value !== value) onChange(o.value);
    return true;
  };
  // Disabled while open (a publish starting, say): the list goes with it.
  useEffect(() => {
    if (disabled && open) setOpen(false);
  }, [disabled]); // eslint-disable-line react-hooks/exhaustive-deps
  // The list hangs over everything (portalled to the body, so a scrolling dialog neither clips it nor scrolls to show
  // it): under the button at its width, above it when only that side has room, and otherwise on the roomier side,
  // scrolling within itself. Kept 8px inside the window, and following the button as what holds it scrolls; the button
  // scrolled out of sight closes it, and so does a dialog opening over the one that holds it.
  useLayoutEffect(() => {
    if (!open) return;
    const place = (e?: Event) => {
      const el = list.current;
      const b = button.current;
      // Its own scrolling moves nothing (the options under a search field scroll within it).
      if (!el || !b || (e?.target instanceof Node && el.contains(e.target))) return;
      if (outOfSight(b)) return setOpen(false);
      const a = b.getBoundingClientRect();
      // At the button's width, or wider where the list's style asks for more (a narrow inspector field).
      const width = Math.min(Math.max(a.width, Number.parseFloat(getComputedStyle(el).minWidth) || 0), innerWidth - 16);
      el.style.width = `${Math.round(width)}px`;
      // Its whole height, measured under any cap it has, so the cap never lifts and its scroll is kept; no taller than
      // the most its style allows (--option-select-max: a long list opens as one to scroll, not a curtain).
      const most = Number.parseFloat(getComputedStyle(el).getPropertyValue('--option-select-max')) || Infinity;
      const scroller = scrolling(el);
      const h = Math.min(el.offsetHeight - scroller.clientHeight + scroller.scrollHeight, most);
      const below = innerHeight - 8 - (a.bottom + GAP);
      const above = a.top - GAP - 8;
      const under = h <= below || (h > above && below >= above);
      const room = Math.max(0, under ? below : above);
      el.style.maxHeight = h > room ? `${Math.floor(room)}px` : Number.isFinite(most) ? `${most}px` : '';
      el.style.top = `${Math.round(under ? a.bottom + GAP : a.top - GAP - Math.min(h, room))}px`;
      // Lined up with the button's start or end, in its reading direction: the other edge when that side has no room
      // in the window, and only then kept inside it.
      const rtl = getComputedStyle(b).direction === 'rtl';
      const fromLeft = a.left;
      const fromRight = a.right - width;
      const fits = (x: number) => x >= 8 && x + width <= innerWidth - 8;
      const wantRight = (align === 'end') !== rtl;
      const x = wantRight
        ? fits(fromRight) || !fits(fromLeft)
          ? fromRight
          : fromLeft
        : fits(fromLeft) || !fits(fromRight)
          ? fromLeft
          : fromRight;
      el.style.left = `${Math.round(Math.max(8, Math.min(x, innerWidth - 8 - width)))}px`;
    };
    place();
    // A dialog's entrance moves the button without a scroll: placed again once it settles.
    const settled = () => place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    window.addEventListener('animationend', settled, true);
    const covered = watchDialogs(() => {
      const top = openDialogs[openDialogs.length - 1];
      if (top && button.current && !top.contains(button.current)) setOpen(false);
    });
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      window.removeEventListener('animationend', settled, true);
      covered();
    };
  }, [open, all, query]); // eslint-disable-line react-hooks/exhaustive-deps
  // The highlighted option kept in view within the list (never by scrolling what holds the select).
  useEffect(() => {
    const el = open && list.current?.querySelector<HTMLElement>(`#${CSS.escape(optionId(Math.min(active, options.length - 1)))}`);
    if (el) scrollWithin(scrolling(list.current!), el);
  }, [open, active, query]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The next option whose name starts with what has been typed in the last moment, from the one after `from`. */
  const typeAhead = (key: string, from: number): number => {
    const now = performance.now();
    const t = typed.current;
    t.text = now - t.at < 700 ? t.text + key.toLowerCase() : key.toLowerCase();
    t.at = now;
    // The same letter pressed again steps through the options that start with it.
    const repeat = t.text.length > 1 && [...t.text].every((c) => c === t.text[0]);
    const needle = repeat ? t.text[0] : t.text;
    const start = repeat || t.text.length === 1 ? from + 1 : from;
    for (let n = 0; n < options.length; n++) {
      const i = (start + n) % options.length;
      if (options[i].label.toLowerCase().startsWith(needle)) return i;
    }
    return -1;
  };

  // The highlighted option, kept on the list when it changes under it (a value saved meanwhile narrows it): the one
  // shown, named to assistive technology, and moved from and chosen by the keys.
  const shownActive = Math.min(active, Math.max(0, options.length - 1));
  const keys = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (isImeComposing(e) || disabled) return;
    // Enter and Space open the list and choose from it on a fresh press only: held, they would open it, take the option
    // under the highlight and open it again, over and over, as focus stays here. Held arrows still step, and typing types.
    if (e.repeat && (e.key === 'Enter' || e.key === ' ')) return ignoreHeldKey.onKeyDown(e);
    const last = options.length - 1;
    const printable = e.key.length === 1 && e.key !== ' ' && !e.metaKey && !e.ctrlKey && !e.altKey;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') show(undefined, true);
      else if (e.key === 'Home') (show(0, true), (keyed.current = true));
      else if (e.key === 'End') (show(search ? all.length - 1 : last, true), (keyed.current = true));
      else if (printable && search) {
        // A search typed is not a choice: only the arrow keys make one that Tab takes.
        show(undefined, true);
        setQuery(e.key);
        setActive(0);
      } else if (printable) {
        const at = typeAhead(e.key, chosen);
        show(at < 0 ? chosen : at, true);
        // A name typed is a choice the keys made: Tab takes it.
        if (at >= 0) keyed.current = true;
      } else return;
      e.preventDefault();
      return;
    }
    const moves = ['ArrowDown', 'ArrowUp', 'Home', 'End', 'PageDown', 'PageUp'];
    // A name typed takes the highlight only when it matches one (below): one that matches nothing leaves the row the
    // pointer is on unchosen by Tab.
    if (moves.includes(e.key) && !e.altKey) keyed.current = true;
    if (moves.includes(e.key) || printable) setDriving(true);
    if (e.key === 'ArrowDown' && e.altKey) setActive(shownActive);
    else if (e.key === 'ArrowUp' && e.altKey) {
      choose(shownActive);
      setOpen(false);
    } else if (e.key === 'ArrowDown') setActive(Math.min(last, shownActive + 1));
    else if (e.key === 'ArrowUp') setActive(Math.max(0, shownActive - 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(last);
    else if (e.key === 'PageDown') setActive(Math.min(last, shownActive + 10));
    else if (e.key === 'PageUp') setActive(Math.max(0, shownActive - 10));
    else if (e.key === 'Enter' || e.key === ' ') {
      // An unavailable option keeps the list open: its reason is what the author reads.
      if (choose(shownActive)) setOpen(false);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'Tab') {
      // An option the keys moved to is chosen as focus moves on; one the pointer only passed over is not.
      if (keyed.current && tabChooses) choose(shownActive);
      setOpen(false);
      return;
    } else if (printable) {
      const at = typeAhead(e.key, shownActive);
      if (at >= 0) {
        setActive(at);
        keyed.current = true;
      }
    } else return;
    e.preventDefault();
  };

  // The option the pointer or keys are on, told as it changes (and null as the list closes).
  const pointed = open ? (options[shownActive]?.value ?? null) : null;
  const told = useRef(onActive);
  told.current = onActive;
  useEffect(() => {
    told.current?.(pointed);
  }, [pointed]);
  // The search field's keys: those that move and choose, as on the button; the rest type.
  const fieldKeys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(e)) return;
    // The Enter that opened the list, still held as focus comes here, never chooses: only a fresh press does.
    if (e.repeat && e.key === 'Enter') return ignoreHeldKey.onKeyDown(e);
    const last = options.length - 1;
    if (e.key === 'ArrowDown') setActive(Math.min(last, shownActive + 1));
    else if (e.key === 'ArrowUp') setActive(Math.max(0, shownActive - 1));
    else if (e.key === 'PageDown') setActive(Math.min(last, shownActive + 10));
    else if (e.key === 'PageUp') setActive(Math.max(0, shownActive - 10));
    else if (e.key === 'Enter') {
      if (choose(shownActive)) close();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    } else if (e.key === 'Tab') {
      // Focus goes back to the button before the browser moves it, so Tab and Shift+Tab go on from the select. The key
      // goes no further: a dialog's watch for keys from outside it (the field is portalled out) would take it back in.
      if (keyed.current && tabChooses) choose(shownActive);
      e.stopPropagation();
      close();
      return;
    } else return;
    if (e.key !== 'Enter' && e.key !== 'Escape') {
      keyed.current = true;
      setDriving(true);
    }
    e.preventDefault();
  };

  const groups = [...new Set(options.map((o) => o.group ?? ''))];
  // No option has a mark: the check leads each row instead, in a column every row keeps.
  const checkLeads = all.every((o) => !o.icon);
  const row = (o: OptionSelectOption<T>) => {
    const i = options.indexOf(o);
    const stated = o.status && !o.disabled;
    return (
      <div
        key={o.value}
        id={optionId(i)}
        role="option"
        aria-selected={i === chosen}
        aria-disabled={o.disabled || undefined}
        aria-labelledby={`${optionId(i)}-name`}
        aria-describedby={o.detail || stated ? `${optionId(i)}-about` : undefined}
        className={`option-select-option${i === shownActive ? ' is-active' : ''}${i === shownActive && driving ? ' is-keyed' : ''}${i === chosen ? ' is-chosen' : ''}`}
        // The button keeps focus: a press chooses without the list closing on blur first.
        onMouseDown={(e) => e.preventDefault()}
        onMouseMove={(e) => {
          // Only the pointer moving takes the highlight: not the list opening from the keys, or a row arriving, under a
          // pointer that stayed still (the browser says so with a move that went nowhere).
          if (e.movementX === 0 && e.movementY === 0) return;
          setDriving(false);
          if (i !== active) ((keyed.current = false), setActive(i));
        }}
        onClick={() => {
          if (!choose(i)) return;
          setOpen(false);
          button.current?.focus();
        }}
      >
        {checkLeads ? (
          <span className="option-select-lead" aria-hidden>
            {i === chosen && <Check className="option-select-check" />}
          </span>
        ) : (
          <span className="option-select-mark" aria-hidden>
            {o.icon}
          </span>
        )}
        <span className="option-select-text">
          <span className="option-select-name" id={`${optionId(i)}-name`}>
            {o.label}
          </span>
          {/* What the option is and its state; nothing at all when it has neither, so a name alone sits alone. */}
          {(o.detail || stated || (i === chosen && !checkLeads)) && (
            <span id={`${optionId(i)}-about`} className="option-select-about">
              {o.detail && <span className="option-select-detail">{o.detail}</span>}
              {/* With marks, the chosen check sits in front of the row's state, at the same edge on every row, so the
                  chosen host reads as one mark. An unavailable option's detail is its reason: its state would say it
                  again. */}
              {((i === chosen && !checkLeads) || stated) && (
                <span className="option-select-state">
                  {i === chosen && !checkLeads && <Check className="option-select-check" aria-hidden />}
                  {stated && <span className="option-select-status">{o.status}</span>}
                </span>
              )}
            </span>
          )}
        </span>
      </div>
    );
  };

  // Options in their groups, a group listed only while it has some; options of no group are listed on their own.
  // With a search, the headings stay while it narrows the list to one group.
  const listed =
    groups.length > 1 || (search && new Set(all.map((o) => o.group ?? '')).size > 1)
      ? groups.map((g, gi) =>
          g ? (
            <div key={g} role="group" aria-labelledby={`${id}-g${gi}`} className="option-select-group">
              <span className="option-select-group-name" id={`${id}-g${gi}`}>
                {g}
              </span>
              {options.filter((o) => (o.group ?? '') === g).map(row)}
            </div>
          ) : (
            options.filter((o) => !o.group).map(row)
          )
        )
      : options.map(row);

  return (
    <div
      className={`option-select${open ? ' is-open' : ''}${className ? ` ${className}` : ''}`}
      data-testid={testId}
      // The list is in the body, but its events reach here through the portal: focus moving between the button and the
      // search field keeps it open.
      onBlur={(e) => {
        const to = e.relatedTarget as Node | null;
        if (open && !e.currentTarget.contains(to) && !list.current?.contains(to)) setOpen(false);
      }}
    >
      <button
        ref={button}
        id={buttonId}
        type="button"
        role="combobox"
        className="option-select-button"
        aria-labelledby={`${labelledBy} ${id}-value`}
        aria-describedby={describedBy}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && !search && options.length ? optionId(shownActive) : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={keys}
      >
        {current && (
          <>
            <span className="option-select-mark" aria-hidden>
              {current.icon}
            </span>
            <span className="option-select-name" id={`${id}-value`}>
              {current.label}
            </span>
          </>
        )}
        <ChevronDown className="option-select-chevron" aria-hidden />
      </button>
      {/* Always mounted, so the button always controls a list; shown while open, in the body (above). */}
      {/* Never focused: a press anywhere in it (a group's name, its padding) leaves focus on the button, whose keys work it,
          or with a search, in its field. */}
      {createPortal(
        search ? (
          <div
            ref={list}
            className={`option-select-list has-search${listClassName ? ` ${listClassName}` : ''}`}
            data-testid={testId ? `${testId}-list` : undefined}
            hidden={!open}
            // A press in the list (a group's name, an option) leaves focus in the field; a press in the field places the caret.
            onMouseDown={(e) => e.target !== field.current && e.preventDefault()}
          >
            <div className="option-select-search" ref={head}>
              <Search aria-hidden />
              <input
                ref={field}
                type="search"
                role="combobox"
                className="option-select-field"
                value={query}
                placeholder={search.placeholder}
                aria-label={search.label}
                aria-expanded={open}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={open && options.length ? optionId(shownActive) : undefined}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setActive(0);
                  // The keys are working the list (its highlight shows the ring), though a search typed is no choice
                  // that Tab takes.
                  keyed.current = false;
                  setDriving(true);
                }}
                onKeyDown={fieldKeys}
              />
            </div>
            <div className="option-select-scroll" role="listbox" id={listId} aria-labelledby={labelledBy}>
              {listed}
            </div>
            {!options.length && (
              <p className="option-select-empty" role="status">
                {search.empty}
              </p>
            )}
          </div>
        ) : (
          <div
            ref={list}
            className={`option-select-list${listClassName ? ` ${listClassName}` : ''}`}
            role="listbox"
            id={listId}
            aria-labelledby={labelledBy}
            data-testid={testId ? `${testId}-list` : undefined}
            hidden={!open}
            onMouseDown={(e) => e.preventDefault()}
          >
            {listed}
          </div>
        ),
        document.body
      )}
    </div>
  );
}

/** The list's gap from its button: room for the button's focus ring (2px, 2px out) to show clear of it. */
const GAP = 6;

/** `el` is hidden or wholly scrolled out of a box that clips it (the dialog's body, say), on either axis. */
function outOfSight(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  if (!r.width && !r.height) return true;
  for (let box = el.parentElement; box; box = box.parentElement) {
    const style = getComputedStyle(box);
    if (style.display === 'contents') continue;
    const c = box.getBoundingClientRect();
    if (style.overflowY !== 'visible' && (r.bottom <= c.top || r.top >= c.bottom)) return true;
    if (style.overflowX !== 'visible' && (r.right <= c.left || r.left >= c.right)) return true;
  }
  return false;
}

/** What scrolls in the list: the options under its search field when it has one, or else the whole list. */
function scrolling(list: HTMLElement): HTMLElement {
  return list.querySelector<HTMLElement>(':scope > .option-select-scroll') ?? list;
}

/** Scrolls `list`, and nothing that holds it, so `el` (an option within it, measured from it) shows in full. */
function scrollWithin(list: HTMLElement, el: HTMLElement) {
  const top = el.offsetTop;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (top + el.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = top + el.offsetHeight - list.clientHeight;
}
