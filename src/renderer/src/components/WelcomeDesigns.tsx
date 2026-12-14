/**
 * Welcome's showcase of designs (#5151): the first designs of the order chosen (the Themes view's, Hot until another is
 * chosen), each by its real cover, its name and the kind of site it is for, opening its preview in the Themes view.
 * Over the designs, the Sort they are in and the way to all of them (WelcomeDesignsTools): beside a first run's heading,
 * and beside the designs' own heading under a returning person's projects, so starting another site from a design is
 * always in the same place. A first run's designs end with the way to the rest, counted (moreLabel).
 *
 * It fills in as the catalogue is read, holding nothing of Welcome up (useWelcomeDesigns): while designs may still come
 * (the first check of a fresh install under way), their places are kept so nothing moves when they arrive.
 */
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type CSSProperties,
  type MouseEvent,
  type RefObject
} from 'react';
import { ArrowRight } from 'lucide-react';
import { setState } from '../store';
import { useI18n, type NamespaceText } from '../lib/i18n';
import type { Design } from '../lib/design-gallery';
import type { ChosenDesign } from '../lib/design-gallery-state';
import { leadCover } from '@catalogue/kit-covers';
import type { DesignSort } from '../lib/design-order';
import { setDesignSort } from '../lib/design-gallery-sort';
import { CoverNew, DesignCard, designMarks, DesignName, DesignSortFacet, galleryCovers } from './DesignGallery';
import { CAPTION_DEFAULTS, captionHeight, chooseFirstRunLayout, type CaptionMetrics, type FirstRunLayout } from './first-run-layout';
import { leadPages, welcomePicks } from './welcome-picks';

/**
 * The design a card opens on in the Themes view: opened there as its gallery would open it, on the page its picture
 * shows (`page`, leadPages) when that isn't Home, so the preview carries on from the card rather than undoing it.
 */
export const welcomeDesignChoice = (d: Design, page?: string): ChosenDesign => ({
  themeId: d.theme.id,
  starter: d.kit.id,
  ...(page ? { page } : {})
});

/**
 * What the way to every design says: how many there are once Welcome can't show them all, so a short row is never
 * taken for the whole catalogue; plainly Browse designs while it can (the Themes view adds each one's styles and pages).
 */
export function browseLabel(t: NamespaceText<'welcome'>['t'], total: number, shown: number): string {
  return total > shown ? t('designs.browseAll', { count: total }) : t('designs.browse');
}

/**
 * What the way to the rest of the designs says at the foot of a first run's: how many more there are once the catalogue
 * has been read (null before then, `total`), so a short grid never reads as the whole catalogue; every design while the
 * count is still to come; nothing once all of them are in sight.
 */
export function moreLabel(t: NamespaceText<'welcome'>['t'], total: number | null, shown: number): string | null {
  if (total === null) return t('designs.viewAll');
  return total > shown ? t('designs.viewMore', { count: total - shown }) : null;
}

/**
 * How many designs the catalogue has, for Welcome to keep places for and to count in Browse while it is read: the
 * answer once there is one, before it the last answer seen (kept for the next launch), so a launch after the first
 * keeps exactly the places its designs will take and says the count from the start. Null before any answer at all.
 */
function useKnownCount(key: string, count: number, pending: boolean): number | null {
  useEffect(() => {
    if (pending || count === 0) return;
    try {
      localStorage.setItem(key, String(count));
    } catch {
      // Storage refused: the next launch keeps every place, as a first one does.
    }
  }, [key, count, pending]);
  if (!pending) return count;
  let known = 0;
  try {
    known = Number(localStorage.getItem(key)) || 0;
  } catch {
    known = 0;
  }
  return known > 0 ? Math.max(known, count) : null;
}
export function useKnownDesigns(count: number, pending: boolean): number | null {
  return useKnownCount('siteorigin.welcome.designs', count, pending);
}
/** How many themes the catalogue's designs come from, kept as the count of designs is, so the pitch says it from the start. */
export function useKnownThemes(designs: readonly Design[], pending: boolean): number | null {
  return useKnownCount('siteorigin.welcome.themes', new Set(designs.map((d) => d.theme.id)).size, pending);
}

function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (changed) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', changed);
      return () => mq.removeEventListener('change', changed);
    },
    () => window.matchMedia(query).matches
  );
}
/** A large monitor's window, where Welcome's designs run four a row (Welcome.css, the same query), three elsewhere. */
export function useWideWelcome(): boolean {
  return useMedia('(min-width: 1800px) and (min-height: 1000px)');
}
/** A window tall enough for a returning page's short list and two rows of designs under it, the way to a blank site
 * included, without scrolling (a laptop's full screen); a shorter one shows one row, whole. */
export function useTallWelcome(): boolean {
  return useMedia('(min-height: 860px)');
}

/** The metrics of the cards on screen, the widest words only ever growing, so a grid that shows fewer never undoes one. */
function measureCaptions(grid: HTMLElement, seen: CaptionMetrics): CaptionMetrics {
  const cards = [...grid.querySelectorAll<HTMLElement>('.welcome-design')];
  if (!cards.length) return seen;
  const copy = cards[0].querySelector<HTMLElement>('.design-copy');
  const nameEl = cards[0].querySelector<HTMLElement>('.design-name > strong');
  const kindEl = cards[0].querySelector<HTMLElement>('.welcome-design-kind');
  const go = cards[0].querySelector<HTMLElement>('.welcome-design-go');
  if (!copy || !nameEl) return seen;
  const ctx = document.createElement('canvas').getContext('2d');
  const width = (el: Element | null, font: string) => {
    if (!ctx || !el?.textContent) return 0;
    ctx.font = font;
    return ctx.measureText(el.textContent.trim()).width;
  };
  const c = getComputedStyle(copy);
  const n = getComputedStyle(nameEl);
  const k = kindEl ? getComputedStyle(kindEl) : null;
  return {
    padBlock: parseFloat(c.paddingTop) + parseFloat(c.paddingBottom),
    padInline: parseFloat(c.paddingLeft) + parseFloat(c.paddingRight),
    rowGap: parseFloat(c.rowGap) || 0,
    colGap: parseFloat(c.columnGap) || 0,
    nameLine: parseFloat(n.lineHeight) || seen.nameLine,
    kindLine: (k && parseFloat(k.lineHeight)) || seen.kindLine,
    go: Math.max(seen.go, go?.offsetWidth ?? 0),
    name: Math.max(seen.name, ...cards.map((card) => width(card.querySelector('.design-name > strong'), n.font))),
    kind: Math.max(seen.kind, ...(k ? cards.map((card) => width(card.querySelector('.welcome-design-kind'), k.font)) : [0]))
  };
}

/**
 * A first run's grid, measured from the pane's room. `count`: how many designs the catalogue has, once known, so a
 * catalogue that fits one row is set as one row of all of them (chooseFirstRunLayout).
 */
export function useFirstRunLayout(active: boolean, count: number | null = null): FirstRunLayout {
  const [layout, setLayout] = useState<FirstRunLayout>(() => ({ cols: 3, rows: window.innerHeight < 760 ? 1 : 2 }));
  const metrics = useRef<CaptionMetrics>(CAPTION_DEFAULTS);
  useLayoutEffect(() => {
    if (!active) return;
    const main = document.querySelector<HTMLElement>('.welcome-main');
    const hero = main?.querySelector<HTMLElement>('.welcome-hero');
    if (!main || !hero) return;
    const measure = () => {
      const grid = hero.querySelector<HTMLElement>('.hero-designs .welcome-design-grid');
      if (!grid?.firstElementChild) return;
      const m = (metrics.current = measureCaptions(grid, metrics.current));
      const gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
      // The foot of the designs, or its room while the catalogue is read (one 36px button, the hero's gap above it).
      const foot = hero.querySelector<HTMLElement>('.hero-designs-foot');
      const below =
        (parseFloat(getComputedStyle(hero).rowGap) || 0) +
        (foot ? foot.offsetHeight + (parseFloat(getComputedStyle(foot).marginTop) || 0) : 36);
      const top = grid.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
      const room = main.clientHeight - (parseFloat(getComputedStyle(main).paddingBottom) || 0) - top - below;
      const next = chooseFirstRunLayout(grid.clientWidth, room, (card) => captionHeight(m, card), gap, count ?? undefined);
      setLayout((was) => (was.cols === next.cols && was.rows === next.rows ? was : next));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(hero);
    measure();
    return () => observer.disconnect();
  }, [active, count]);
  return layout;
}

/**
 * Opens the Themes view from `e`'s button: on `design`'s preview, or on the gallery; `after`, the designs Home showed,
 * for a gallery that carries on from them, the first design after them in sight and focused.
 */
export function browseDesigns(e: MouseEvent<HTMLButtonElement>, design?: ChosenDesign | null, after?: readonly string[]) {
  setState({ themesOpen: true, themesOpener: e.currentTarget, themesDesign: design ?? null, themesAfter: after ?? null });
}

/**
 * Welcome's Sort, which marks `handOff` if it goes while it has focus (a catalogue that answers with one order only
 * takes it away), for the way to all the designs to take focus instead. Its cleanup runs before it leaves the page.
 */
function WelcomeSort({ handOff, ...facet }: { handOff: RefObject<boolean> } & ComponentProps<typeof DesignSortFacet>) {
  const box = useRef<HTMLSpanElement>(null);
  useLayoutEffect(
    () => () => {
      if (box.current?.contains(document.activeElement)) handOff.current = true;
    },
    [handOff]
  );
  return (
    <span ref={box} className="welcome-designs-sort">
      <DesignSortFacet {...facet} />
    </span>
  );
}

/**
 * Over Welcome's designs, at their end: the order they are in, the Themes view's Sort (which of the whole catalogue's
 * designs Home shows, and the order the Themes view opens in), and the way to all of them, counted once Home can't show
 * them all. Shown while the catalogue is read too, so nothing moves when it answers.
 */
export function WelcomeDesignsTools({
  sort,
  sorts,
  total,
  shown,
  pending = false,
  disabled = false
}: {
  sort: DesignSort;
  sorts: readonly DesignSort[];
  /** The catalogue is still to answer: the Sort keeps its place, so nothing moves when its orders come. */
  pending?: boolean;
  /** How many designs there are, once known (useKnownDesigns), and how many Home shows. */
  total: number | null;
  shown: number;
  disabled?: boolean;
}) {
  const { t } = useI18n('welcome');
  const showSort = sorts.length > 1 || pending;
  // The Sort gone with focus on it: the way to all the designs beside it takes focus, never the page.
  const browse = useRef<HTMLButtonElement>(null);
  const handOff = useRef(false);
  useLayoutEffect(() => {
    const handing = handOff.current;
    handOff.current = false;
    if (!showSort && handing) browse.current?.focus();
  }, [showSort]);
  return (
    <div className="welcome-designs-tools">
      {showSort && <WelcomeSort handOff={handOff} value={sort} options={sorts} onChange={setDesignSort} />}
      {/* The whole catalogue from its start, in the order chosen: the way on from the designs at the foot carries on
          after the ones shown instead. */}
      <button
        ref={browse}
        type="button"
        className="btn welcome-browse"
        disabled={disabled}
        onClick={(e) => {
          // The gallery opens in the order Home shows, which is Hot where Home doesn't offer the one chosen there (Name).
          setDesignSort(sort);
          browseDesigns(e);
        }}
      >
        {browseLabel(t, total ?? shown, shown)}
        <ArrowRight aria-hidden="true" />
      </button>
    </div>
  );
}

export function WelcomeDesigns({
  designs,
  ordered,
  sort,
  featured,
  fresh,
  pending,
  max,
  title,
  marks: marked = true,
  disabled = false,
  cols,
  reserve = false,
  className = ''
}: {
  designs: readonly Design[];
  /** Every design in the order chosen, where it is another than Hot: the first of them are shown (welcomePicks). */
  ordered?: readonly Design[];
  /**
   * The order the designs are in and the orders offered, with the designs' own heading (`title`): the Sort beside it.
   * A first run's is beside Welcome's own heading.
   */
  sort?: { value: DesignSort; options: readonly DesignSort[] };
  /** The designs the catalogue features, by key: shown first, in its order (acrossThemes). */
  featured?: ReadonlySet<string>;
  fresh: ReadonlySet<string>;
  /** Designs may still come: their places are kept. */
  pending: boolean;
  /** How many designs to show at most. */
  max: number;
  /**
   * The section's heading, with Browse designs beside it. Without one the section is the designs alone, named by
   * `label`: a first run's heading and its Browse designs are Welcome's own.
   */
  title?: string;
  /** New on the designs new since the Themes view was last looked at: none on a first run, where all are new to the person. */
  marks?: boolean;
  disabled?: boolean;
  /** Designs a row, where the caller has measured them (a first run, useFirstRunLayout). */
  cols?: number;
  /** On the very first launch, keep every place until the catalogue answers: a first run's grid has its foot under it. */
  reserve?: boolean;
  className?: string;
}) {
  const uid = useId();
  // A card that leaves (the window narrowing its grid, useFirstRunLayout, or the catalogue's answer replacing it) takes the
  // focus with it: the last card still there takes it, never the page.
  const grid = useRef<HTMLUListElement>(null);
  const focusedIn = useRef(false);
  const { t } = useI18n('welcome');
  const picked = welcomePicks(designs, max, featured, ordered);
  // The page each card pictures where its Home would read as another design's (Studio's Work beside Business), worked
  // out over the Hot order whatever the order chosen, so a design keeps its picture as the order changes.
  const leads = useMemo(() => leadPages(designs), [designs]);
  const shown = picked.map((p) => p.design);
  const shownKeys = shown.map((d) => d.key).join('\n');
  useEffect(() => {
    if (!focusedIn.current || (document.activeElement && document.activeElement !== document.body)) return;
    const cards = grid.current?.querySelectorAll<HTMLElement>('.welcome-design');
    cards?.[cards.length - 1]?.focus();
  }, [max, shownKeys]);
  // New only where it tells the designs in sight apart, as in the Themes view. Installed is never said here: it is no
  // reason to choose a design, and what a download involves is said in the preview.
  const markNew = marked && designMarks(shown, fresh).fresh;
  // While designs may still come, their places are kept, so nothing moves under someone reading or aiming at it: once
  // the catalogue has been read before, exactly the places its designs will take; on the very first launch, every place
  // a first run's grid has (`reserve`), so the way to the rest under it never moves, else one row's, so a short catalogue
  // lands with nothing taken away and a long one only adds a row below.
  const known = useKnownDesigns(designs.length, pending);
  const places = pending ? Math.max(0, Math.min(max, known ?? (reserve ? max : Math.min(max, 3))) - shown.length) : 0;
  const count = shown.length + places;
  return (
    <section
      className={`welcome-designs ${className}`.trim()}
      aria-labelledby={title ? `${uid}-title` : undefined}
      aria-label={title ? undefined : t('designs.label')}
      aria-busy={places > 0 || undefined}
    >
      {title && (
        <header className="welcome-designs-head">
          <h2 id={`${uid}-title`}>{title}</h2>
          <WelcomeDesignsTools
            sort={sort?.value ?? 'hot'}
            sorts={sort?.options ?? ['hot']}
            total={known}
            shown={shown.length}
            pending={pending}
            disabled={disabled}
          />
        </header>
      )}
      <ul
        ref={grid}
        className="welcome-design-grid"
        onFocus={() => (focusedIn.current = true)}
        onBlur={(e) => (focusedIn.current = e.currentTarget.contains(e.relatedTarget as Node | null))}
        aria-label={title ? t('designs.label') : undefined}
        style={
          {
            '--designs': count,
            '--designs-3': Math.min(count, 3),
            '--designs-4': Math.min(count, 4),
            // Never more columns than cards (a catalogue of three keeps a row of three), and never fewer than three.
            ...(cols ? { '--cols': Math.min(cols, Math.max(3, count)) } : {})
          } as CSSProperties
        }
      >
        {picked.map(({ design: d, kind }, i) => {
          const isNew = markNew && fresh.has(d.key);
          const lead = leads.get(d.key);
          return (
            <li key={d.key}>
              <DesignCard
                theme={d.theme}
                starter={d.kit.id}
                variation={d.kit.variation}
                lead={lead}
                className="design-card welcome-design"
                data-design={d.key}
                disabled={disabled}
                aria-labelledby={`${uid}-${i}-name`}
                aria-describedby={[isNew && `${uid}-${i}-new`, kind && `${uid}-${i}-kind`, `${uid}-preview`].filter(Boolean).join(' ')}
                // Its preview opens on the page its card pictures: the one picked, or whichever its release drew instead.
                onClick={(e) =>
                  browseDesigns(e, welcomeDesignChoice(d, leadCover(galleryCovers(d.theme, d.kit, d.kit.variation).covers, lead)?.page.key))
                }
              >
                {isNew && <CoverNew id={`${uid}-${i}-new`} />}
                <span className="design-copy">
                  {/* The gallery's own name, then the kind of site the design is for: what a newcomer chooses by, and all
                      the card says. Its theme and its pages are the Themes view's and the preview's to say, so the
                      picture keeps the card. */}
                  <DesignName name={d.kit.name} id={`${uid}-${i}-name`} newId={`${uid}-${i}-new`} />
                  {kind && (
                    <span className="welcome-design-kind" id={`${uid}-${i}-kind`}>
                      {t(`siteType.${kind}`)}
                      <span className="sr-only">.</span>
                    </span>
                  )}
                  {/* Said where the choice is made, not only in the pitch: a card opens a preview, it makes nothing. */}
                  <span className="welcome-design-go" aria-hidden="true">
                    <span className="welcome-design-go-label">{t('designs.preview')}</span>
                    <ArrowRight />
                  </span>
                </span>
              </DesignCard>
            </li>
          );
        })}
        {Array.from({ length: places }, (_, i) => (
          <li key={`place-${i}`} className="welcome-design-place" aria-hidden="true">
            <span className="starter-art" />
            <span className="design-copy">
              <span className="welcome-design-line" />
              <span className="welcome-design-line short" />
            </span>
          </li>
        ))}
      </ul>
      <span className="sr-only" id={`${uid}-preview`}>
        {t('designs.opensPreview')}
      </span>
    </section>
  );
}
