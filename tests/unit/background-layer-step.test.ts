import { describe, expect, it } from 'vitest';
import type { GraphNode, OwnerRef, StyleScope, StyleValue } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { MEDIA_QUERIES } from '@shared/styles';
import {
  endStep,
  setStylePreviewSink,
  showStep,
  stylePreview,
  styleStepping,
  type StylePick
} from '../../src/renderer/src/lib/style-preview';

// #5952: a stop, an angle or a picture's focus dragged in a stack of background layers shows on the canvas as it moves.

function boxPage(styles: object) {
  const state = createStarterState('business', 'Preview', false);
  const page = Object.values(state.pages)[0];
  page.nodes.box = { id: 'box', kind: 'element', tag: 'div', children: [], styles } as unknown as GraphNode;
  page.rootIds.push('box');
  return { state, owner: { kind: 'page', id: page.id } as OwnerRef };
}
const stack = (gradient: string) => ({ layers: [{ type: 'gradient', gradient }] }) as unknown as StyleValue;
const at = (styles: object, value: StyleValue, scope: StyleScope = 'base', size: StylePick['size'] = 'desktop'): StylePick => {
  const { state, owner } = boxPage(styles);
  return { state, owner, nodeId: 'box', scope, property: 'backgroundImage', value, size };
};
const A = 'linear-gradient(90deg, #000000 0%, rgb(0 0 0 / 0) 50%)';
const B = 'linear-gradient(90deg, #000000 0%, rgb(0 0 0 / 0) 80%)';

describe('background layers: a dragged step on the canvas', () => {
  it('shows only the changed layer’s variable, in the rule of the size edited', () => {
    const shown = stylePreview(at({ base: { backgroundImage: stack(A) } }, stack(B)));
    expect(shown).not.toBeNull();
    expect(shown!.decls.length).toBe(1);
    expect(shown!.decls[0][0]).toMatch(/^--so-bg-paint-\d+$/);
    expect(shown!.decls[0][1]).toContain('80%');
    expect(shown!.rule).toBeNull();
  });

  it('steps from the stack a size inherits, so a first drag at Phone only shows too', () => {
    const shown = stylePreview(at({ base: { backgroundImage: stack(A) } }, stack(B), 'phone', 'phone'));
    expect(shown).not.toBeNull();
    expect(shown!.decls[0][0]).toMatch(/^--so-bg-paint-\d+$/);
    expect(shown!.rule).toBe(MEDIA_QUERIES.phone);
  });

  it('waits for the save when the stack changes shape, or nothing changed', () => {
    const two = {
      layers: [
        { type: 'gradient', gradient: B },
        { type: 'color', color: '#000000' }
      ]
    } as unknown as StyleValue;
    expect(stylePreview(at({ base: { backgroundImage: stack(A) } }, two))).toBeNull();
    expect(stylePreview(at({ base: { backgroundImage: stack(A) } }, stack(A)))).toBeNull();
  });

  it('waits for the save where a size’s own stack wins over the one edited', () => {
    const styles = { base: { backgroundImage: stack(A) }, phone: { backgroundImage: stack(A) } };
    expect(stylePreview(at(styles, stack(B), 'base', 'phone'))).toBeNull();
  });

  it('says a step is showing while it is dragged, so the canvas can keep its handles out of the way', () => {
    setStylePreviewSink({ show: () => true, handoff: () => {}, clear: () => {} });
    const seen: boolean[] = [];
    const off = styleStepping.subscribe(() => seen.push(styleStepping.get()));
    showStep('stop', at({ base: { backgroundImage: stack(A) } }, stack(B)));
    expect(styleStepping.get()).toBe(true);
    endStep('stop');
    expect(styleStepping.get()).toBe(false);
    expect(seen).toEqual([true, false]);
    off();
  });
});
