// ---------------------------------------------------------------------------
// Jumping to a point of a container's scroll motion (#5056)
// ---------------------------------------------------------------------------

import { bridge } from './state.js';
import { findAll, rectOf, sameDesc, send } from './dom.js';
import { reducedMotion } from './replay.js';
import { endScrolling, giveWay, stopShowing } from './scroll-to.js';

//
// The Inspector's Start, Midpoint and End scroll the page, in Preview, to where the selected container's scroll motion
// (a rise, a slide, a fade or a scale: generator/scroll-motion.ts) starts, is half done or has ended, then say what the
// page's own CSS shows there. Where that is comes from the browser: the view timeline the motion runs on and the part
// of it its range takes, so the container's shift and the motion itself never skew it, and the site's scroll padding
// counts as the site counts it. Only the page's own scroller is moved, once and at once. Nothing is put on the page:
// the jump is a scroll, and the motion is the site's own. Anything that changes what the page shows or is about
// (another jump, selection, mode, page or revision, a scroll the editor asks for, the visitor going somewhere else on it
// or reaching for it) lets go of a jump still on its way, which then moves nothing and says nothing.

/** How far through the motion each point is. */
const POINTS = { start: 0, midpoint: 0.5, end: 1 };
/** The keyframes a scroll motion plays (generator/scroll-motion.ts, SCROLL_MOTION_KEYFRAMES). */
const MOTIONS = new Set(['so-scroll-rise', 'so-scroll-slide', 'so-scroll-fade', 'so-scroll-scale']);
/** Within this many pixels, the page is where the jump asked it to be. */
const NEAR = 1;
/** The visitor reaching for the page (a wheel, a touch, a press, a key): it is theirs from then on. */
const VISITOR_INPUT = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

/** The jump on its way, or null: its request, what it was about, and the history entry the page was on when asked. */
let jump = null;

/**
 * The page's history entry: a link, a #section or Back makes another, while a site keeping its #fragment in step with
 * the scroll (as the jump's own scroll can make it) rewrites the one it is on, which is no move. By the address where
 * the browser can't say.
 */
const entryNow = () => window.navigation?.currentEntry?.key ?? location.href;

/** Lets go of the jump on its way: it moves nothing and says nothing from here on. */
export function stopScrollMotionPreview() {
  jump = null;
}

const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));
/** Two frames: the page has drawn what it was asked to, and its scroll-driven animations have sampled it. */
const settle = async () => {
  await frame();
  await frame();
};

/** A length the timeline gives in pixels, or NaN. */
const px = (v) => (v && v.unit === 'px' && Number.isFinite(v.value) ? v.value : NaN);
/** A time a progress-based animation gives as a share of its timeline, in percent, or NaN. */
const percent = (v) => (v && v.unit === 'percent' && Number.isFinite(v.value) ? v.value : NaN);

/** The scroll motion `el` runs on the page's own scroller now, or null. Only a page that scrolls down (a horizontal writing
 *  mode) is jumped through: its block axis is the scroll the jump moves. */
function motionOf(el) {
  if (!getComputedStyle(document.scrollingElement).writingMode.startsWith('horizontal')) return null;
  const a = el.getAnimations().find((x) => MOTIONS.has(x.animationName));
  const tl = a?.timeline;
  if (!a || !tl || tl.subject !== el || tl.source !== document.scrollingElement) return null;
  return a;
}

/**
 * Where on the page's scroll the motion `a` is `share` of the way through: its timeline's span (its cover range), and
 * the part of it the motion's range takes, as the browser resolved them. Null when the browser gives no such span.
 */
function offsetAt(a, share) {
  const from = px(a.timeline.startOffset);
  const to = px(a.timeline.endOffset);
  const start = percent(a.startTime);
  const length = percent(a.effect.getComputedTiming().activeDuration);
  if (![from, to, start, length].every(Number.isFinite) || to <= from || length <= 0) return null;
  return { at: from + ((to - from) * (start + share * length)) / 100, end: from + ((to - from) * (start + length)) / 100 };
}

/** How far the motion has gone, from 0 (where it starts: away from its place) to 1 (in its place). */
function progressOf(a, end) {
  const p = a.effect.getComputedTiming().progress;
  if (typeof p === 'number') return p;
  // Past its range it holds no fill of its own: it sits where the author put it once its end is passed.
  return scrollY >= end - NEAR ? 1 : 0;
}

/**
 * Where `el` rests, its scroll motion left out: the box `box` (as measured now, its motion's shift included) moved back
 * by what the motion adds at this point of it. The site's motion is linear and adds to the container's own placement
 * (generator/scroll-motion.ts), so its share of the way and the distance the page's CSS gives it say how far it is from
 * its place. For the canvas's mark of a jump (canvas/MotionMark.tsx): measured only, nothing is put on the page. Null when
 * no scroll motion of it plays here.
 */
export function motionRestBox(el, box) {
  const a = el.getAnimations().find((x) => MOTIONS.has(x.animationName));
  if (!a || !box) return null;
  const t = a.effect.getComputedTiming().progress;
  // Past its range it holds no fill: it sits in its place.
  const left = 1 - (typeof t === 'number' ? Math.min(1, Math.max(0, t)) : 1);
  const cs = getComputedStyle(el);
  const length = (name) => {
    const v = parseFloat(cs.getPropertyValue(name));
    return Number.isFinite(v) ? v : 0;
  };
  switch (a.animationName) {
    case 'so-scroll-rise':
      return { ...box, y: box.y - length('--so-rise-distance') * left };
    case 'so-scroll-slide':
      return { ...box, x: box.x - length('--so-slide-shift') * left };
    case 'so-scroll-scale': {
      // Grown about its transform origin, in its own unscaled pixels.
      const s = 1 - (1 - 0.92) * left;
      const [ox, oy] = cs.transformOrigin.split(' ').map((v) => parseFloat(v) || 0);
      return { x: box.x - ox * (1 - s), y: box.y - oy * (1 - s), width: box.width / s, height: box.height / s };
    }
    default:
      return { ...box };
  }
}

/** The answered jump's scroll position, while the page stays there: a scroll away from it lets go of what it said. */
let shownAt = null;

/**
 * Scrolls the page to `point` (start, midpoint or end) of the scroll motion of the container `desc` names, and answers request
 * `id` with what shows there: `reached`, or `clamped` when the page can't scroll that far and shows as near as it gets
 * (each with its `progress` through the motion, and whether the container is laid out right to left, `rtl`), `moved` when the page didn't stay where it was put (it snaps its scroll),
 * `focus` when it holds still while part of it has the keyboard's focus, `reduced` when the canvas asks for reduced
 * motion, and `unavailable` when no motion of it shows on the page's scroller.
 */
export async function startScrollMotionPreview(id, desc, point) {
  const share = POINTS[point];
  shownAt = null;
  const run = { id, desc, entry: entryNow() };
  jump = run;
  const live = () => jump === run && bridge.mode === 'preview' && sameDesc(run.desc, bridge.selected) && entryNow() === run.entry;
  const answer = (result) => {
    if (!live()) return;
    jump = null;
    shownAt = result.progress === undefined ? null : scrollY;
    send('scrollMotionPreviewResult', { id, point, ...result });
  };
  // The page takes Preview, and its motion its timeline, before anything is measured.
  await settle();
  if (!live()) return;
  if (reducedMotion?.matches) return answer({ status: 'reduced' });
  const el = findAll(desc).find((e) => rectOf(e));
  if (!el) return answer({ status: 'unavailable' });
  // Held still while it (or the card link around it) has the keyboard's focus, as the site holds it.
  if (el.matches(':focus-within') || el.closest('a')?.matches(':focus-within')) return answer({ status: 'focus' });
  const a = motionOf(el);
  const place = a && offsetAt(a, share);
  if (!place) return answer({ status: 'unavailable' });
  const root = document.scrollingElement;
  // The jump has the last word over a scroll of the editor's still on its way: a selection shown, a place restored.
  stopShowing();
  giveWay();
  endScrolling();
  // Where the point is, measured again once the page is there: what scrolling brings into view (an image loading, a
  // section laid out late) can move everything below it, and the container with it. A few passes at most.
  let target = place;
  let to = 0;
  for (let pass = 0; pass < 4; pass++) {
    const most = Math.max(0, root.scrollHeight - root.clientHeight);
    to = Math.min(most, Math.max(0, target.at));
    // Not the site's smooth scrolling, if it has any: the jump lands before its motion is sampled.
    window.scrollTo({ top: to, behavior: 'instant' });
    await settle();
    if (!live()) return;
    // The same motion, at the same place: one the page started afresh, or a page that moved on, is measured no more.
    if (motionOf(el) !== a) return answer({ status: 'unavailable' });
    const again = offsetAt(a, share);
    if (!again) return answer({ status: 'unavailable' });
    const settled = Math.abs(again.at - target.at) <= NEAR;
    target = again;
    if (settled) break;
  }
  const progress = Math.min(1, Math.max(0, progressOf(a, target.end)));
  // The direction the site's CSS mirrors a slide by (`:dir(rtl)`), not the computed `direction` a rule may set.
  const rtl = el.matches(':dir(rtl)');
  if (Math.abs(scrollY - to) > NEAR) return answer({ status: 'moved', progress, rtl });
  if (Math.abs(to - target.at) > NEAR) return answer({ status: 'clamped', progress, rtl });
  // Where the page is, the motion has gone as far as the point asks: else the page isn't showing that point.
  answer({ status: Math.abs(progress - share) <= 0.05 ? 'reached' : 'moved', progress, rtl });
}

/** Adds this module's listeners. Run once, at startup (bridge.client.js). */
export function installScrollMotionPreview() {
  // A page left (or kept for Back) has no jump on its way when it comes back.
  window.addEventListener('pagehide', stopScrollMotionPreview);
  // Nor does one the visitor reaches for meanwhile: where they take it (a link to the #section already in the address
  // included) is not undone.
  for (const type of VISITOR_INPUT) window.addEventListener(type, stopScrollMotionPreview, { capture: true, passive: true });
  // Once the page is scrolled away from where a jump left it, by the visitor or anything else, what the jump said (and
  // the mark the canvas drew for it) is about a place the page has left.
  window.addEventListener(
    'scroll',
    () => {
      if (shownAt === null || Math.abs(scrollY - shownAt) <= NEAR) return;
      shownAt = null;
      send('scrollMotionPreviewLeft', {});
    },
    { passive: true }
  );
}
