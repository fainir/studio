import { useEffect, useState } from 'react';
import { findTheme, packsGeneration } from '@catalogue/index';
import { api, useStore } from '../store';

/**
 * Thumbnails drawn when a theme pack was built, fetched from main once each. A release's files never change: one
 * rebuilt in a development folder and reloaded (#3781) is another release, with another digest, so every image is kept
 * by the release it came from; a request that failed is tried again the next time a tile asks for it.
 */
const pending = new Map<string, Promise<string | null>>();
const ready = new Map<string, string>();

/** The release a pack's previews come from: its digest, or for a release without one, the catalogue it was loaded in. */
const releaseOf = (packId: string) => findTheme(packId)?.digest ?? `loaded ${packsGeneration()}`;
const keyOf = (packId: string, file: string) => `${packId}\n${releaseOf(packId)}\n${file}`;

function load(packId: string, file: string): Promise<string | null> {
  const release = releaseOf(packId);
  const key = `${packId}\n${release}\n${file}`;
  let p = pending.get(key);
  if (!p) {
    // Main answers only for the release asked about: one reloaded meanwhile is asked for again under its own key.
    p = api.app
      .packPreview(packId, file, release)
      .catch(() => null)
      .then((url) => {
        if (url) ready.set(key, url);
        pending.delete(key);
        return url;
      });
    pending.set(key, p);
  }
  return p;
}

/**
 * Read a release's picture into the editor's cache without drawing it (#5147), as a design's stage does for the first
 * screen of each of its pages, so another page chosen is drawn at once. Settles when it is kept, or main has none.
 */
export function warmPackPreview(packId: string, file: string): Promise<unknown> {
  return ready.has(keyOf(packId, file)) ? Promise.resolve() : load(packId, file);
}

export type RGB = [number, number, number];
/** A box within a picture, as shares of its width and height (0 to 1). */
export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}
/**
 * What a section's thumbnail holds, read once from its pixels. A thumbnail is the top of the section at desktop width
 * in a fixed 16:10 frame, so a short section (a row of figures, a strip of logos) is followed by its own empty
 * background, and a section inserted without its media shows a heading over nothing, or an empty picture beside its copy.
 */
export interface PictureFrame {
  /** The section's own background: the colour most of the picture's top and side edges share. */
  paper: RGB;
  /** The colour furthest from the paper: its heading's ink. */
  ink: RGB;
  /** Where the content is; `null` when the picture is all background (an empty section). */
  box: Box | null;
  /**
   * Where the section ends, as a share of the height: above a band of another flat colour running to the bottom edge
   * (the page's own background, under a short tinted section), else 1.
   */
  end: number;
  /** The largest flat area of one colour that is not the paper: a picture still to be added. */
  hole: Hole | null;
  /** Every such area, largest first. */
  holes: Hole[];
  /** The rows within the content with nothing on them (the gaps between lines), as shares of the height. */
  blank: number[];
}
export type Hole = Box & { color: RGB };
export interface PackPicture {
  url: string;
  frame: PictureFrame;
}

/** A clear difference from the background, not compression noise. */
const differs = (px: Uint8ClampedArray, i: number, c: RGB) =>
  Math.abs(px[i] - c[0]) + Math.abs(px[i + 1] - c[1]) + Math.abs(px[i + 2] - c[2]) > 36;
/** Any visible difference from the background, faint borders and white cards on cream included: for where content is. */
const shows = (px: Uint8ClampedArray, i: number, c: RGB) =>
  Math.abs(px[i] - c[0]) + Math.abs(px[i + 1] - c[1]) + Math.abs(px[i + 2] - c[2]) > 20;
const lum = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function readFrame(px: Uint8ClampedArray, w: number, h: number): PictureFrame {
  // The paper: the commonest colour (to 5 bits a channel) along the top and both sides. The bottom edge is left out,
  // since a picture can run off it (Screenshot hero's frame).
  const bucket = (i: number) => ((px[i] >> 3) << 10) | ((px[i + 1] >> 3) << 5) | (px[i + 2] >> 3);
  const edge = new Map<number, { n: number; r: number; g: number; b: number }>();
  const count = (i: number) => {
    const k = bucket(i);
    const e = edge.get(k) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++;
    e.r += px[i];
    e.g += px[i + 1];
    e.b += px[i + 2];
    edge.set(k, e);
  };
  for (let x = 0; x < w; x++) count(x * 4);
  for (let y = 1; y < h; y++) {
    count(y * w * 4);
    count((y * w + w - 1) * 4);
  }
  const top = [...edge.values()].sort((a, b) => b.n - a.n)[0];
  const paper: RGB = [Math.round(top.r / top.n), Math.round(top.g / top.n), Math.round(top.b / top.n)];
  const paperLum = lum(...paper);
  // Rows of one flat colour, not the paper, from the bottom edge up: the page below a tinted section.
  let depth = h;
  // Flat within a few levels, so a picture's frame beside it (Screenshot hero's) is never taken for the page.
  const flatRow = (y: number, c: number) => {
    for (let x = 0; x < w; x += 2) {
      const i = (y * w + x) * 4;
      if (Math.abs(px[i] - px[c]) + Math.abs(px[i + 1] - px[c + 1]) + Math.abs(px[i + 2] - px[c + 2]) > 12) return false;
    }
    return true;
  };
  const corner = (h - 1) * w * 4;
  if (differs(px, corner, paper)) while (depth > h / 4 && flatRow(depth - 1, corner)) depth--;
  if (depth <= h / 4) depth = h;
  const end = depth / h;
  let minX = w;
  let minY = h;
  let maxX = -1;
  let maxY = -1;
  let ink: RGB = paper;
  let inkGap = 0;
  const flat = new Map<number, number>();
  // Rows with a line of copy or a picture on them: a card's face, fainter than any ink, leaves the gaps between its lines
  // blank, so a section can be cut between them.
  const inked = new Uint8Array(h);
  for (let y = 0; y < depth; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (!shows(px, i, paper)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (!differs(px, i, paper)) continue;
      inked[y] = 1;
      const gap = Math.abs(lum(px[i], px[i + 1], px[i + 2]) - paperLum);
      if (gap > inkGap) {
        inkGap = gap;
        ink = [px[i], px[i + 1], px[i + 2]];
      }
      const k = bucket(i);
      flat.set(k, (flat.get(k) ?? 0) + 1);
    }
  // An empty picture still needs an ink to draw in: near-black on a light paper, near-white on a dark one.
  if (maxX < 0) return { paper, ink: paperLum > 128 ? [34, 32, 30] : [240, 238, 234], box: null, end, hole: null, holes: [], blank: [] };
  // Only faint marks (a muted section's hairline): no ink of the picture's own, so the same as an empty one.
  if (!inkGap) ink = paperLum > 128 ? [34, 32, 30] : [240, 238, 234];
  const box = { top: minY / h, bottom: (maxY + 1) / h, left: minX / w, right: (maxX + 1) / w };
  const blank: number[] = [];
  for (let y = minY; y <= maxY; y++) if (!inked[y]) blank.push(y / h);
  // The holes: areas of the commonest colour that is not the paper, each one piece that fills most of its own bounds and
  // is large in both directions (an empty picture, with at most a small glyph in it), never text, a scatter of marks or
  // a narrow card of copy. A section can have several (two staggered pictures).
  const holes: Hole[] = [];
  // The three commonest colours that are not the paper, for a picture box in a colour of its own beside a large card.
  for (const [mode, modeCount] of [...flat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3)) {
    if (modeCount < w * h * 0.04) break;
    const seen = new Uint8Array(w * h);
    const isMode = (x: number, y: number) => y < depth && bucket((y * w + x) * 4) === mode;
    const stack: number[] = [];
    for (let y0 = 0; y0 < depth; y0++)
      for (let x0 = 0; x0 < w; x0++) {
        if (seen[y0 * w + x0] || !isMode(x0, y0)) continue;
        let x1 = x0;
        let x2 = x0;
        let y1 = y0;
        let y2 = y0;
        let n = 0;
        let r = 0;
        let g = 0;
        let b = 0;
        seen[y0 * w + x0] = 1;
        stack.push(y0 * w + x0);
        while (stack.length) {
          const at = stack.pop()!;
          const x = at % w;
          const y = (at - x) / w;
          const i = at * 4;
          n++;
          r += px[i];
          g += px[i + 1];
          b += px[i + 2];
          if (x < x1) x1 = x;
          if (x > x2) x2 = x;
          if (y < y1) y1 = y;
          if (y > y2) y2 = y;
          for (const [nx, ny] of [
            [x - 1, y],
            [x + 1, y],
            [x, y - 1],
            [x, y + 1]
          ])
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && !seen[ny * w + nx] && isMode(nx, ny)) {
              seen[ny * w + nx] = 1;
              stack.push(ny * w + nx);
            }
        }
        const bw = x2 - x1 + 1;
        const bh = y2 - y1 + 1;
        if (n >= w * h * 0.04 && n / (bw * bh) >= 0.75 && bw >= w * 0.2 && bh >= h * 0.28)
          holes.push({
            top: y1 / h,
            bottom: (y2 + 1) / h,
            left: x1 / w,
            right: (x2 + 1) / w,
            color: [Math.round(r / n), Math.round(g / n), Math.round(b / n)]
          });
      }
  }
  holes.sort((a, b) => (b.right - b.left) * (b.bottom - b.top) - (a.right - a.left) * (a.bottom - a.top));
  const hole = holes[0] ?? null;
  return { paper, ink, box, end, hole, holes, blank };
}

function measure(url: string): Promise<PictureFrame | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onerror = () => resolve(null);
    img.onload = () => {
      try {
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const g = canvas.getContext('2d', { willReadFrequently: true });
        if (!g || !w || !h) return resolve(null);
        g.drawImage(img, 0, 0);
        resolve(readFrame(g.getImageData(0, 0, w, h).data, w, h));
      } catch {
        resolve(null);
      }
    };
    img.src = url;
  });
}

/** Each picture read once per release: `null` when there is none, or it could not be read. */
const pictures = new Map<string, PackPicture | null>();
const reading = new Map<string, Promise<PackPicture | null>>();
function picture(packId: string, file: string): Promise<PackPicture | null> {
  const key = keyOf(packId, file);
  if (pictures.has(key)) return Promise.resolve(pictures.get(key)!);
  let p = reading.get(key);
  if (!p) {
    p = load(packId, file).then(async (url) => {
      const frame = url ? await measure(url) : null;
      const got = url && frame ? { url, frame } : null;
      // A request that failed is tried again the next time a tile asks for it, as `load` does.
      if (got) pictures.set(key, got);
      reading.delete(key);
      return got;
    });
    reading.set(key, p);
  }
  return p;
}

/** A pack picture to draw: a preview file of a pack. */
export type PictureRef = { pack: string; file: string };
/**
 * Several pack pictures, read together, in the order asked: each `PackPicture`, or `null` for one there is none of.
 * `null` as a whole while any of them is still loading.
 */
export function usePackPictures(refs: ReadonlyArray<PictureRef>): Array<PackPicture | null> | null {
  // Drawn again when the themes are reloaded (#3781), so the keys name the release loaded now.
  const packs = useStore((s) => s.packs);
  const keys = refs.map((r) => keyOf(r.pack, r.file));
  const joined = keys.join('\t');
  const [got, setGot] = useState<{ key: string; list: Array<PackPicture | null> } | null>(null);
  const cached = keys.every((k) => pictures.has(k)) ? keys.map((k) => pictures.get(k)!) : null;
  useEffect(() => {
    if (cached || !refs.length) return;
    let live = true;
    void Promise.all(refs.map((r) => picture(r.pack, r.file))).then((list) => {
      if (live) setGot({ key: joined, list });
    });
    return () => {
      live = false;
    };
    // `joined` names every picture asked for.
  }, [joined, packs, !!cached]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!refs.length) return [];
  return cached ?? (got?.key === joined ? got.list : null);
}

/** How far down a loaded preview its content reaches (0 to 1, 0 for an empty one); 1 until it is known. */
export function usePreviewExtent(packId: string | undefined, file: string | undefined, url: string | null): number {
  const asked = packId && file && url ? [{ pack: packId, file }] : [];
  const list = usePackPictures(asked);
  const got = asked.length && list ? list[0] : null;
  return got ? (got.frame.box?.bottom ?? 0) : 1;
}

/**
 * A pack's preview image as it stands: `loading` until main has answered for it, `ready` with its data URL, or
 * `missing` when there is none to show (no pack or file named, or main has no such file in the release loaded now).
 */
export type PackPreviewState = { state: 'loading' } | { state: 'ready'; url: string } | { state: 'missing' };

/**
 * `ask` false: one main has already given is shown, and nothing is asked of main for one it hasn't (a gallery card not
 * near the screen yet, #5301): it stays `loading` until asked for.
 */
export function usePackPreviewState(packId: string | undefined, file: string | undefined, ask = true): PackPreviewState {
  // Drawn again when the themes are reloaded (#3781), so the key names the release loaded now, and a preview main
  // couldn't give before is asked for again.
  const packs = useStore((s) => s.packs);
  const key = packId && file ? keyOf(packId, file) : null;
  // The answer is kept with the preview it is for, so a tile that now shows another preview never shows the last one's.
  const [got, setGot] = useState<{ key: string; url: string | null } | null>(null);
  useEffect(() => {
    if (!ask || !packId || !file || !key || ready.has(key)) return;
    let live = true;
    void load(packId, file).then((url) => {
      if (live) setGot({ key, url });
    });
    return () => {
      live = false;
    };
  }, [packId, file, key, packs, ask]);
  if (!key) return { state: 'missing' };
  const url = ready.get(key) ?? (got?.key === key ? got.url : null);
  if (url) return { state: 'ready', url };
  return got?.key === key ? { state: 'missing' } : { state: 'loading' };
}

/** The data URL of a pack's preview image, or null while it loads or when there is none. */
export function usePackPreview(packId: string | undefined, file: string | undefined): string | null {
  const shown = usePackPreviewState(packId, file);
  return shown.state === 'ready' ? shown.url : null;
}
