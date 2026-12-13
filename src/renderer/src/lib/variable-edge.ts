/**
 * An edge handle on the canvas (shared/part-variables.ts): one side of a part's box that a code component binds to one
 * of its part variables, dragged across to set it (how far a panel rises over a photograph, how wide a rail is). The
 * component's CSS may turn the value into the side's place however it likes (a `calc()`, a site style), and a
 * placement's own styles may pin it, so nothing here assumes how far a value moves it: the page tries values and says
 * where the side stands at each (the bridge's tryHandleEdge), without painting them, and a drag goes to the tried value
 * whose side is nearest the pointer, trying the values between as it closes in. Plain functions, tested without a
 * renderer: which side is dragged, the values a variable takes, which to try, which one a pointer reaches, the keyboard's
 * steps and the readout.
 */
import type { EdgeHandle, HandleEdge, PartVariable } from '@shared/types';
import { snapVariable, variableStep } from '@shared/part-variables';
import type { FrameHandlePart, FrameRect } from './payload';

/**
 * The side of the box a handle drags as the page shows it, the axis a drag of it goes along, and the way along that
 * axis (1 down or right, -1 up or left) that makes the value larger. Left and right are declared as a left-to-right
 * page shows them, and mirrored on a part whose text runs right to left.
 */
export function shownSide(h: Pick<EdgeHandle, 'edge' | 'grows'>, rtl: boolean): { side: HandleEdge; axis: 'x' | 'y'; grows: 1 | -1 } {
  const mirror = (s: string) => (rtl ? (s === 'left' ? 'right' : s === 'right' ? 'left' : s) : s);
  const side = mirror(h.edge) as HandleEdge;
  const grows = mirror(h.grows);
  return { side, axis: side === 'top' || side === 'bottom' ? 'y' : 'x', grows: grows === 'down' || grows === 'right' ? 1 : -1 };
}

/** Where a side of `box` stands along its axis, in the box's own pixels. */
export function sideAt(box: FrameRect, side: HandleEdge): number {
  if (side === 'top') return box.y;
  if (side === 'bottom') return box.y + box.height;
  if (side === 'left') return box.x;
  return box.x + box.width;
}

/** The part whose side a handle drags, as the page measured it: null where it is not shown, or drawn distorted. */
export function edgeMeasured(h: Pick<EdgeHandle, 'part' | 'edgePart'>, parts: Record<string, FrameHandlePart>): FrameHandlePart | null {
  const id = h.edgePart ?? h.part;
  const p = Object.hasOwn(parts, id) ? parts[id] : undefined;
  return p && !p.distorted && p.box.width >= 0 && p.box.height >= 0 ? p : null;
}

/**
 * How many steps a variable's values span: its values are `min` and each of these steps on, the last at or under `max`.
 * None for one whose steps are too many to count exactly (a step a trillionth of its range): no handle can reach them.
 */
export function edgeSteps(spec: Pick<PartVariable, 'min' | 'max' | 'step'>): number {
  const step = variableStep(spec);
  const span = (spec.max - spec.min) / step;
  if (!Number.isFinite(span) || span > 2 ** 40) return 0;
  const n = Math.max(0, Math.floor(span + 1e-9));
  // A max a hair under a step is not that step: the value snaps back to the one before it.
  return n > 0 && snapVariable(spec, spec.min + n * step) < spec.min + (n - 0.5) * step ? n - 1 : n;
}

/** The variable's `k`th value from its lowest, on its steps. */
export const edgeValueAt = (spec: Pick<PartVariable, 'min' | 'max' | 'step'>, k: number): number =>
  snapVariable(spec, spec.min + Math.max(0, Math.min(edgeSteps(spec), k)) * variableStep(spec));

/** Which of the variable's values `value` is, counted from its lowest (the nearest, for one off its steps). */
export const edgeIndexOf = (spec: Pick<PartVariable, 'min' | 'max' | 'step'>, value: number): number =>
  Math.max(0, Math.min(edgeSteps(spec), Math.round((value - spec.min) / variableStep(spec))));

/**
 * What a side's place is tried at first, while a handle is only drawn: the value shown, its neighbours either side and
 * the two ends. Where none of them moves the side, nothing a drag could reach would: the handle is not drawn.
 */
export function firstTries(spec: PartVariable, value: number): number[] {
  const k = edgeIndexOf(spec, value);
  return [...new Set([value, ...[k - 1, k + 1, 0, edgeSteps(spec)].map((i) => edgeValueAt(spec, i))])];
}

/** Values spread across the whole range, `n` gaps apart, and every preset: what a drag tries as it begins. */
export function spreadTries(spec: PartVariable, n = 16): number[] {
  const steps = edgeSteps(spec);
  const out = new Set<number>();
  for (let i = 0; i <= n; i++) out.add(edgeValueAt(spec, Math.round((i * steps) / n)));
  for (const p of spec.presets ?? []) out.add(snapVariable(spec, p.value));
  return [...out];
}

/**
 * Where the page says a side stands for each value tried, as how far it is from where it stands for the value shown
 * when they were tried (along its axis, in frame pixels), so a page scrolled since reads them the same; null where the
 * part was not shown or drawn distorted at that value.
 */
export type EdgeSamples = Map<number, number | null>;

/** Whether any value tried moves the side at all (by more than a rounding of the page's pixels). */
export function edgeMoves(samples: EdgeSamples): boolean {
  const at = [...samples.values()].filter((d): d is number => d !== null);
  return at.length > 1 && Math.max(...at) - Math.min(...at) > 0.25;
}

/**
 * The value tried whose side stands nearest `target` (an offset from where the value shown puts it): of two as near,
 * `current`, then the one nearest it in value, so a drag into a stretch where the side holds still (a clamp, a step of a
 * site style) keeps the value nearest where it was rather than leaping to the far end. Null where none was measured.
 */
export function nearestEdgeValue(samples: EdgeSamples, target: number, current: number): number | null {
  const near = [...samples].filter((e): e is [number, number] => e[1] !== null).map(([v, d]) => [v, Math.abs(d - target)] as const);
  if (!near.length) return null;
  const least = Math.min(...near.map(([, g]) => g));
  const ties = near.filter(([, g]) => g <= least + 0.25).map(([v]) => v);
  // Of two as near `current`, the lower: the same answer whatever order the page answered in.
  const nearer = (a: number, b: number) => Math.abs(b - current) - Math.abs(a - current) || b - a;
  return ties.includes(current) ? current : ties.reduce((a, b) => (nearer(a, b) < 0 ? b : a));
}

/**
 * The values to try next as a drag closes in on `target`, at most `max`, spread evenly over the stretches it could lie
 * in: between `best` (the nearest tried) and the tried values either side of it, and between each two measured values
 * whose sides stand either side of the target, the nearest few of those first. The second matters where a drag begins
 * on a stretch where the side holds still (a clamp, a step of a rounded value): every value near it puts the side in the
 * same place, and the value that moves it on lies past the stretch. Once `best` stands within half a pixel of the
 * target, the values toward `current` (the value a drag started on) until the one beside it is tried, so a drag onto
 * such a stretch keeps the value it begins at, not the one it happened to try. None once every value in those stretches
 * has been tried.
 */
export function closerTries(spec: PartVariable, samples: EdgeSamples, best: number, target: number, max = 8, current?: number): number[] {
  const at = samples.get(best);
  if (at === undefined || at === null) return [];
  const k = edgeIndexOf(spec, best);
  const tried = new Set([...samples.keys()].map((v) => edgeIndexOf(spec, v)));
  const triedList = [...tried].sort((a, b) => a - b);
  const spans: Array<[number, number]> = [];
  if (Math.abs(at - target) <= 0.5) {
    if (current === undefined || current === best || !samples.has(current)) return [];
    const kc = edgeIndexOf(spec, current);
    const toward = kc < k ? triedList.filter((i) => i < k && i >= kc).pop() : triedList.find((i) => i > k && i <= kc);
    if (toward === undefined) return [];
    // The value beside it toward `current` (where the side moves on there, the stretch begins at `best`) and the one
    // halfway to the nearest tried there, to find its beginning in a few asks where the stretch is long.
    const next = toward < k ? k - 1 : k + 1;
    if (next === toward) return [];
    return [...new Set([next, Math.round((k + toward) / 2)])].filter((i) => !tried.has(i)).map((i) => edgeValueAt(spec, i));
  } else {
    const below = triedList.filter((i) => i < k).pop() ?? -1;
    const above = triedList.find((i) => i > k) ?? edgeSteps(spec) + 1;
    spans.push([below, k], [k, above]);
    const measured = [...samples]
      .filter((e): e is [number, number] => e[1] !== null)
      .map(([v, d]) => [edgeIndexOf(spec, v), d] as const)
      .sort((a, b) => a[0] - b[0]);
    const brackets: Array<[number, number]> = [];
    for (let i = 1; i < measured.length; i++) {
      const [[i0, d0], [i1, d1]] = [measured[i - 1], measured[i]];
      if ((d0 - target) * (d1 - target) < 0) brackets.push([i0, i1]);
    }
    const far = ([a, b]: [number, number]) => (k < a ? a - k : k > b ? k - b : 0);
    spans.push(...brackets.sort((p, q) => far(p) - far(q)).slice(0, 3));
  }
  const once = [...new Map(spans.map((sp) => [sp.join(), sp])).values()];
  // Each stretch's untried values, the stretches with any left sharing `max` between them, picked by their place among
  // the stretch's values (never listing them: a variable may take millions).
  const open = once.map(([a, b]) => ({ a, b, left: b - a - 1 - triedList.filter((i) => i > a && i < b).length })).filter((o) => o.left > 0);
  const picked = new Set<number>();
  for (const { a, b } of open) {
    const m = b - a - 1;
    const take = Math.min(m, Math.max(1, Math.floor(max / open.length)));
    for (let j = 0; j < take; j++) {
      const i = a + 1 + Math.round(((j + 0.5) * m) / take - 0.5);
      if (!tried.has(i)) picked.add(i);
    }
    // Every pick already tried (a stretch whose untried values sit between them): the nearest untried to its middle.
    if (![...picked].some((i) => i > a && i < b)) {
      const mid = Math.round((a + b) / 2);
      for (let d = 0; d <= m; d++) {
        const i = [mid - d, mid + d].find((x) => x > a && x < b && !tried.has(x));
        if (i !== undefined) {
          picked.add(i);
          break;
        }
      }
    }
  }
  return [...picked].slice(0, max).map((i) => edgeValueAt(spec, i));
}

/**
 * The value `times` steps from `from` in `way` (1 larger), within the variable's bounds, or its lowest or highest value
 * for `times` Infinity: what the keyboard steps an edge to, by value, wherever the page then puts the side.
 */
export function stepEdgeValue(spec: PartVariable, from: number, way: 1 | -1, times: number): number {
  if (times === Infinity) return edgeValueAt(spec, way > 0 ? edgeSteps(spec) : 0);
  return edgeValueAt(spec, edgeIndexOf(spec, from) + way * times);
}

/** The readout for a value: the number, and the preset it is ("24, Deep"). */
export function edgeText(value: number, spec: PartVariable): string {
  const preset = spec.presets?.find((p) => Math.abs(p.value - value) < 1e-9);
  return `${value}${preset ? `, ${preset.label}` : ''}`;
}
