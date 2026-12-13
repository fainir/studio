/**
 * What a picker shows for one of the catalogue's covers (#5062), apart from the hook that asks for it
 * (catalogue-image.ts), so it imports nothing of the editor's store.
 */

import { pickWidth, type PictureWidth } from '@catalogue/kit-covers';

/**
 * A picture as a picker draws it. `first` is the URL it was first drawn from: a sharper copy of it (#5652) takes its
 * place under a `url` of its own, already decoded, and is the same picture still.
 */
export type CatalogueImageState =
  | { state: 'loading' }
  | { state: 'ready'; url: string; first: string }
  | { state: 'offline'; reason: string }
  | { state: 'failed'; reason: string };

/**
 * The width to draw where `need` pixels are to be filled, when `current` is the one drawn or on its way (null for none):
 * that one while it is wide enough, so a place that shrinks never asks for a smaller copy of what it has; else the one
 * pickWidth gives, which takes a wider one `held` already over fetching.
 */
export function nextWidth(
  widths: readonly PictureWidth[],
  need: number,
  current: PictureWidth | null,
  held: (sha256: string) => boolean
): PictureWidth {
  return current && current.width >= need ? current : pickWidth(widths, need, held);
}

/**
 * The device pixels a picture `shape.width` by `shape.height` fills across a box of `width` by `height` CSS pixels: the
 * box's width, or more where the box is taller than the picture's shape, which is then drawn to the box's height and cut
 * at its sides (`object-fit: cover`). `height` null for a box as tall as the picture.
 */
function pixelsAcross(width: number, height: number | null, shape: { width: number; height: number }, dpr: number): number {
  return Math.round(Math.max(width, height === null ? 0 : (height * shape.width) / shape.height) * dpr);
}

/**
 * The one of `widths` (narrowest first) that fills a `box` laid out in CSS pixels on a display of `dpr`: both ways for a
 * picture of the shape `fills`, across alone without one. A box is measured in whole pixels, each side rounded on its
 * own, so it counts as a pixel smaller each way: one a fraction past a width never asks for the next. The stage and what
 * it fetches ahead (useWarmCovers) both choose here, so a cover fetched ahead is the one then drawn.
 */
export function fillingWidth(
  widths: readonly PictureWidth[],
  box: { width: number; height: number },
  dpr: number,
  fills?: { width: number; height: number }
): PictureWidth {
  return pickWidth(widths, pixelsAcross(box.width - 1, fills ? box.height - 1 : null, fills ?? box, dpr));
}

/** An answer, held with the ask it answers: the picture, by its full size's digest, and which attempt at it. */
export interface HeldCatalogueImage {
  sha256: string;
  attempt: number;
  image: CatalogueImageState;
}

/**
 * What a picker shows for `sha256` at `attempt`: the answer held only when it answers exactly that ask, else `loading`.
 * A retry is a new ask, so the render that starts it already drops the old picture's URL, before the old ask's cleanup
 * revokes it: a URL is never revoked while it is still drawn.
 */
export function catalogueImageShown(held: HeldCatalogueImage | null, sha256: string | null, attempt: number): CatalogueImageState {
  if (!sha256) return { state: 'failed', reason: 'The theme catalog lists no picture for this.' };
  return held && held.sha256 === sha256 && held.attempt === attempt ? held.image : { state: 'loading' };
}
