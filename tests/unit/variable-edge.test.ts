import { describe, expect, it } from 'vitest';
import type { ComponentDefinition, EdgeHandle, InstanceNode, PartVariable } from '@shared/types';
import {
  closerTries,
  edgeIndexOf,
  edgeMeasured,
  edgeMoves,
  edgeSteps,
  edgeText,
  edgeValueAt,
  firstTries,
  nearestEdgeValue,
  shownSide,
  sideAt,
  spreadTries,
  stepEdgeValue,
  type EdgeSamples
} from '../../src/renderer/src/lib/variable-edge';
import { handlesMeasure, planVariableHandle, selectedHandles } from '../../src/renderer/src/lib/variable-split';
import { triedRects } from '../../src/renderer/src/lib/payload';

/** How far a panel rises over the picture below it, in halves of a site style. */
const RISE: PartVariable = {
  css: '--hero-rise',
  kind: 'number',
  label: 'Panel overlap',
  min: -2,
  max: 6,
  step: 0.5,
  default: 0,
  presets: [
    { value: 3, label: 'Deep' },
    { value: -2, label: 'Tucked' }
  ]
};
const EDGE: EdgeHandle = { kind: 'edge', label: 'Panel overlap', part: 'content', variable: 'panelRise', edge: 'top', grows: 'up' };

describe('the side an edge drags, and which way it grows', () => {
  it('reads a top or bottom side up and down, and a drag the way it grows as larger', () => {
    expect(shownSide(EDGE, false)).toEqual({ side: 'top', axis: 'y', grows: -1 });
    expect(shownSide({ edge: 'bottom', grows: 'down' }, true)).toEqual({ side: 'bottom', axis: 'y', grows: 1 });
    // The way it grows is the declaration's, whichever side: a stepped picture deepens as its top goes down.
    expect(shownSide({ edge: 'top', grows: 'down' }, false)).toEqual({ side: 'top', axis: 'y', grows: 1 });
    expect(shownSide({ edge: 'bottom', grows: 'up' }, false)).toEqual({ side: 'bottom', axis: 'y', grows: -1 });
  });

  it('mirrors a left or right side, and its way, on a part whose text runs right to left', () => {
    expect(shownSide({ edge: 'right', grows: 'right' }, false)).toEqual({ side: 'right', axis: 'x', grows: 1 });
    expect(shownSide({ edge: 'right', grows: 'right' }, true)).toEqual({ side: 'left', axis: 'x', grows: -1 });
    expect(shownSide({ edge: 'left', grows: 'right' }, true)).toEqual({ side: 'right', axis: 'x', grows: -1 });
    expect(shownSide({ edge: 'left', grows: 'left' }, true)).toEqual({ side: 'right', axis: 'x', grows: 1 });
    expect(shownSide({ edge: 'left', grows: 'left' }, false)).toEqual({ side: 'left', axis: 'x', grows: -1 });
  });

  it('measures the side on the part it drags, its own or another, and draws none for one not shown or distorted', () => {
    const box = { x: 10, y: 20, width: 300, height: 100 };
    expect([sideAt(box, 'top'), sideAt(box, 'bottom'), sideAt(box, 'left'), sideAt(box, 'right')]).toEqual([20, 120, 10, 310]);
    const parts = { content: { box, rtl: false }, rail: { box, rtl: true, distorted: true as const } };
    expect(edgeMeasured(EDGE, parts)).toBe(parts.content);
    expect(edgeMeasured({ ...EDGE, part: 'row', edgePart: 'content' }, parts)).toBe(parts.content);
    expect(edgeMeasured({ ...EDGE, edgePart: 'rail' }, parts)).toBeNull();
    expect(edgeMeasured({ ...EDGE, edgePart: 'gone' }, parts)).toBeNull();
  });
});

describe('the values an edge takes, and what the page is asked about them', () => {
  it('counts the variable’s own steps, fractional ones and a max off them included', () => {
    expect(edgeSteps(RISE)).toBe(16);
    expect([edgeValueAt(RISE, 0), edgeValueAt(RISE, 5), edgeValueAt(RISE, 16), edgeValueAt(RISE, 99)]).toEqual([-2, 0.5, 6, 6]);
    expect(edgeIndexOf(RISE, 0.5)).toBe(5);
    const thirds = { min: 0, max: 10, step: 3 };
    expect(edgeSteps(thirds)).toBe(3);
    expect(edgeValueAt(thirds, 3)).toBe(9);
    // A max a hair under a step ends on the step before it, as the variable snaps it.
    const hair = { min: 0, max: 0.99999999995, step: 0.1 };
    expect(edgeSteps(hair)).toBe(9);
    expect(edgeValueAt(hair, edgeSteps(hair))).toBe(0.9);
    expect(edgeIndexOf(RISE, 0.74)).toBe(5);
    // Steps too many to count exactly: none, at once, rather than a count that never settles.
    expect(edgeSteps({ min: 0, max: 100, step: 1e-307 })).toBe(0);
    expect(edgeSteps({ min: 0, max: 1e-21, step: 1e-40 })).toBe(0);
    expect(edgeSteps({ min: 0, max: 100, step: 1e-7 })).toBe(1e9);
    const tenths = { min: 0, max: 1, step: 0.1 };
    expect(Array.from({ length: edgeSteps(tenths) + 1 }, (_, k) => edgeValueAt(tenths, k))).toEqual([
      0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1
    ]);
  });

  it('first asks about the value shown, its neighbours and the two ends; a drag then spreads over the range and its presets', () => {
    expect(firstTries(RISE, 0)).toEqual([0, -0.5, 0.5, -2, 6]);
    expect(firstTries(RISE, 6)).toEqual([6, 5.5, -2]);
    const spread = spreadTries(RISE, 4);
    expect(spread).toEqual([-2, 0, 2, 4, 6, 3]);
    // A wide range is spread, not listed.
    expect(spreadTries({ ...RISE, min: 0, max: 400, step: 0.5, presets: undefined })).toHaveLength(17);
  });

  it('says whether any value tried moves the side', () => {
    expect(edgeMoves(new Map([[0, 0]]))).toBe(false);
    expect(
      edgeMoves(
        new Map<number, number | null>([
          [0, 0],
          [1, 0.1],
          [2, null]
        ])
      )
    ).toBe(false);
    expect(
      edgeMoves(
        new Map([
          [0, 0],
          [1, -24]
        ])
      )
    ).toBe(true);
  });
});

/**
 * A drag closing in on `target` (an offset from where `from` puts the side), as SpacingHandles drives it: the first
 * tries, the drag's spread, then closer tries until none are left. `side` is where the page puts the side for a value.
 */
function closeIn(spec: PartVariable, side: (v: number) => number | null, from: number, target: number) {
  const samples: EdgeSamples = new Map();
  const ask = (values: number[]) => {
    const at = side(from)!;
    for (const v of [from, ...values]) if (!samples.has(v)) samples.set(v, side(v) === null ? null : side(v)! - at);
  };
  ask(firstTries(spec, from));
  ask(spreadTries(spec));
  let v = nearestEdgeValue(samples, target, from)!;
  let rounds = 0;
  for (; rounds < 30; rounds++) {
    const more = closerTries(spec, samples, v, target, 8, from);
    if (!more.length) break;
    ask(more);
    v = nearestEdgeValue(samples, target, from)!;
  }
  return { v, asked: samples.size, rounds };
}

/** The best any value does: how near the side gets to `target`. */
function bestGap(spec: PartVariable, side: (v: number) => number | null, from: number, target: number): number {
  let best = Infinity;
  for (let k = 0; k <= edgeSteps(spec); k++) {
    const at = side(edgeValueAt(spec, k));
    if (at !== null) best = Math.min(best, Math.abs(at - side(from)! - target));
  }
  return best;
}

describe('a pointer dragging an edge', () => {
  const WIDE: PartVariable = { ...RISE, min: 0, max: 400, step: 0.5, default: 40, presets: undefined };
  const responses: Array<[string, PartVariable, (v: number) => number | null]> = [
    // The top rises 24px a step of a site style: calc(var(--rise) * -1 * var(--so-space-m)).
    ['a site style’s step up the page', RISE, (v) => 400 - 24 * v],
    // A rail as wide as calc(var(--rail) * 1rem) at 16px, from a left edge at 100.
    ['a width in rems', WIDE, (v) => 100 + 16 * v],
    // Held to at least 200px and at most 900px: max(200px, min(900px, calc(var(--rail) * 4px))).
    ['a width held between two bounds', WIDE, (v) => 100 + Math.max(200, Math.min(900, 4 * v))],
    // Rounded to 8px: round(calc(var(--rise) * 5px), 8px).
    ['a place rounded to a grid', WIDE, (v) => 300 + Math.round((5 * v) / 8) * 8],
    // Shown only from 2 up (a part hidden below that).
    ['a part shown only for some values', RISE, (v) => (v < 2 ? null : 500 - 10 * v)]
  ];
  for (const [what, spec, side] of responses) {
    it(`reaches the value whose side is nearest the pointer, asking about few of them: ${what}`, () => {
      const from = side(spec.default) === null ? 3 : spec.default;
      for (const target of [-900, -300, -61, -24, -7, -0.4, 0, 3, 13, 48, 333, 2000]) {
        const { v, asked, rounds } = closeIn(spec, side, from, target);
        const gap = Math.abs(side(v)! - side(from)! - target);
        expect(gap, `${what} at ${target}`).toBeLessThanOrEqual(Math.max(0.5, bestGap(spec, side, from, target)) + 0.25 + 1e-9);
        expect(rounds).toBeLessThan(12);
        expect(asked).toBeLessThan(edgeSteps(spec) > 100 ? 100 : edgeSteps(spec) + 2);
      }
    });
  }

  it('saves the value where a side stops, for a quick drag past it made before the page has said much', () => {
    const held: PartVariable = { ...RISE, min: 0, max: 100, step: 1, default: 10, presets: undefined };
    const side = (v: number) => 500 - 4 * Math.min(v, 30);
    const samples: EdgeSamples = new Map();
    const ask = (values: number[]) => {
      for (const v of [10, ...values]) if (!samples.has(v)) samples.set(v, side(v) - side(10));
    };
    // Only the first tries are known as the pointer goes far up: the far end is the only value tried past the bound.
    ask(firstTries(held, 10));
    expect(nearestEdgeValue(samples, -1000, 10)).toBe(100);
    ask(spreadTries(held));
    const settle = (target: number) => {
      let v = nearestEdgeValue(samples, target, 10)!;
      for (let n = 0; n < 30; n++) {
        const more = closerTries(held, samples, v, target, 8, 10);
        if (!more.length) break;
        ask(more);
        v = nearestEdgeValue(samples, target, 10)!;
      }
      return v;
    };
    expect(settle(-1000)).toBe(30);
    // Aimed at the stop itself: the spread's nearest on it (31) is not where it begins.
    samples.clear();
    ask(firstTries(held, 10));
    ask(spreadTries(held));
    expect(nearestEdgeValue(samples, -80, 10)).toBe(31);
    expect(settle(-80)).toBe(30);
    // A stop the spread meets with one value only (the far end), aimed at exactly: still where it begins.
    const late = (v: number) => 500 - 4 * Math.min(v, 99);
    samples.clear();
    const askLate = (values: number[]) => {
      for (const v of [10, ...values]) if (!samples.has(v)) samples.set(v, late(v) - late(10));
    };
    askLate(firstTries(held, 10));
    askLate(spreadTries(held));
    let w = nearestEdgeValue(samples, late(99) - late(10), 10)!;
    expect(w).toBe(100);
    for (let n = 0; n < 30; n++) {
      const more = closerTries(held, samples, w, late(99) - late(10), 8, 10);
      if (!more.length) break;
      askLate(more);
      w = nearestEdgeValue(samples, late(99) - late(10), 10)!;
    }
    expect(w).toBe(99);
    // A side that keeps moving, met exactly: the value beside it toward the start (and halfway there) once, which moves
    // it, and then nothing more.
    const more = closerTries(held, samples, 25, -60, 8, 10);
    expect(more).toEqual([24, 22]);
    askLate(more);
    expect(nearestEdgeValue(samples, -60, 10)).toBe(25);
    expect(closerTries(held, samples, 25, -60, 8, 10)).toEqual([]);
  });

  it('picks a few values of a variable that takes millions, without listing them', () => {
    const fine: PartVariable = { ...RISE, min: 0, max: 100, step: 0.0000001, default: 0, presets: undefined };
    const samples: EdgeSamples = new Map([
      [0, 0],
      [50, 100],
      [100, 200]
    ]);
    const started = performance.now();
    const more = closerTries(fine, samples, 50, 130);
    expect(performance.now() - started).toBeLessThan(50);
    expect(more.length).toBeGreaterThan(0);
    expect(more.length).toBeLessThanOrEqual(8);
    expect(more.every((v) => v > 0 && v < 100 && v !== 50)).toBe(true);
  });

  it('takes the nearest by the least gap of all, whatever order the page answered in', () => {
    const gaps: EdgeSamples = new Map([
      [10, 0.4],
      [11, 0.2],
      [9, 0.6]
    ]);
    // 10 and 11 are as near as each other (within a quarter pixel); 9 is not, though it is nearer the value it started on.
    expect(nearestEdgeValue(gaps, 0, 0)).toBe(10);
    expect(nearestEdgeValue(gaps, 0, 11)).toBe(11);
    // Two as near the target and as far from the value it started on: the lower, whichever came first.
    const even = (order: number[]) => nearestEdgeValue(new Map(order.map((v) => [v, 0])), 0, 5);
    expect(even([4, 6])).toBe(4);
    expect(even([6, 4])).toBe(4);
  });

  it('keeps the value nearest where it was when the side holds still past a bound, never leaping to the far end', () => {
    const held: PartVariable = { ...RISE, min: 0, max: 100, step: 1, default: 10, presets: undefined };
    // The side stops moving from 30 up.
    const side = (v: number) => 500 - 4 * Math.min(v, 30);
    const { v } = closeIn(held, side, 10, -1000);
    expect(v).toBe(30);
    // Among values that put the side in the same place, the one being dragged keeps its own.
    const flat: EdgeSamples = new Map([
      [3, 0],
      [4, 0.1],
      [5, 0]
    ]);
    expect(nearestEdgeValue(flat, 0, 4)).toBe(4);
    expect(nearestEdgeValue(flat, 0, 9)).toBe(5);
    expect(nearestEdgeValue(new Map([[1, null]]), 0, 1)).toBeNull();
  });

  it('asks about nothing more once the side stands within half a pixel of the pointer, or every value between is known', () => {
    const samples: EdgeSamples = new Map([
      [0, 0],
      [1, -24],
      [2, -48]
    ]);
    expect(closerTries(RISE, samples, 1, -24.4)).toEqual([]);
    expect(closerTries({ ...RISE, step: 1 }, samples, 1, -30)).toEqual([]);
    // Between tried values, spread, never one already asked.
    const wide: EdgeSamples = new Map([
      [0, 0],
      [10, -100],
      [20, -200]
    ]);
    const more = closerTries({ ...RISE, min: 0, max: 20, step: 1 }, wide, 10, -130, 8);
    expect(more).toHaveLength(8);
    expect(more.every((v) => v > 0 && v < 20 && v !== 10)).toBe(true);
  });
});

describe('the keyboard, and the readout', () => {
  it('steps by the variable’s own steps, three for Page Up and Down, to its ends for Home and End', () => {
    expect(stepEdgeValue(RISE, 0, 1, 1)).toBe(0.5);
    expect(stepEdgeValue(RISE, 0, -1, 3)).toBe(-1.5);
    expect(stepEdgeValue(RISE, 5.5, 1, 3)).toBe(6);
    expect(stepEdgeValue(RISE, 1, 1, Infinity)).toBe(6);
    expect(stepEdgeValue(RISE, 1, -1, Infinity)).toBe(-2);
    // The highest value its steps reach, which a max off them is not.
    expect(stepEdgeValue({ ...RISE, min: 0, max: 10, step: 3 }, 6, 1, 5)).toBe(9);
  });

  it('names the value and the preset it is', () => {
    expect(edgeText(3, RISE)).toBe('3, Deep');
    expect(edgeText(2.5, RISE)).toBe('2.5');
    expect(edgeText(-2, RISE)).toBe('-2, Tucked');
  });

  it('reads the boxes the page tried, in the order asked, leaving out a malformed one', () => {
    const box = { x: 1, y: 2, width: 3, height: 4 };
    expect(triedRects([box, null, { x: 'a' }], 3)).toEqual([box, null, null]);
    expect(triedRects([box], 2)).toBeNull();
    expect(triedRects('x', 1)).toBeNull();
  });
});

describe('the edges a selection draws, and what dragging one writes', () => {
  const def = {
    id: 'hero',
    kind: 'code',
    componentId: 'hero.rise',
    parts: {
      root: { nodeId: 'root', label: 'Section' },
      container: { nodeId: 'container', label: 'Container' },
      content: { nodeId: 'content', label: 'Panel', variables: { panelRise: RISE } },
      figure: { nodeId: 'figure', label: 'Picture' }
    },
    handles: [EDGE]
  } as unknown as ComponentDefinition;
  const inst = (overrides: InstanceNode['overrides'] = {}) =>
    ({ id: 'n1', kind: 'instance', definitionId: 'hero', props: {}, overrides }) as unknown as InstanceNode;
  const owner = { kind: 'page' as const, id: 'home' };

  it('writes the variable on its part at the size being edited, from the value showing there', () => {
    expect(planVariableHandle(def, inst(), owner, EDGE, 'base', 'desktop')).toMatchObject({
      key: 'var:panelRise',
      value: 0,
      stored: undefined,
      target: { nodeId: 'n1', partId: 'content', offered: ['var:panelRise'] }
    });
    const set = inst({ content: { base: { 'var:panelRise': 2 }, desktop: { 'var:panelRise': 3 } } as never });
    expect(planVariableHandle(def, set, owner, EDGE, 'base', 'desktop')).toBeNull();
    expect(planVariableHandle(def, set, owner, EDGE, 'desktop', 'desktop')).toMatchObject({ value: 3, stored: 3 });
    expect(planVariableHandle(def, set, owner, EDGE, 'base', 'phone')).toMatchObject({ value: 2, stored: 2 });
    expect(planVariableHandle(def, set, owner, EDGE, 'wide', 'wide')).toMatchObject({ value: 3, stored: undefined });
    expect(
      planVariableHandle(def, inst({ content: { 'cq-wide': { 'var:panelRise': 1 } } as never }), owner, EDGE, 'base', 'desktop')
    ).toBeNull();
    // A split's own layout rules are not an edge's: the page says whether its side moves.
    expect(
      planVariableHandle(def, inst({ content: { base: { customCss: 'grid-column: 1 / -1' } } }), owner, EDGE, 'base', 'desktop')
    ).not.toBeNull();
  });

  it('is drawn for the placement and for either part it names, measuring both', () => {
    const rail = { ...EDGE, part: 'container', edgePart: 'figure' } as EdgeHandle;
    const withRail = {
      ...def,
      parts: { ...def.parts, container: { ...def.parts.container, variables: { railWidth: { ...RISE, css: '--rail' } } } },
      handles: [EDGE, { ...rail, variable: 'railWidth' }]
    } as ComponentDefinition;
    const state = {
      components: { hero: withRail },
      pages: { home: { id: 'home', rootIds: ['n1'], nodes: { n1: inst() } } },
      site: { homePageId: 'home' }
    } as never;
    const at = (partId?: string) =>
      selectedHandles(state, {
        owner,
        instancePath: partId ? ['n1'] : [],
        nodeId: partId ?? 'n1',
        ...(partId ? { partId } : {})
      })?.handles.map((h) => h.label + (h.kind === 'edge' ? `:${h.edgePart ?? h.part}` : ''));
    expect(at()).toEqual(['Panel overlap:content', 'Panel overlap:figure']);
    expect(at('figure')).toEqual(['Panel overlap:figure']);
    expect(at('container')).toEqual(['Panel overlap:figure']);
    expect(at('content')).toEqual(['Panel overlap:content']);
    expect(handlesMeasure(withRail, withRail.handles!)).toEqual(['content', 'container', 'figure']);
    // A part two handles name is measured once.
    expect(handlesMeasure(withRail, [...withRail.handles!, { ...EDGE, edge: 'bottom', grows: 'down' }])).toEqual([
      'content',
      'container',
      'figure'
    ]);
  });
});
