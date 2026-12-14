import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Image as ImageIcon, ImageOff } from 'lucide-react';
import type { ProjectState } from '@shared/types';
import { useStore } from '../store';
import { AssetImage } from '../components/AssetImage';
import { Facts, Tabs } from '../components/ui';
import { contentMode } from '../lib/content-mode';
import { openSiteSettings, siteSettingsGroupShown } from '../lib/site-settings';
import type { LinkCard } from '../lib/seo-preview';
import {
  cropWarning,
  faviconWarning,
  fitWithin,
  pictureWarning,
  SHARE_PLATFORMS,
  shareCardLayout,
  type ShareImageBox,
  type SharePlatform
} from '../lib/share-card-layout';
import { missingKey } from './ImagesPicker';

/** Site details, in Site settings, with the cursor on the site's sharing image (the one a page without an image of its own follows) or its public URL. */
export function openSiteSharing(field: 'socialImage' | 'baseUrl') {
  openSiteSettings(field);
}

/** The site-wide setting a way to Site details is for, as said when it can't be taken. */
const SITE_SETTING_NAMES = { socialImage: 'the site’s sharing image', baseUrl: 'the public URL' } as const;

/**
 * The way to the site's sharing image or public URL from a page's, an entry's or the SEO view's own place: a link where
 * Site details is offered now, and otherwise why it is not (Content mode closes Site details, or it is the host's), so
 * nothing offers a destination that would only refuse it. Content mode leaves Site settings open (its Project group
 * stays), so the reason names the group it closes and the way to open it, never Site settings as a whole.
 */
export function SiteSettingLink({
  field,
  label,
  className = 'link-btn'
}: {
  field: 'socialImage' | 'baseUrl';
  label: string;
  className?: string;
}) {
  const offered = useStore((s) => siteSettingsGroupShown('details', s));
  const designLocked = useStore((s) => contentMode(s.snapshot));
  if (offered)
    return (
      <button type="button" className={className} onClick={() => openSiteSharing(field)}>
        {label}
      </button>
    );
  const what = SITE_SETTING_NAMES[field];
  return (
    <span className="site-setting-why">
      {designLocked ? `Unlock design editing to change ${what} in Site details.` : `The host sets ${what}.`}
    </span>
  );
}

/** `cropWarning` of the library picture a Sharing image field shows, its own or the one standing in. */
export function useCropWarning(state: ProjectState | undefined, assetId: string | null | undefined): string | null {
  const snapshot = useStore((s) => s.snapshot);
  const asset = state && assetId && Object.hasOwn(state.assets.assets, assetId) ? state.assets.assets[assetId] : undefined;
  if (asset?.kind !== 'image') return null;
  return cropWarning(asset, !!snapshot?.missingAssets.some((m) => m.assetId === asset.id && m.original));
}

/** `faviconWarning` of the library picture the Favicon field shows. */
export function useFaviconWarning(state: ProjectState | undefined, assetId: string | null | undefined): string | null {
  const asset = state && assetId && Object.hasOwn(state.assets.assets, assetId) ? state.assets.assets[assetId] : undefined;
  const snapshot = useStore((s) => s.snapshot);
  if (asset?.kind !== 'image') return null;
  return faviconWarning(asset, !!snapshot?.missingAssets.some((m) => m.assetId === asset.id && m.original));
}

/** A length of the card at full size, which shrinks with the card where there is less room (see SeoPreview.css). */
const px = (n: number) => `calc(var(--u) * ${n})`;

/** The picture in its slot, cropped or whole as the platform shows it; an icon where it can't be shown (yet). */
function CardPicture({
  picture,
  alt,
  box,
  devUrl
}: {
  picture: LinkCard['image'];
  alt: string;
  box: ShareImageBox;
  devUrl: string | null;
}) {
  const [failed, setFailed] = useState(false);
  // The size of a picture the library hasn't measured, once it loads, so it shrinks with its card like any other.
  const [loadedWidth, setLoadedWidth] = useState<number | null>(null);
  const show = picture && devUrl && !failed;
  // A picture whose own height isn't known takes its own shape, up to the platform's bounds.
  const natural = !!show && box.height === null;
  const style: CSSProperties =
    box.height === null
      ? { width: px(box.width), ...(show ? {} : { aspectRatio: '1.91' }) }
      : { width: px(box.width), aspectRatio: `${box.width} / ${box.height}` };
  return (
    <span className={`share-card-image ${box.at} ${box.fit}${natural ? ' natural' : ''}${picture ? '' : ' empty'}`} style={style}>
      {show ? (
        <AssetImage
          asset={picture}
          devUrl={devUrl}
          cover={!natural}
          alt={alt}
          style={natural ? { maxHeight: px(box.maxHeight), width: loadedWidth === null ? undefined : px(loadedWidth) } : undefined}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (natural && naturalWidth > 0 && naturalHeight > 0)
              setLoadedWidth(fitWithin(naturalWidth, naturalHeight, box.width, box.maxHeight).width);
          }}
          onError={() => setFailed(true)}
        />
      ) : picture ? (
        <ImageOff aria-hidden="true" />
      ) : (
        <ImageIcon aria-hidden="true" />
      )}
    </span>
  );
}

/** Whether a card, as laid out, cuts its title or its description short (the platform's line limit, or X's one line). */
interface CardCut {
  title: boolean;
  description: boolean;
}

/** Text that runs past the lines its box keeps, by more than a hair (a line's height can fall between pixels). */
function overflows(el: HTMLElement | null): boolean {
  if (!el) return false;
  return el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1;
}

function measureCut(root: HTMLElement): CardCut {
  const description = root.querySelector<HTMLElement>('.share-card-desc:not(.none)');
  return { title: overflows(root.querySelector('.share-card-title')), description: overflows(description) };
}

/** What a recipient sees of the text on this platform's card, in a sentence: what it cuts short and what it leaves out. */
function cutSaid(name: string, layout: ReturnType<typeof shareCardLayout>, card: LinkCard, cut: CardCut): string {
  const title = cut.title ? 'cuts the title short' : 'shows the whole title';
  // X's large card says itself that it shows no description (its note); a card that never shows one says it here.
  if (layout.overlay) return `${name} ${title}.`;
  if (layout.descriptionLines === 0)
    return cut.title ? `${name} cuts the title short and leaves out the description.` : `${name} shows the whole title and no description.`;
  if (!card.description) return `${name} ${title}.`;
  if (cut.title === cut.description)
    return cut.title ? `${name} cuts the title and the description short.` : `${name} shows the whole title and description.`;
  return `${name} ${title} but ${cut.description ? 'cuts the description short' : 'shows the whole description'}.`;
}

/** The same, in a word or two under the platform's card in the strip, so five platforms compare at a glance. */
function cutFact(layout: ReturnType<typeof shareCardLayout>, card: LinkCard, cut: CardCut): string {
  if (cut.title && cut.description && card.description && !layout.overlay && layout.descriptionLines > 0) return 'Both cut';
  if (cut.title) return 'Title cut';
  if (layout.overlay || layout.descriptionLines === 0) return 'Title only';
  if (card.description && cut.description) return 'Description cut';
  return 'Nothing cut';
}

/** One platform's card as that platform lays it out: at full size in the stage, or shrunk as one piece in the strip. */
function ShareCard({
  platform,
  card,
  gone,
  thumb = false,
  onCut
}: {
  platform: SharePlatform;
  card: LinkCard;
  gone: boolean;
  /** In the strip: its picture is decoration, said once by the card in the stage. */
  thumb?: boolean;
  /** Told whether the card cuts its title or description short, as laid out, whenever that changes. */
  onCut?: (cut: CardCut) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const said = useRef('');
  const report = useRef(onCut);
  report.current = onCut;
  const measuring = !!onCut;
  useLayoutEffect(() => {
    const root = ref.current;
    if (!root || !measuring) return;
    const measure = () => {
      const cut = measureCut(root);
      const key = `${cut.title}${cut.description}`;
      if (key === said.current) return;
      said.current = key;
      report.current?.(cut);
    };
    measure();
    // A picture that loads, a column that narrows or a font that arrives moves the lines.
    const watch = new ResizeObserver(measure);
    watch.observe(root);
    return () => watch.disconnect();
  }, [measuring, card.title, card.description, card.image, platform]);
  const runtime = useStore((s) => s.runtime);
  const snapshot = useStore((s) => s.snapshot);
  const devUrl = runtime.state === 'ready' ? runtime.url : null;
  const picture = card.image;
  const layout = shareCardLayout(platform, picture ?? null);
  const box = layout.image;
  const image = box && (
    // A repaired or replaced file, or a restarted preview, gets another try.
    <CardPicture
      key={picture ? `${picture.id}\n${picture.file}\n${devUrl}\n${missingKey(snapshot, picture.id)}` : 'none'}
      picture={picture}
      alt={thumb ? '' : card.imageAlt}
      box={box}
      devUrl={gone ? null : devUrl}
    />
  );
  const lang = card.language || undefined;
  const host = <span className="share-card-host">{card.host ?? 'No public URL'}</span>;
  const title = (
    <span className="share-card-title" lang={lang} dir="auto">
      {card.title}
    </span>
  );
  const description = layout.descriptionLines > 0 && (
    <span className={`share-card-desc${card.description ? '' : ' none'}`} lang={card.description ? lang : undefined} dir="auto">
      {card.description || 'No description'}
    </span>
  );
  const style = { '--w': layout.width, '--title-lines': layout.titleLines, '--desc-lines': layout.descriptionLines } as CSSProperties;
  return (
    <div className="share-card-fit" ref={ref}>
      <div className={`share-card share-card-${platform}${layout.overlay ? ' overlay' : ''}`} data-platform={platform} style={style}>
        {layout.overlay ? (
          <>
            <span className="share-card-frame">
              {image}
              {title}
            </span>
            <span className="share-card-from">
              {card.host && 'From'}
              {host}
            </span>
          </>
        ) : (
          <span className={`share-card-frame${box?.at === 'side' ? ' beside' : ''}`}>
            {box?.at !== 'below' && image}
            <span className="share-card-text">
              {layout.host === 'above' && host}
              {title}
              {description}
              {layout.host === 'below' && host}
            </span>
            {box?.at === 'below' && image}
          </span>
        )}
      </div>
    </div>
  );
}

/** Where a narrow SEO view keeps the chosen card's text in sight while the fields under it are worked on (#5951): a
 *  place at the top of the view, that the card in the stage docks its text into once its title has scrolled away above.
 *  One document shows at a time; nothing docks without it (outside the SEO view). */
let dockSlot: HTMLElement | null = null;
const dockWatchers = new Set<() => void>();
function setDockSlot(el: HTMLElement | null) {
  if (el === dockSlot) return;
  dockSlot = el;
  dockWatchers.forEach((tell) => tell());
}
function useDockSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (tell) => (dockWatchers.add(tell), () => dockWatchers.delete(tell)),
    () => dockSlot
  );
}

/** The dock's place, first in a document's column in the SEO view: it takes no room, and shows only while the view is
 *  narrow (the previews under the fields, not beside them). */
export function ShareDockSlot() {
  return <div className="share-dock-slot" ref={setDockSlot} />;
}

/** Whether `el` has scrolled up out of `root`, the view's scroller, in part or whole: it is above, not yet below. */
function useScrolledAway(el: () => Element | null | undefined, active: boolean, shape: string): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const target = el();
    const root = target?.closest<HTMLElement>('.seo-scroll');
    if (!active || !target || !root) return setAway(false);
    const watch = new IntersectionObserver(
      ([e]) => setAway(e.intersectionRatio < 1 && e.boundingClientRect.top < (e.rootBounds?.top ?? 0) + 1),
      { root, threshold: [0, 1] }
    );
    watch.observe(target);
    return () => watch.disconnect();
    // A card that changes shape (a picture chosen or cleared) draws its title anew: the new one is watched.
  }, [active, shape]);
  return away;
}

/** The chosen platform's card at full size (smaller only where the column is), named, with what a recipient sees of its
 *  text said over it (`cut`, measured on its card in the strip, at the platform's own width), and what that platform
 *  does with this picture under it. Its text docks at the top of a narrow view once it scrolls away, so the words being typed
 *  stay in sight in the platform's own lines. */
function PlatformCard({
  platform,
  card,
  gone,
  cut,
  summary,
  onSettings
}: {
  platform: (typeof SHARE_PLATFORMS)[number];
  card: LinkCard;
  gone: boolean;
  cut: CardCut | undefined;
  /** What the five cut short, said under the docked card, where the strip is out of sight. */
  summary: string | null;
  /** The way down to the fields under the previews, beside the card's name while the view is narrow. */
  onSettings?: () => void;
}) {
  const layout = shareCardLayout(platform.id, card.image ?? null);
  const stage = useRef<HTMLDivElement>(null);
  const slot = useDockSlot();
  const shape = `${layout.width} ${layout.overlay} ${layout.image?.at ?? 'none'}`;
  const away = useScrolledAway(() => stage.current?.querySelector('.share-card-title'), !!slot, shape);
  const dock = useRef<HTMLDivElement>(null);
  // While docked, focus moved by the keyboard stops short of the dock rather than under it (scroll-padding).
  useLayoutEffect(() => {
    const root = stage.current?.closest<HTMLElement>('.seo-scroll');
    const box = dock.current;
    if (!root || !box) return;
    const room = () => root.style.setProperty('--seo-dock', `${box.offsetHeight}px`);
    room();
    const watch = new ResizeObserver(room);
    watch.observe(box);
    return () => {
      watch.disconnect();
      root.style.removeProperty('--seo-dock');
    };
  }, [away, slot]);
  const name = (
    <Facts className="share-sample-name">
      <span className="share-sample-platform">{platform.name}</span>
      <span className="share-sample-place">{platform.place}</span>
    </Facts>
  );
  return (
    <div className="share-sample" role="group" aria-label={`${platform.name} link preview`} data-share-sample={platform.id}>
      <div className="share-sample-head">
        {name}
        {onSettings && (
          <button type="button" className="link-btn share-sample-go" onClick={onSettings}>
            Go to the settings
          </button>
        )}
      </div>
      {/* Over the card, so it is in sight with it on a short screen. Said as it changes, since the card changes under a
          field being typed in. */}
      <p className="share-sample-cut" role="status">
        {cut && cutSaid(platform.name, layout, card, cut)}
      </p>
      <div ref={stage}>
        <ShareCard platform={platform.id} card={card} gone={gone} />
      </div>
      {layout.note && <p className="field-hint share-sample-note">{layout.note}</p>}
      {away &&
        slot &&
        createPortal(
          // A copy of the card for the eye: the stage says it all to a screen reader, its status says what changes there,
          // and the strip's summary what changes on the other four. The way back is a button like any other.
          <div className="share-dock" ref={dock} data-share-dock={platform.id}>
            <div className="share-dock-head">
              <span aria-hidden="true">{name}</span>
              <button
                type="button"
                className="link-btn share-dock-back"
                onClick={() => backToPlatform(stage.current?.closest<HTMLElement>('.share-preview'))?.focus({ preventScroll: true })}
              >
                Back to the previews
              </button>
            </div>
            <div aria-hidden="true">
              <ShareCard platform={platform.id} card={card} gone={gone} thumb />
              {summary && <p className="share-dock-sum">{summary}</p>}
            </div>
          </div>,
          slot
        )}
    </div>
  );
}

/** A platform's card in the strip: laid out at the platform's own width, as in the stage, so its lines break where the
 *  stage's do and are measured there, then drawn shrunk as a picture to the tile's width. */
function Miniature({
  platform,
  card,
  gone,
  onCut
}: {
  platform: SharePlatform;
  card: LinkCard;
  gone: boolean;
  onCut: (cut: CardCut) => void;
}) {
  const width = shareCardLayout(platform, card.image ?? null).width;
  const outer = useRef<HTMLSpanElement>(null);
  const inner = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const box = outer.current;
    const drawn = inner.current;
    if (!box || !drawn) return;
    const fit = () => {
      const scale = box.clientWidth / width;
      drawn.style.transform = `scale(${scale})`;
      // The card's hairline stays a hairline once shrunk.
      drawn.style.setProperty('--pick-scale', String(scale));
      box.style.height = `${Math.round(drawn.offsetHeight * scale * 100) / 100}px`;
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(box);
    watch.observe(drawn);
    return () => watch.disconnect();
  }, [width]);
  return (
    <span className="share-pick-card" ref={outer} aria-hidden="true">
      <span className="share-pick-drawn" ref={inner} style={{ width }}>
        <ShareCard platform={platform} card={card} gone={gone} thumb onCut={onCut} />
      </span>
    </span>
  );
}

/** The platform each document's link preview was last showing, for as long as the window is open: coming back to the
 *  tab, from the settings or from another tab, finds the comparison where it was left. */
const shownPlatform = new Map<string, SharePlatform>();

/**
 * A page or a post as a shared link shows it where people share links (a site without a public URL is said once, over
 * the SEO view's previews, with the way to set one): the effective image, title, description and
 * host, whichever of the document and the site each comes from, laid out as each platform lays a card out (see
 * lib/share-card-layout). It reads what the generator writes into the document's `<head>` (see lib/seo-preview
 * `previewDocument`). Every platform shows, each named (the SEO view, #708): all five in a strip at one scale, so their
 * crops and line breaks compare at a glance, and the one chosen there at full size under it, so its words can be read
 * (#5951). The strip is the chosen card's tab list, and the choice is kept per document (`memoryKey`).
 */
export function SharingPreview({
  card,
  cropBeside = false,
  memoryKey,
  onSettings
}: {
  card: LinkCard;
  cropBeside?: boolean;
  memoryKey: string;
  /** The way down to the document's fields, where they sit under the previews (the SEO view). */
  onSettings?: () => void;
}) {
  const snapshot = useStore((s) => s.snapshot);
  const uid = useId();
  const [shown, setShown] = useState<SharePlatform>(() => shownPlatform.get(memoryKey) ?? SHARE_PLATFORMS[0].id);
  // What each card cuts short, measured on its card in the strip at the platform's own width: said under each there,
  // and under the chosen one in the stage, from the one measure.
  const [cuts, setCuts] = useState<Partial<Record<SharePlatform, CardCut>>>({});
  const root = useRef<HTMLDivElement>(null);
  const reveal = useRef(false);
  // Choosing the platform already shown brings its card into view again.
  const [asked, setAsked] = useState(0);
  const choose = (p: SharePlatform) => {
    shownPlatform.set(memoryKey, p);
    reveal.current = true;
    setShown(p);
    setAsked((n) => n + 1);
  };
  // A platform just chosen shows its card, whole, with what it cuts said under it (see `revealCard`). Checked again as
  // the card settles for a moment after (a picture whose height comes with it as it loads).
  useLayoutEffect(() => {
    if (!reveal.current) return;
    reveal.current = false;
    const strip = root.current?.querySelector<HTMLElement>('.share-picks');
    const panel = root.current?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])');
    const scroller = strip && scrollerOf(strip);
    if (!strip || !panel || !scroller) return;
    const show = () => revealCard(strip, panel, scroller);
    show();
    const watch = new ResizeObserver(show);
    watch.observe(panel);
    // Anything the person does next (a wheel, a click or a field focused elsewhere) is theirs: the card stops following.
    const stop = () => {
      window.clearTimeout(done);
      watch.disconnect();
      scroller.removeEventListener('wheel', stop);
      scroller.removeEventListener('pointerdown', stop);
      document.removeEventListener('focusin', away);
    };
    const away = (e: FocusEvent) => {
      if (!root.current?.contains(e.target as Node)) stop();
    };
    const done = window.setTimeout(stop, 1000);
    scroller.addEventListener('wheel', stop, { passive: true });
    scroller.addEventListener('pointerdown', stop);
    document.addEventListener('focusin', away);
    return stop;
  }, [shown, asked]);
  const sum = SHARE_PLATFORMS.reduce((n, p) => n + shareCardLayout(p.id, card.image ?? null).width, 0);
  const summary = cutSummary(cuts, card);
  const gone = !!card.image && !!snapshot?.missingAssets.some((m) => m.assetId === card.image!.id && m.original);
  // A missing picture is said here as well as by its picker, since the cards below can't draw it. How it crops is said
  // once, by the picker, where the picture is chosen (`cropBeside`); a preview with no picker beside it (an archive's,
  // with the site's picture) says it here. The missing public URL is the view's to say, once, over the previews.
  const warning = pictureWarning(card.image, gone) ?? (cropBeside ? null : cropWarning(card.image, gone));
  return (
    <div className="share-preview" ref={root} style={{ '--pick-sum': sum } as CSSProperties}>
      <p className="field-hint share-preview-image">
        {card.imageSaid}
        {warning && ` ${warning}`}
      </p>
      <Tabs<SharePlatform>
        value={shown}
        onChange={choose}
        label="Link previews"
        idBase={`share-${uid.replace(/[^A-Za-z0-9_-]/g, '')}`}
        className="share-picks"
        tabClassName="share-pick"
        panelClassName="share-stage"
        focusablePanels
        options={SHARE_PLATFORMS.map((p) => {
          const layout = shareCardLayout(p.id, card.image ?? null);
          const cut = cuts[p.id];
          return {
            value: p.id,
            // As wide as its card beside the others', so every card in the strip shrinks by the same amount.
            style: { '--w': layout.width } as CSSProperties,
            label: (
              <>
                <span className="share-pick-name">{p.name}</span>
                {/* The card itself, shrunk as one piece: its shape, its crop and how many lines its text takes. */}
                <Miniature platform={p.id} card={card} gone={gone} onCut={(c) => setCuts((was) => ({ ...was, [p.id]: c }))} />
                {cut && (
                  <span className={`share-pick-fact${cut.title ? ' cut' : ''}`}>
                    <span className="sr-only">, </span>
                    {cutFact(layout, card, cut)}
                  </span>
                )}
              </>
            ),
            panel: () => <PlatformCard platform={p} card={card} gone={gone} cut={cut} summary={summary} onSettings={onSettings} />
          };
        })}
      />
      {/* What changes on the platforms not shown, said as it changes: the strip says it to the eye. */}
      <p className="sr-only" role="status">
        {summary}
      </p>
      <p className="field-hint share-preview-note">
        {card.image ? '' : 'Without a picture, most apps show the text alone, and X keeps an empty space for one. '}
        These are estimates: each app changes how it shows links, and they differ between devices.
      </p>
    </div>
  );
}

/** The nearest box around `el` that scrolls up and down: the previews' own column beside the fields, else the view. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at);
    if (overflowY === 'auto' || overflowY === 'scroll') return at;
  }
  return null;
}

/** What the five platforms cut short, in a sentence or two, once all five are measured: the title, then a description
 *  (where the document has one) on the platforms that show one. */
function cutSummary(cuts: Partial<Record<SharePlatform, CardCut>>, card: LinkCard): string | null {
  if (SHARE_PLATFORMS.some((p) => !cuts[p.id])) return null;
  const list = (names: string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
  const titles = SHARE_PLATFORMS.filter((p) => cuts[p.id]!.title).map((p) => p.name);
  const title = !titles.length
    ? 'All five show the whole title.'
    : titles.length === SHARE_PLATFORMS.length
      ? 'All five cut the title short.'
      : `${list(titles)} ${titles.length === 1 ? 'cuts' : 'cut'} the title short.`;
  if (!card.description) return title;
  const descriptions = SHARE_PLATFORMS.filter((p) => {
    const layout = shareCardLayout(p.id, card.image ?? null);
    return !layout.overlay && layout.descriptionLines > 0 && cuts[p.id]!.description;
  }).map((p) => p.name);
  return descriptions.length
    ? `${title} ${list(descriptions)} ${descriptions.length === 1 ? 'cuts' : 'cut'} the description short.`
    : title;
}

/**
 * Bring the strip and the chosen card into the scroller's view: left where they are when both are in sight, else the
 * strip at the top with the card under it, and where the card is too tall for the room under the strip, its title in
 * sight first. The chosen card is its stage group: the card, and the sentence and note under it.
 */
function revealCard(strip: HTMLElement, panel: HTMLElement, scroller: HTMLElement) {
  const sample = panel.querySelector('.share-sample');
  const title = panel.querySelector('.share-card-title');
  if (!sample || !title) return;
  const view = scroller.getBoundingClientRect();
  const top = strip.getBoundingClientRect().top;
  if (top >= view.top && sample.getBoundingClientRect().bottom <= view.bottom) return;
  let by = top - view.top - 8;
  const titleEnd = title.getBoundingClientRect().bottom - by;
  if (titleEnd > view.bottom - 8) by += titleEnd - (view.bottom - 8);
  scroller.scrollTop += by;
}

/**
 * The way back up from a narrow view's settings to the link preview it was on (#5951): the strip at the top of the view
 * and the chosen card under it, with no room kept for the dock that goes as it does. Returns the chosen platform's tab
 * for the caller to focus, or null where no link preview shows in `root`.
 */
export function backToPlatform(root: HTMLElement | null | undefined): HTMLElement | null {
  const preview = root?.matches('.share-preview')
    ? root
    : root?.querySelector<HTMLElement>('[role="tabpanel"]:not([hidden]) .share-preview');
  const strip = preview?.querySelector<HTMLElement>('.share-picks');
  const panel = preview?.querySelector<HTMLElement>('.share-stage:not([hidden])');
  const scroller = strip?.closest<HTMLElement>('.seo-scroll');
  if (!strip || !panel || !scroller) return null;
  scroller.style.removeProperty('--seo-dock');
  revealCard(strip, panel, scroller);
  return strip.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
}
