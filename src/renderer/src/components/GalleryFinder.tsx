/**
 * The design gallery's finder (#5145): the search, which suggests the catalogue's tags as it is typed in, and the
 * facets that narrow the designs (the kind of site, the theme, the order), each a select that says how many designs each
 * of its choices leaves. The catalogue grows to dozens of themes and hundreds of tags, so nothing here grows with it:
 * the tags are found by typing, and the themes by a list with a search of its own.
 *
 * The search is an editable combobox (WAI-ARIA APG): focus stays in the field, the highlighted suggestion is its
 * `aria-activedescendant`, Down and Up move through them, Enter takes the highlighted one into the search, and Escape
 * closes them before it clears the search. A suggestion only finishes the words: whatever is typed searches as it is.
 */
import { useId, useState, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { Search, X } from 'lucide-react';
import { OptionSelect, type OptionSelectOption, type OptionSelectSearch } from './OptionSelect';

export function GallerySearch({
  query,
  onQuery,
  suggestions,
  placeholder,
  controls,
  searchRef
}: {
  query: string;
  onQuery: (query: string) => void;
  /** Tags that finish what is typed. */
  suggestions: ReadonlyArray<{ tag: string }>;
  placeholder: string;
  /** The ID of the designs the search narrows. */
  controls: string;
  searchRef: RefObject<HTMLInputElement | null>;
}) {
  const id = useId();
  const listId = `${id}-tags`;
  // Shown while the field has focus and the words were typed there, until Escape or a choice puts them away.
  const [shown, setShown] = useState(false);
  const [active, setActive] = useState(-1);
  const open = shown && suggestions.length > 0;
  const at = open && active < suggestions.length ? active : -1;
  const take = (tag: string) => {
    onQuery(tag);
    setShown(false);
    setActive(-1);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing) return;
    if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && suggestions.length) {
      e.preventDefault();
      if (!open) {
        setShown(true);
        setActive(e.key === 'ArrowDown' ? 0 : suggestions.length - 1);
        return;
      }
      // Past either end the highlight goes back to the words as typed (-1), then round again.
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((i) => {
        const next = i + step;
        return next >= suggestions.length ? -1 : next < -1 ? suggestions.length - 1 : next;
      });
      return;
    }
    if (e.key === 'Enter' && at >= 0) {
      e.preventDefault();
      take(suggestions[at].tag);
      return;
    }
    if (e.key === 'Escape') {
      // The suggestions go first, then the words, before Escape reaches the view around the gallery.
      if (open) {
        e.preventDefault();
        e.stopPropagation();
        setShown(false);
        setActive(-1);
      } else if (query) {
        e.preventDefault();
        e.stopPropagation();
        onQuery('');
      }
    }
  };
  return (
    <div className="search np-search" data-open={open || undefined}>
      <Search aria-hidden="true" />
      <input
        ref={searchRef}
        type="search"
        role="combobox"
        className="input"
        placeholder={placeholder}
        aria-label="Search theme designs"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={`${listId} ${controls}`}
        aria-activedescendant={at >= 0 ? `${listId}-${at}` : undefined}
        autoComplete="off"
        value={query}
        spellCheck={false}
        onChange={(e) => {
          onQuery(e.target.value);
          setShown(true);
          setActive(-1);
        }}
        // A press in the field brings back the suggestions for the words already in it.
        onClick={() => query.trim() && setShown(true)}
        onBlur={() => {
          setShown(false);
          setActive(-1);
        }}
        onKeyDown={onKeyDown}
      />
      {query && (
        <button
          type="button"
          className="icon-btn sm search-clear"
          aria-label="Clear search"
          onClick={() => {
            // The button goes with the words: focus stays in the search, to type again.
            onQuery('');
            searchRef.current?.focus();
          }}
        >
          <X />
        </button>
      )}
      {/* Always in the page, so the field always names a list; drawn while open. */}
      <div className="np-search-tags" role="listbox" id={listId} aria-label="Suggested searches" hidden={!open}>
        {suggestions.map((s, i) => (
          <div
            key={s.tag}
            id={`${listId}-${i}`}
            role="option"
            aria-selected={i === at}
            className={`np-search-tag${i === at ? ' is-active' : ''}`}
            // The field keeps focus: a press takes the tag without the list closing on blur first.
            onMouseDown={(e) => e.preventDefault()}
            onMouseMove={() => i !== active && setActive(i)}
            onClick={() => take(s.tag)}
          >
            <Search aria-hidden="true" />
            <span className="np-search-tag-name">{s.tag}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * One way to narrow or order the designs, as a select of its choices: its name heard with the choice made, and drawn as
 * a filter that is on while it narrows them (`active`).
 */
export function GalleryFacet<T extends string>({
  label,
  value,
  options,
  onChange,
  active,
  search,
  shownLabel,
  counted,
  steady,
  align,
  className
}: {
  label: string;
  value: T;
  options: Array<OptionSelectOption<T>>;
  onChange: (value: T) => void;
  active?: boolean;
  search?: OptionSelectSearch;
  /** A label to show beside it (Sort): otherwise its name is heard, its choice saying what it is. */
  shownLabel?: boolean;
  /** Its options each end with how many designs they leave, on the name's line. */
  counted?: boolean;
  /** As wide as its widest name, and any other name it can come to show (`steady` as a list: Sort's Best match while
   *  searching), so neither a change of choice nor a search ever moves what is beside it. */
  steady?: boolean | readonly string[];
  /** The edge of the select its list lines up with (OptionSelect `align`): the end for one at the end of its line. */
  align?: 'start' | 'end';
  className?: string;
}): ReactNode {
  const id = useId();
  const select = (
    <OptionSelect
      value={value}
      options={options}
      onChange={onChange}
      labelledBy={`${id}-label`}
      search={search}
      align={align}
      listClassName={counted ? 'np-facet-list np-facet-counts' : 'np-facet-list'}
    />
  );
  return (
    <div className={`np-facet${className ? ` ${className}` : ''}`} data-active={active || undefined}>
      <span id={`${id}-label`} className={shownLabel ? 'field-label' : 'sr-only'}>
        {label}
      </span>
      {steady ? (
        // Every name, laid out unseen in the same cell as the select: the widest, as drawn, holds the select at its width.
        <span className="np-facet-steady">
          {[...new Set([...options.map((o) => o.label), ...(Array.isArray(steady) ? steady : [])])].map((name) => (
            <span key={name} className="np-facet-sizer" aria-hidden="true">
              {name}
            </span>
          ))}
          {select}
        </span>
      ) : (
        select
      )}
    </div>
  );
}
