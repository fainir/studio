/**
 * How wide a picture from the theme catalogue is needed where it is drawn (#5652): in device pixels, so a denser display
 * or a larger window asks for a sharper one. Imports nothing of the editor's store.
 */
import { useLayoutEffect, useState, type RefObject } from 'react';
import type { PictureWidth } from '@catalogue/kit-covers';
import { fillingWidth } from './catalogue-image-shown';
import { useDevicePixelRatio } from './device-pixel-ratio';

/**
 * The width of `widths` (narrowest first) that fills the element `ref` holds, as it is laid out now and whenever it is
 * laid out anew or the window moves to another display: null before it is placed, while it has no size, and with no
 * `widths` to choose from. It changes only as another of the widths is needed, so a window dragged wider draws nothing
 * again until then. `fills` is the shape of a picture that fills the element both ways; none for one as tall as it comes.
 */
export function useNeededWidth(
  ref: RefObject<HTMLElement | null>,
  widths: readonly PictureWidth[] | null,
  fills?: { width: number; height: number }
): number | null {
  const dpr = useDevicePixelRatio();
  const [needed, setNeeded] = useState<number | null>(null);
  const listed = widths?.map((w) => w.width).join(' ') ?? '';
  const [w, h] = [fills?.width ?? 0, fills?.height ?? 0];
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !listed) return setNeeded(null);
    const steps = listed.split(' ').map((width) => ({ sha256: '', width: Number(width) }));
    const measure = () => {
      if (!el.offsetWidth) return;
      const box = { width: el.offsetWidth, height: el.offsetHeight };
      setNeeded(fillingWidth(steps, box, dpr, w && h ? { width: w, height: h } : undefined).width);
    };
    // Before the first paint, so a picture the editor holds is drawn with the element.
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    return () => seen.disconnect();
  }, [ref, listed, w, h, dpr]);
  return needed;
}
