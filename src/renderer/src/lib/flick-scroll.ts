import { CAPTURE_VIEWPORTS } from '@catalogue/content';
import { pictureWidths, type KitCoverPage } from '@catalogue/kit-covers';

/** The full desktop render of the page on the card, in each width it is published in. Skip pages with barely anything below the fold. */
export function flickPicture(page: KitCoverPage) {
  const full = page.full?.desktop;
  const widths = full && pictureWidths(full);
  if (!widths) return null;
  // The card is a 16:10 desktop screen, even if its cover was captured at a different density.
  const { width, height } = CAPTURE_VIEWPORTS.desktop;
  const screens = (full.height * width) / (full.width * height);
  return screens > 1.06 ? { widths, screens } : null;
}

/**
 * A phone-like browse through a page, in screen heights. Each stroke accelerates under the finger then coasts
 * to a stop. Vary the reach and the time spent reading a little, but keep the rhythm repeatable on every visit.
 */
const STROKES = [
  { reach: 1, rest: 340 },
  { reach: 0.91, rest: 380 },
  { reach: 1.05, rest: 360 },
  { reach: 0.96, rest: 390 }
];

/**
 * `pixels`, once the page is drawn: its height in CSS pixels and the screen's pixel ratio. The page then moves in
 * pixels, and every place it rests on falls on a whole device pixel, so it rests as sharp as the cover under it.
 */
export function flickScroll(screens: number, pixels?: { height: number; ratio: number }) {
  const travel = screens - 1;
  // Distribute the distance across overlapping screens. Even a page just over a whole number of screens gets
  // a proper last stroke, with the footer exactly at the bottom of the frame.
  const strokes = Array.from({ length: Math.ceil(travel / 0.9) }, (_, i) => STROKES[i % STROKES.length]);
  const total = strokes.reduce((sum, s) => sum + s.reach, 0);
  const stops: { time: number; position: number; easing: string }[] = [];
  let time = 0;
  let reached = 0;
  for (const stroke of strokes) {
    stops.push({ time, position: reached / total, easing: 'cubic-bezier(0.22, 0, 0.13, 1)' });
    reached += stroke.reach;
    time += 460 + 500 * ((travel * stroke.reach) / total);
    stops.push({ time, position: reached / total, easing: 'linear' });
    time += reached === total ? 1500 : stroke.rest;
  }
  // A single sweep home, then time to read the top again before the next pass.
  stops.push({ time, position: 1, easing: 'cubic-bezier(0.46, 0, 0.22, 1)' });
  time += 720 + 340 * Math.sqrt(travel);
  stops.push({ time, position: 0, easing: 'linear' });
  const duration = time + 1400;
  stops.push({ time: duration, position: 0, easing: 'linear' });
  // The thumb's transform is relative to its own height, as the page's is without `pixels`.
  const frames = (distance: number, unit = '%', snap = (v: number) => v) =>
    stops.map(({ time, position, easing }) => ({
      offset: time / duration,
      transform: `translateY(${snap(position * distance)}${unit})`,
      easing
    }));
  const page = pixels
    ? frames((-pixels.height * travel) / screens, 'px', (v) => Math.round(v * pixels.ratio) / pixels.ratio || 0)
    : frames((-100 * travel) / screens);
  return { duration, page, thumb: frames(100 * travel) };
}
