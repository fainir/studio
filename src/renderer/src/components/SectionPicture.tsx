import type { CSSProperties, ReactNode } from 'react';
import { usePackPictures, type Box, type Hole, type PackPicture, type PictureRef, type RGB } from './PackPreview';
import './SectionPicture.css';

/**
 * A theme section as the Insert gallery pictures it: always the website itself, on the section's own paper in its own
 * type, whatever the editor's appearance, so every tile belongs to one collection and the difference between two tiles
 * is the difference between two sections.
 *
 * The pictures are the theme's thumbnails (the top of each section at desktop width, 16:10), which this repository
 * cannot change, so the gallery art-directs them:
 * - a section shorter than its frame is framed on its content, larger, rather than left at the top of a blank page;
 * - a section inserted without its media (Gallery, Carousel, Video) keeps its real heading and gets its pictures drawn
 *   below it, in its own colours, laid out as the section lays them out, since its thumbnail is a heading over nothing;
 * - a section whose picture is still to be added (a hero, Content with image) gets one drawn into the empty frame the
 *   thumbnail shows;
 * - a pattern (several sections inserted together) is the stack of its sections, each on its own paper;
 * - two sections that look alike at tile size get a small mark of what tells them apart (Pricing's billing switch).
 * Pictures still to be added are drawn as quiet plates with a landscape mark: never photographs, which the section
 * would not bring with it.
 */

/** How a section that comes in without its media lays its pictures out. */
type Media = 'grid' | 'strip' | 'video' | 'map' | 'embed' | 'list' | 'audio' | 'slot' | 'slots';
const MEDIA: Record<string, Media> = {
  'media.gallery': 'grid',
  'media.carousel': 'strip',
  'media.video': 'video',
  'block.video': 'video',
  'media.map': 'map',
  'block.map': 'map',
  'media.embed': 'embed',
  'block.embed': 'embed',
  'media.audio': 'audio',
  'block.audio': 'audio',
  // A list of the site's pages, which a new site has none of yet.
  'content.pages': 'list',
  // Empty containers: the room they make for what goes in them.
  'layout.section': 'slot',
  'layout.split': 'slots'
};
/** Media drawn with no heading of their own, whatever the thumbnail shows: compact blocks sit inside other sections. */
const BARE = (componentId: string) => componentId.startsWith('block.') || componentId.startsWith('layout.');
/** Sections inserted with an empty picture beside, under or among their copy, which the thumbnail shows as a blank box. */
const FILLS_HOLE = new Set([
  'hero.split',
  'hero.screenshot',
  'content.media',
  'content.steps-media',
  'features.alternating',
  'features.bento'
]);
/** Sections that look like a neighbour at tile size, and the mark that tells them apart. */
const CUES: Record<string, 'switch'> = { 'pricing.toggle': 'switch' };

export type PictureSize = 'tile' | 'thumb' | 'peek';
/** One section of a picture: its thumbnail, the component it shows, and the options it is inserted with. */
export interface SectionPart {
  ref: PictureRef;
  componentId: string;
  options?: Record<string, string>;
}

const rgb = (c: RGB) => `rgb(${c[0]} ${c[1]} ${c[2]})`;
const mix = (paper: RGB, ink: RGB, share: number): RGB => [0, 1, 2].map((i) => Math.round(paper[i] + (ink[i] - paper[i]) * share)) as RGB;
const luminance = (c: RGB) => {
  const ch = c.map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
};
const contrast = (a: RGB, b: RGB) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** The least share of the way from the paper to the ink that stands `ratio` apart from `against`. */
const reach = (paper: RGB, ink: RGB, against: RGB, ratio: number, from: number) => {
  for (let share = from; share < 1; share += 0.02) if (contrast(mix(paper, ink, share), against) >= ratio) return share;
  return 1;
};

/**
 * The theme's colours a drawn picture takes, from a thumbnail's own paper and ink. The plates stay quiet; the marks
 * that say what they are (the landscape, the dots, the play disc) stand 3:1 from the plate they sit on (WCAG 1.4.11).
 */
function tones(p: PackPicture, plate?: RGB): CSSProperties {
  const { paper, ink } = p.frame;
  const base = plate ?? mix(paper, ink, 0.055);
  const alt = mix(paper, ink, 0.09);
  // Against the darker of the plates the mark sits on.
  const mark = Math.max(reach(paper, ink, alt, 3, 0.4), reach(paper, ink, base, 3, 0.4));
  // A plate's outer edge stands 3:1 from the paper around it, so its shape (a grid of six, a row of slides) reads too.
  const edge = reach(paper, ink, paper, 3, 0.3);
  return {
    '--sp-paper': rgb(paper),
    '--sp-plate': rgb(base),
    '--sp-plate-2': rgb(alt),
    '--sp-edge': rgb(mix(paper, ink, edge)),
    '--sp-mark': rgb(mix(paper, ink, mark)),
    '--sp-ink': rgb(mix(paper, ink, 0.88)),
    '--sp-text': rgb(mix(paper, ink, mark))
  } as CSSProperties;
}

/** A picture still to be added, with its landscape mark. */
function Plate({ style, className = '', children }: { style?: CSSProperties; className?: string; children?: ReactNode }) {
  return (
    <i className={`sp-plate ${className}`} style={style}>
      {children ?? (
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="16.5" cy="7.5" r="2.4" />
          <path d="M2 20 L9 11 L13 16 L16 13 L22 20 Z" />
        </svg>
      )}
    </i>
  );
}

/** A play button: a disc in the theme's ink with a triangle in its paper. */
const Play = () => (
  <svg className="sp-play" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="12" />
    <path d="M9.6 7.2 L17.2 12 L9.6 16.8 Z" />
  </svg>
);

/** How many slides or columns an option shows: Carousel's one, two or three slides, Page list's columns. */
const across = (media: Media, options: Record<string, string> | undefined) => {
  const layout = options?.layout;
  if (media === 'strip') return layout === 'one-column' ? 1 : layout === 'two-columns' ? 2 : 3;
  if (media === 'list') return layout === 'two-columns' ? 2 : 1;
  return 1;
};

/** A section's pictures, laid out as it lays them out. */
/** The columns of a split layout's ratio option, start to end. */
const RATIOS: Record<string, [number, number]> = {
  'wide-left': [7, 5],
  'wide-right': [5, 7],
  'wider-left': [8, 4],
  'wider-right': [4, 8]
};

function MediaDrawing({ media, options, rows = 2 }: { media: Media; options?: Record<string, string>; rows?: 1 | 2 }) {
  const n = across(media, options);
  switch (media) {
    case 'grid':
      return (
        <span className="sp-media sp-grid" data-rows={rows}>
          {Array.from({ length: rows * 3 }, (_, i) => (
            <Plate key={i} className={i % 3 === 1 ? 'alt' : ''} />
          ))}
        </span>
      );
    case 'strip':
      // The slides it shows at once, and the next one running off the edge: there are more.
      return (
        <span className="sp-media sp-strip" data-across={n}>
          <span className="sp-slides">
            {Array.from({ length: n + 1 }, (_, i) => (
              <Plate key={i} className={i % 2 ? 'alt' : ''} />
            ))}
          </span>
          <span className="sp-dots">
            <i className="on" />
            <i />
            <i />
            <i />
          </span>
        </span>
      );
    case 'video':
      return (
        <span className="sp-media sp-single">
          <Plate className="wide">
            <Play />
          </Plate>
        </span>
      );
    case 'map':
      return (
        <span className="sp-media sp-single">
          <Plate className="wide map">
            <svg viewBox="0 0 160 90" preserveAspectRatio="none" aria-hidden="true">
              <path d="M-5 62 C40 48 70 70 165 40" />
              <path d="M58 -5 C66 30 52 60 72 95" />
              <path d="M110 -5 L122 95" />
            </svg>
            <span className="sp-pin" />
          </Plate>
        </span>
      );
    case 'embed':
      return (
        <span className="sp-media sp-single">
          <Plate className="wide embed">
            <span className="sp-bar">
              <i />
              <i />
              <i />
            </span>
            <span className="sp-page">
              <i />
              <i />
              <i />
            </span>
          </Plate>
        </span>
      );
    case 'audio':
      // A player: play, the track's progress, the time.
      return (
        <span className="sp-media sp-audio">
          <i className="sp-player">
            <Play />
            <span className="sp-track">
              <i />
            </span>
            <span className="sp-time" />
          </i>
        </span>
      );
    case 'slot':
    case 'slots':
      return (
        <span className="sp-media sp-slots">
          <i style={{ flexGrow: RATIOS[options?.ratio ?? '']?.[0] ?? 1 }} />
          {media === 'slots' && <i style={{ flexGrow: RATIOS[options?.ratio ?? '']?.[1] ?? 1 }} />}
        </span>
      );
    case 'list':
      return (
        <span className="sp-media sp-list" data-across={n}>
          {Array.from({ length: n === 2 ? 4 : 3 }, (_, i) => (
            <span key={i} className="sp-entry">
              <Plate />
              <span>
                <i className="t" />
                <i />
              </span>
            </span>
          ))}
        </span>
      );
  }
}

/** Room around content, as a share of the picture's height. */
const PAD = 0.07;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/**
 * A window onto a thumbnail: the part of it from (`x`, `y`), `w` of its width and `h` of its height, filling its box.
 * The box takes the window's proportions (a thumbnail is 16:10, so a 16:10 box shows equal shares of both).
 */
function Crop({ p, x, y, w, h }: { p: PackPicture; x: number; y: number; w: number; h: number }) {
  return (
    <img
      className="sp-img"
      src={p.url}
      alt=""
      draggable={false}
      style={{ width: `${100 / w}%`, height: `${100 / h}%`, left: `${(-x / w) * 100}%`, top: `${(-y / h) * 100}%` }}
    />
  );
}

/** The content's rows, with room above and below, within the section (never the page below a tinted one). */
const band = (box: Box, end: number) => ({ top: Math.max(0, box.top - PAD), bottom: Math.min(end, box.bottom + PAD) });

/** The empty pictures a thumbnail shows, drawn over in place, within a window from `y` that is `h` of its height. */
function HolePlates({ p, y = 0, h = 1 }: { p: PackPicture; y?: number; h?: number }) {
  return (
    <>
      {p.frame.holes.map((hole: Hole, i) => (
        <Plate
          key={i}
          className="sp-hole"
          style={{
            left: `${hole.left * 100}%`,
            top: `${((hole.top - y) / h) * 100}%`,
            width: `${(hole.right - hole.left) * 100}%`,
            height: `${((hole.bottom - hole.top) / h) * 100}%`,
            background: rgb(hole.color)
          }}
        />
      ))}
    </>
  );
}

/** The mark that tells a section from a neighbour it resembles at tile size, drawn in its own colours. */
function Cue({ cue }: { cue: 'switch' }) {
  void cue;
  return (
    <span className="sp-cue" aria-hidden="true">
      <span className="sp-switch">
        <i />
      </span>
    </span>
  );
}

/**
 * The rows from `top` to `bottom` of a thumbnail, enlarged `z` times from `x`, centred in a frame `frame` thumbnail
 * heights tall on the section's paper: a short section framed on its content, with no blank page under it.
 */
function BandOnPaper({
  p,
  top,
  bottom,
  z,
  x,
  frame,
  hole
}: {
  p: PackPicture;
  top: number;
  bottom: number;
  z: number;
  x: number;
  frame: number;
  hole?: boolean;
}) {
  const tall = Math.min(1, ((bottom - top) * z) / frame);
  const h = bottom - top;
  return (
    <span className="sp-head" style={{ width: '100%', height: `${tall * 100}%`, top: `${((1 - tall) / 2) * 100}%` }}>
      <Crop p={p} x={x} y={top} w={1 / z} h={h} />
      {hole && <HolePlates p={p} y={top} h={h} />}
    </span>
  );
}

/** Whether a section's content leaves most of its frame empty. */
const SHORT = 0.75;

/** The start margin every composed section's heading and pictures share, as a share of the width. */
const MARGIN = 0.06;
/** The scale every composed section's heading is drawn at, in a tile and in the preview. */
const HEAD = { tile: 0.62, thumb: 0, peek: 0.6 } as const;
/** The most of the frame's height a composed heading may take. */
const HEAD_ROOM = { tile: 0.36, thumb: 0, peek: 0.32 } as const;

/**
 * A composed section's heading: its rows from `b`, from the content's start edge, drawn at `s` from the shared margin.
 * `height` is the share of the frame's height a thumbnail's full height takes at scale 1.
 */
function ComposedHead({
  p,
  b,
  left,
  s,
  height
}: {
  p: PackPicture;
  b: { top: number; bottom: number };
  left: number;
  s: number;
  height: number;
}) {
  const share = b.bottom - b.top;
  const from = Math.max(0, left - 0.01);
  return (
    <span
      className="sp-head"
      style={{ width: `${s * (1 - from) * 100}%`, height: `${share * s * height * 100}%`, insetInlineStart: `${MARGIN * 100}%` }}
    >
      <Crop p={p} x={from} y={b.top} w={1 - from} h={share} />
    </span>
  );
}

/** A section drawn with the pictures it awaits: its real heading over them, at one scale for every such section. */
function Composed({ part, p, size, media }: { part: SectionPart; p: PackPicture; size: PictureSize; media: Media }) {
  const { box, end } = p.frame;
  // Small, or for a compact block (which sits inside another section), the pictures alone.
  const b = box && !BARE(part.componentId) ? band(box, end) : null;
  const share = b ? b.bottom - b.top : 0;
  const from = b ? Math.max(0, box!.left - 0.01) : 0;
  // An audio player's heading is its episode card, drawn whole above the player as the section draws it, within the
  // margins.
  const s =
    !b || !HEAD[size]
      ? 0
      : media === 'audio'
        ? Math.min(1, 0.5 / share, (1 - 2 * MARGIN) / (1 - from))
        : Math.min(HEAD[size], HEAD_ROOM[size] / share);
  const head = share * s;
  // Under the episode card, at its own width, so the player reads as the card's second row.
  const card = media === 'audio' && s > 0;
  const inset = card ? MARGIN + (box!.left - from) * s : MARGIN;
  const insetEnd = card ? Math.max(MARGIN, 1 - MARGIN - (box!.right - from) * s) : MARGIN;
  return (
    <span className="sp sp-composed" style={tones(p)} data-media={media} data-head={s > 0 ? '' : undefined}>
      {s > 0 && b && <ComposedHead p={p} b={b} left={box!.left} s={s} height={1} />}
      <span
        className="sp-below"
        style={{
          top: s > 0 ? `${head * 100 + 2}%` : `${MARGIN * 160}%`,
          insetInlineStart: `${inset * 100}%`,
          insetInlineEnd: media === 'strip' ? 0 : `${insetEnd * 100}%`,
          bottom: `${MARGIN * 160}%`
        }}
      >
        <MediaDrawing media={media} options={part.options} />
      </span>
    </span>
  );
}

/** One section filling a 16:10 frame (a tile, a search result), or the preview's width. */
function Single({ part, p, size }: { part: SectionPart; p: PackPicture; size: PictureSize }) {
  const { box, end } = p.frame;
  const media = MEDIA[part.componentId];
  const hole = !!p.frame.hole && FILLS_HOLE.has(part.componentId);
  const cue = size === 'tile' ? CUES[part.componentId] : undefined;
  if (media) return <Composed part={part} p={p} size={size} media={media} />;
  const b = band(box!, end);
  const bh = b.bottom - b.top;
  if (size === 'peek') {
    // The preview keeps the whole width and takes the content's rows, never less than half a frame.
    const frame = clamp(bh, 0.5, 1);
    if (frame >= 0.95 && end === 1)
      return (
        <span className="sp" style={tones(p, p.frame.hole?.color)}>
          <Crop p={p} x={0} y={0} w={1} h={1} />
          {hole && <HolePlates p={p} />}
        </span>
      );
    return (
      <span className="sp" style={{ ...tones(p, p.frame.hole?.color), aspectRatio: `1 / ${frame * 0.625}` }}>
        <BandOnPaper p={p} top={b.top} bottom={b.bottom} z={1} x={0} frame={frame} hole={hole} />
      </span>
    );
  }
  if (bh < SHORT && !hole) {
    // Enlarged toward the frame's height, never past its content's width, so no heading, logo or figure is cut at
    // the frame's side; from the start edge when the content starts there.
    const c = box!;
    const z = clamp(Math.min((0.84 * Math.min(1, end + PAD)) / bh, 1 / (c.right - c.left + 0.08)), 1, 1.7);
    const sc = 1 / z;
    const fromStart = c.left < 0.12 && c.right < 0.97 - c.left;
    const x = fromStart ? clamp(c.left - 0.04, 0, 1 - sc) : clamp((c.left + c.right) / 2 - sc / 2, 0, 1 - sc);
    return (
      <span className="sp" style={tones(p)}>
        <BandOnPaper p={p} top={b.top} bottom={b.bottom} z={z} x={x} frame={1} />
        {cue && <Cue cue={cue} />}
      </span>
    );
  }
  return (
    <span className="sp" style={tones(p, p.frame.hole?.color)}>
      {end < 1 ? (
        <BandOnPaper p={p} top={0} bottom={end} z={1} x={0} frame={1} hole={hole} />
      ) : (
        <>
          <Crop p={p} x={0} y={0} w={1} h={1} />
          {hole && <HolePlates p={p} />}
        </>
      )}
      {cue && <Cue cue={cue} />}
    </span>
  );
}

/**
 * The height one section takes in a stack, as a share of the stack's width: its content's rows (a thumbnail is 10/16
 * as tall as it is wide), or for a section drawn with its pictures, its heading at the composed scale over a row of
 * them as tall as their layout needs.
 */
const MEDIA_ROWS: Record<Media, number> = {
  grid: 0.4,
  strip: 0.3,
  video: 0.3,
  map: 0.3,
  embed: 0.3,
  list: 0.3,
  audio: 0.14,
  slot: 0.2,
  slots: 0.2
};
function stackHeight(part: SectionPart, p: PackPicture): number {
  const box = p.frame.box;
  const media = MEDIA[part.componentId];
  if (!box || (media && BARE(part.componentId))) return media ? MEDIA_ROWS[media] + 0.04 : 0;
  const b = band(box, p.frame.end);
  return (b.bottom - b.top) * 0.625 * (media ? HEAD.tile : 1) + (media ? MEDIA_ROWS[media] : 0);
}

/** One section as a stack draws it: the rows of its thumbnail from `y0` to `y1`, and its height as drawn. */
interface Banded {
  part: SectionPart;
  p: PackPicture;
  y0: number;
  y1: number;
  shown: number;
}

/**
 * One section in a stack, on its own paper from edge to edge, `shown` of the pile's `of` tall: a capture's rows from
 * `y0` to `y1`, or a composed section's heading over as much of its pictures as fit (a single row of a gallery's).
 */
function StackBand({ part, p, y0, y1, shown, of }: Banded & { of: number }) {
  const media = MEDIA[part.componentId];
  const box = p.frame.box;
  const hole = !!p.frame.hole && FILLS_HOLE.has(part.componentId);
  if (!media)
    return (
      <span className="sp-band" style={{ ...tones(p, p.frame.hole?.color), height: `${(shown / of) * 100}%` }}>
        <span className="sp-head" style={{ width: '100%', height: '100%' }}>
          <Crop p={p} x={0} y={y0} w={1} h={y1 - y0} />
          {hole && <HolePlates p={p} y={y0} h={y1 - y0} />}
        </span>
      </span>
    );
  const b = box && !BARE(part.componentId) ? band(box, p.frame.end) : null;
  const head = b ? ((b.bottom - b.top) * 0.625 * HEAD.tile) / shown : 0;
  const room = shown - (b ? (b.bottom - b.top) * 0.625 * HEAD.tile : 0);
  return (
    <span className="sp-band" style={{ ...tones(p), height: `${(shown / of) * 100}%` }}>
      {b && <ComposedHead p={p} b={b} left={box!.left} s={HEAD.tile} height={0.625 / shown} />}
      <span
        className="sp-below"
        style={{
          top: `${head * 100 + 2}%`,
          bottom: '7%',
          insetInlineStart: `${MARGIN * 100}%`,
          insetInlineEnd: media === 'strip' ? 0 : `${MARGIN * 100}%`
        }}
      >
        <MediaDrawing media={media} options={part.options} rows={room < 0.3 ? 1 : 2} />
      </span>
    </span>
  );
}

/**
 * Several sections inserted together, top to bottom, each on its own paper from edge to edge at one scale. At tile
 * size the first section takes at most about half the frame and the next ones share the rest, so the second section
 * always shows (a tall hero does not hide the call to action under it); a section cut short below the first shows its
 * middle (a call to action's heading), and every cut falls in the gap between two lines, never through one. A section
 * left too little room to read is left off, and the page carries on in the colour it ended on. The preview grows
 * taller to show the stack whole, and only past that narrows it.
 */
function Stack({ parts, list, size }: { parts: SectionPart[]; list: PackPicture[]; size: PictureSize }) {
  const peek = size === 'peek';
  const all = parts.map((part, i) => ({ part, p: list[i], height: stackHeight(part, list[i]) })).filter((x) => x.height > 0);
  const total = all.reduce((a, x) => a + x.height, 0);
  const frame = peek ? clamp(total, 0.625, 0.9) : 0.625;
  const k = peek ? Math.min(1, frame / total) : 1;
  /**
   * The rows a capture shows, `tall` of the stack's width from `want`. Each end is cut in the gap between two lines of
   * copy, so the top of a band always starts on a whole line. Its bottom stays where it falls when the nearest gap above
   * would give up more than a third of the band: that cut is through a picture or a run of cards, which reads as the
   * section going on, and moving it would lose them (Latest posts' photographs).
   */
  const rows = (x: (typeof all)[number], want: number, tall: number) => {
    const blank = x.p.frame.blank;
    const snap = (y: number, lo: number) => blank.filter((r) => r <= y && r >= lo + 0.04).pop() ?? y;
    const b = band(x.p.frame.box!, x.p.frame.end);
    const y0 = want <= b.top ? b.top : snap(want, b.top - 0.04);
    const wantEnd = y0 + tall / 0.625;
    const cut = snap(wantEnd, y0);
    const y1 = wantEnd >= b.bottom ? b.bottom : wantEnd - cut > (wantEnd - y0) / 3 ? wantEnd : cut;
    return { y0, y1, shown: (y1 - y0) * 0.625 };
  };
  const banded = (x: (typeof all)[number], tall: number, middle: boolean): Banded => {
    if (MEDIA[x.part.componentId] || !x.p.frame.box) return { part: x.part, p: x.p, y0: 0, y1: 1, shown: Math.min(x.height, tall) };
    const b = band(x.p.frame.box, x.p.frame.end);
    const cut = Math.max(0, x.height - tall) / 0.625;
    return { part: x.part, p: x.p, ...rows(x, middle ? b.top + cut / 2 : b.top, Math.min(x.height, tall)) };
  };
  let bands: Banded[];
  if (peek) bands = all.map((x) => banded(x, x.height, false));
  else {
    bands = [];
    let used = 0;
    all.forEach((x, i) => {
      const room = frame - used;
      if (room <= 0.001) return;
      const share = i === 0 ? frame * 0.58 : Math.max(0.2, (room / Math.max(1, Math.min(all.length, 3) - i)) * 1.05);
      const tall = Math.min(x.height, share);
      if (i > 0 && room < tall * 0.6) return (used = frame);
      const got = banded(x, Math.min(tall, room), i > 0);
      bands.push(got);
      used += got.shown;
    });
  }
  const height = bands.reduce((a, x) => a + x.shown, 0);
  const last = bands[bands.length - 1] ?? all[0];
  return (
    <span className="sp sp-stack" style={{ ...tones(last.p), ...(peek ? { aspectRatio: `1 / ${frame}` } : {}) }}>
      <span className="sp-pile" style={{ width: `${k * 100}%`, height: `${((height * k) / frame) * 100}%` }}>
        {bands.map((x, i) => (
          <StackBand key={i} {...x} of={height} />
        ))}
      </span>
    </span>
  );
}

/** Whether a thumbnail can be pictured: it shows something, or its section is drawn with the pictures it awaits. */
const pictured = (part: SectionPart, p: PackPicture | null): p is PackPicture => !!p && (!!p.frame.box || !!MEDIA[part.componentId]);

/**
 * The picture of a theme section, or of several inserted together. `fallback` (its layout sketch) stands in while the
 * thumbnails load, when there are none, and when the section is empty (a bare Section).
 */
export function SectionPicture({ parts, size, fallback }: { parts: SectionPart[]; size: PictureSize; fallback: ReactNode }) {
  const list = usePackPictures(parts.map((p) => p.ref));
  const sketch = (state: 'loading' | 'sketch') => (
    <span className="sp-fallback" data-thumb={state}>
      {fallback}
    </span>
  );
  if (!parts.length) return sketch('sketch');
  if (!list) return sketch('loading');
  const shown = parts
    .map((part, i) => ({ part, p: list[i] }))
    .filter((x): x is { part: SectionPart; p: PackPicture } => pictured(x.part, x.p));
  if (!shown.length) return sketch('sketch');
  return (
    <span className="sp-frame" data-thumb="ready" data-size={size}>
      {shown.length === 1 ? (
        <Single part={shown[0].part} p={shown[0].p} size={size} />
      ) : (
        <Stack parts={shown.map((s) => s.part)} list={shown.map((s) => s.p)} size={size} />
      )}
    </span>
  );
}
