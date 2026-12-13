import { useEffect, useRef, useState } from 'react';
import type { PictureWidth } from '@catalogue/kit-covers';
import { requestCataloguePicture } from '../lib/catalogue-image';
import { useDevicePixelRatio } from '../lib/device-pixel-ratio';
import { flickScroll } from '../lib/flick-scroll';

/** Download on entry, but skip the decode for a card the pointer just crosses. */
const HOVER_MS = 120;

/** Pixels of the page to a CSS pixel: at least two, which keep the site's small type sharp between pixels mid-swipe. */
const samples = (ratio: number) => Math.max(2, ratio);

function loadPreview(widths: readonly PictureWidth[], canvas: HTMLCanvasElement, density: number, draw: (bitmap: ImageBitmap) => void) {
  const start = performance.now();
  let timer: number | undefined;
  let worker: Worker | undefined;
  const width = Math.ceil(canvas.getBoundingClientRect().width * density);
  if (!width) return () => undefined;
  function resize(blob: Blob, from: number) {
    worker = new Worker(new URL('../lib/flick-preview.worker.ts', import.meta.url), { type: 'module', name: 'flick-preview' });
    worker.onmessage = ({ data }: MessageEvent<ImageBitmap | null>) => {
      worker?.terminate();
      worker = undefined;
      if (data) draw(data);
    };
    worker.postMessage({ blob, from, width });
  }
  const cancel = requestCataloguePicture(widths, width, (blob, from) => {
    const remaining = HOVER_MS - (performance.now() - start);
    timer = window.setTimeout(() => resize(blob, from), Math.max(0, remaining));
  });
  return () => {
    cancel();
    clearTimeout(timer);
    if (worker) {
      worker.onmessage = null;
      worker.terminate();
    }
  };
}

/**
 * Keep the cover underneath throughout, including when the rest of the page can't be loaded. On leaving, keep
 * only a picture already on show, just long enough to dissolve back to the cover. A quick return resumes the swipe.
 */
export function FlickPreview({ widths, screens, hovered }: { widths: readonly PictureWidth[]; screens: number; hovered: boolean }) {
  const sha256 = widths[widths.length - 1].sha256;
  const latest = useRef(widths);
  latest.current = widths;
  const [drawn, setDrawn] = useState(false);
  const active = hovered || drawn;
  const box = useRef<HTMLSpanElement>(null);
  const page = useRef<HTMLCanvasElement>(null);
  const thumb = useRef<HTMLSpanElement>(null);
  // The card resized under the pointer (the window did): the swipe drawn for the old width stops, the cover shows,
  // and the page is drawn again for the new width once the size has held for a moment (HOVER_MS, loadPreview).
  const [fit, setFit] = useState(0);
  // Likewise when the window moves to a display of another density.
  const ratio = useDevicePixelRatio();
  useEffect(() => {
    const frame = box.current;
    if (!active || !frame) return;
    let width = frame.getBoundingClientRect().width;
    const seen = new ResizeObserver(() => {
      const now = frame.getBoundingClientRect().width;
      if (Math.abs(now - width) * (window.devicePixelRatio || 1) < 1) return;
      width = now;
      setFit((n) => n + 1);
    });
    seen.observe(frame);
    return () => seen.disconnect();
  }, [active]);
  useEffect(() => {
    if (hovered || !drawn) return;
    const timer = setTimeout(() => setDrawn(false), 200);
    return () => clearTimeout(timer);
  }, [hovered, drawn]);
  useEffect(() => {
    const canvas = page.current;
    const bar = thumb.current;
    if (!active || !canvas || !bar) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const animations: Animation[] = [];
    const density = samples(ratio);
    const cancel = loadPreview(latest.current, canvas, density, (bitmap) => {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      // Shown at exactly its own pixels (`density` of them to a CSS pixel, as it was made), never stretched by the fraction of a pixel a
      // card's width rounds to: a stretch that small blurs every line of the page's type.
      const height = bitmap.height / density;
      canvas.style.width = `${bitmap.width / density}px`;
      canvas.style.height = `${height}px`;
      // Draw once and release the pixels. Only the canvas transform changes as the page scrolls.
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      const scroll = flickScroll(screens, { height, ratio });
      // The page's top held still as it fades in (120ms, KitCoverPreview.css) and a beat after, then the first stroke.
      const timing = { duration: scroll.duration, delay: 260, iterations: Infinity };
      animations.push(canvas.animate(scroll.page, timing), bar.animate(scroll.thumb, timing));
      setDrawn(true);
    });
    return () => {
      cancel();
      for (const animation of animations) animation.cancel();
      canvas.width = 0;
      canvas.style.width = '';
      canvas.style.height = '';
    };
  }, [active, screens, sha256, fit, ratio]);
  if (!active) return null;
  return (
    <span ref={box} className="kit-flick" data-visible={(hovered && drawn) || undefined}>
      <canvas ref={page} />
      <span className="kit-flick-track">
        <span ref={thumb} style={{ height: `${100 / screens}%` }} />
      </span>
    </span>
  );
}
