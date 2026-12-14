/**
 * The order chosen for designs is one for the session (lib/design-gallery-sort.ts): chosen on Home or in the Themes view,
 * it is the order both show, and a choice that changes nothing tells no one.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { setDesignSort, useDesignSort } from '../../src/renderer/src/lib/design-gallery-sort';

function Shown() {
  return createElement('span', null, useDesignSort());
}
const shown = () => renderToString(createElement(Shown));

describe('the order chosen for designs', () => {
  afterEach(() => setDesignSort('hot'));

  it('is Hot until another is chosen', () => {
    expect(shown()).toBe('<span>hot</span>');
  });

  it('is the one chosen last, wherever it was chosen', () => {
    setDesignSort('newest');
    expect(shown()).toBe('<span>newest</span>');
    setDesignSort('top');
    expect(shown()).toBe('<span>top</span>');
  });
});
