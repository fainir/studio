/**
 * One of the theme catalogue's covers for a picker (#5062): asked of the main process by its SHA-256, which alone
 * fetches, checks and keeps it (main/packs/catalogue-images.ts), and drawn from a blob URL this hook owns. It is
 * `loading` until the answer comes, then `ready`, `offline` or `failed` with why; `retry` asks again, as a picker's
 * offline state offers once the connection is back.
 *
 * A picture the editor was already given is drawn again from its cache (catalogue-image-cache.ts, #5143), before the
 * frame is painted, without asking main. A gallery card passes `active` as whether it is on screen or about to be, so a
 * large gallery loads as it is scrolled: `true` draws the picture and asks for it if it isn't kept, `false` draws
 * nothing and asks for nothing (a card scrolled away drops its ask, and lets go of its URL, so only the cards near the
 * screen hold one), and `null`, before the card has been placed, draws a kept picture without asking for one.
 *
 * The open design's covers are asked for as `open`, so they are fetched ahead of the gallery cards' (#5144).
 *
 * A picture comes in several widths (#5652), and the one asked for is the narrowest that fills the place it is drawn in
 * (`need`, catalogue-image-width.ts), or a wider one the editor holds already. Once one is drawn, it is swapped only for
 * a wider one, when its place or the display needs it, and stays drawn until that one has come and decoded; one that
 * can't be had leaves it as it is.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { pickWidth, type PictureWidth } from '@catalogue/kit-covers';
import type { CatalogueImagePriority } from '@catalogue/theme-catalogue';
import { api } from '../store';
import { createCatalogueImageCache, type CachedCatalogueImage } from './catalogue-image-cache';
import { catalogueImageShown, nextWidth, type CatalogueImageState, type HeldCatalogueImage } from './catalogue-image-shown';

export type { CatalogueImageState } from './catalogue-image-shown';

/** The editor's one cache of covers, for as long as it runs. */
const covers = createCatalogueImageCache({ load: (sha256, priority) => api.app.catalogueImage(sha256, priority) });

/**
 * Fetch a picture into the editor's cache without drawing it (#5147), at the one of its `widths` that fills `need`
 * pixels (#5652): a design's stage warms the first screen of each of its pages, so another page chosen is drawn from the
 * cache at once. It asks as a gallery card does, so the pictures on show go ahead of it, and one asked for to be drawn
 * meanwhile moves up and is fetched once. Nothing is asked when one wide enough is kept already. The returned function
 * lets go of the ask: one not yet sent is never sent, and one sent is let finish and kept.
 */
export function prefetchCatalogueImage(widths: readonly PictureWidth[], need: number): () => void {
  const { sha256 } = pickWidth(widths, need, covers.has);
  if (covers.has(sha256)) return () => undefined;
  return covers.ask(sha256, () => undefined, 'gallery');
}

/** A card showing the whole page needs the bytes to draw a small bitmap `need` pixels wide, from the one of the
 * picture's `widths` that fills it. Share the stage's cache and any request already in flight, so a page the editor
 * holds wide enough isn't downloaded a second time. `draw` is told how wide the picture it gets is. */
export function requestCataloguePicture(
  widths: readonly PictureWidth[],
  need: number,
  draw: (picture: Blob, width: number) => void
): () => void {
  const { sha256, width } = pickWidth(widths, need, covers.has);
  const kept = covers.take(sha256);
  if (kept) {
    draw(kept, width);
    return () => undefined;
  }
  return covers.ask(
    sha256,
    (answer) => {
      if (answer.state === 'ready') draw(answer.blob, width);
    },
    'open'
  );
}

/** A picture being drawn: what of it is on show, and what is on its way. */
interface Drawing {
  /** The width drawn, or on its way to be, and whether it was asked for or answered. */
  width: PictureWidth | null;
  asked: boolean;
  /** The width on show, once one is. */
  shown: PictureWidth | null;
  cancel?: () => void;
  /** The URL on show, and the one its picture was first shown by. */
  url: string | null;
  first: string | null;
  /** URLs a sharper copy took the place of, revoked once the render that shows it is drawn. */
  replaced: string[];
  gone: boolean;
}

/**
 * The catalogue picture published in `widths` (narrowest first, its full size last; null for none), at the width that
 * fills `need` pixels (null before its place is laid out, which draws nothing), drawn and asked for as `active` says
 * (true when not given), at `priority` (a gallery card's unless said), and a way to ask for it again.
 */
export function useCatalogueImage(
  widths: readonly PictureWidth[] | null,
  need: number | null,
  active: boolean | null = true,
  priority: CatalogueImagePriority = 'gallery'
): CatalogueImageState & { retry: () => void } {
  const [held, setHeld] = useState<HeldCatalogueImage | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The picture, whichever of its widths is drawn: its full size's digest. */
  const picture = widths?.[widths.length - 1]?.sha256 ?? null;
  /** The drawing under way, and the picture and attempt it is of. */
  const run = useRef<{ picture: string; attempt: number; now: Drawing } | null>(null);
  const current = run.current && run.current.picture === picture && run.current.attempt === attempt ? run.current.now.width : null;
  const width = widths && need !== null ? nextWidth(widths, need, current, covers.has) : null;
  // Drawn when near the screen, or kept already before the card is placed: that costs main nothing.
  const drawn = !!width && (active === true || (active === null && covers.has(width.sha256)));

  useLayoutEffect(() => {
    if (!picture || !drawn) return;
    const now: Drawing = { width: null, asked: false, shown: null, url: null, first: null, replaced: [], gone: false };
    run.current = { picture, attempt, now };
    return () => {
      now.gone = true;
      now.cancel?.();
      if (run.current?.now === now) run.current = null;
      // Runs once the render for the next ask (or none) is drawn, which no longer shows this URL.
      for (const url of [...now.replaced, now.url]) if (url) URL.revokeObjectURL(url);
      // And it is let go of, so asking for this picture again (A, then B, then A) never shows the revoked URL.
      setHeld((was) => (was?.sha256 === picture && was.attempt === attempt ? null : was));
    };
  }, [picture, attempt, drawn]);

  // The width its place needs: a kept one drawn, else, near the screen, asked for. This is its own step, so a card
  // placed after a kept picture was drawn goes on drawing it, one whose kept picture was let go of before it could be
  // drawn asks once it is near, and a wider copy is asked for while the one drawn stays.
  const sha256 = width?.sha256;
  const pixels = width?.width;
  useLayoutEffect(() => {
    const now = run.current?.now;
    if (!picture || !drawn || !now || !sha256 || pixels === undefined) return;
    const show = (answer: CachedCatalogueImage) => {
      if (now.gone || now.width?.sha256 !== sha256) return;
      // What is drawn stays drawn when its sharper copy can't be had, and is what the next size is chosen from: a place
      // that shrinks then asks for a copy between the two.
      const keep = () => {
        now.width = now.shown;
      };
      if (answer.state !== 'ready') return now.url ? keep() : setHeld({ sha256: picture, attempt, image: answer });
      const url = URL.createObjectURL(answer.blob);
      const draw = () => {
        if (now.url) now.replaced.push(now.url);
        now.url = url;
        now.shown = { sha256, width: pixels };
        now.first ??= url;
        setHeld({ sha256: picture, attempt, image: { state: 'ready', url, first: now.first } });
      };
      if (!now.url) return draw();
      // Decoded before it takes the other's place, so there is no frame without a picture.
      const copy = new Image();
      copy.src = url;
      copy.decode().then(
        () => (now.gone || now.width?.sha256 !== sha256 ? URL.revokeObjectURL(url) : draw()),
        () => {
          URL.revokeObjectURL(url);
          covers.forget(sha256);
          if (now.width?.sha256 === sha256) keep();
        }
      );
    };
    if (now.width?.sha256 !== sha256) {
      now.cancel?.();
      now.cancel = undefined;
      now.width = { sha256, width: pixels };
      const blob = covers.take(sha256);
      now.asked = !!blob;
      // A kept picture is shown in this same commit, before the frame is painted empty.
      if (blob) show({ state: 'ready', blob });
    }
    if (active !== true || now.asked) return;
    now.asked = true;
    now.cancel = covers.ask(sha256, show, priority);
  }, [picture, attempt, drawn, sha256, pixels, active, priority]);

  useLayoutEffect(() => {
    for (const url of run.current?.now.replaced.splice(0) ?? []) URL.revokeObjectURL(url);
  }, [held]);

  const retry = useCallback(() => {
    // Asked again because it couldn't be drawn, or wasn't given: the next answer is read afresh. The one on show is the
    // one that couldn't be drawn, not a wider copy of it on its way.
    const asked = run.current?.now.shown ?? run.current?.now.width;
    if (asked) covers.forget(asked.sha256);
    setAttempt((n) => n + 1);
  }, []);
  // Not laid out or asked for yet (off screen), or let go of: nothing to draw, and nothing that was drawn is kept on screen.
  const shown: CatalogueImageState = picture && !drawn ? { state: 'loading' } : catalogueImageShown(held, picture, attempt);
  useEffect(() => {
    if (shown.state !== 'offline') return;
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, [shown.state, retry]);
  return { ...shown, retry };
}
