// ---------------------------------------------------------------------------
// A disclosure button's panel shown and hidden while editing (#6457)
// ---------------------------------------------------------------------------

import { bridge } from './state.js';
import { declineHidden } from './hidden-reveal.js';

// A button that says whether it is expanded (aria-expanded) and names the panel it shows (aria-controls), hiding that
// panel with the hidden attribute while it is collapsed: a header menu's arrow beside a link with others under it. In
// Edit its press never reaches the site's own code, so the bridge shows and hides the panel itself, as it opens and
// closes a <details> from its summary, and what is inside can be reached and edited. A panel hidden in another way (a
// component state's class) is left as it is. Preview puts back what the bridge changed, so the page's own state and
// what it shows agree again for the visitor's presses.

/** button -> { panel, was: the button's and panel's attributes before the bridge's first press, now: aria-expanded as set }. */
const toggled = new Map();

const PANEL_ATTRS = ['hidden', 'inert'];

/** The panel a disclosure button shows and hides, or null when the press is not one the bridge answers. */
function panelOf(button) {
  const expanded = button.getAttribute('aria-expanded');
  if (expanded !== 'true' && expanded !== 'false') return null;
  const panel = document.getElementById(button.getAttribute('aria-controls') || '');
  if (!panel || panel === button || panel.contains(button)) return null;
  return panel;
}

/**
 * A press on a disclosure button in Edit: shows its panel, or hides it again. Returns whether the press was one, so the
 * caller goes on to select what it landed on either way.
 */
export function toggleDisclosure(target) {
  const button = target.closest && target.closest('button, [role="button"]');
  if (!button || button.hasAttribute('data-so-overlay-peek')) return false;
  const panel = panelOf(button);
  if (!panel) return false;
  const open = button.getAttribute('aria-expanded') === 'true';
  // Shown for the selection without being expanded (#4516): the press hides it, as the button says it is collapsed.
  if (declineHidden(panel, 'hidden') && !open) return true;
  // Collapsed, and hidden some other way than the attribute: not a panel the bridge knows how to show.
  if (!open && !panel.hasAttribute('hidden')) return false;
  for (const [b, r] of toggled) if (!b.isConnected || !r.panel.isConnected) toggled.delete(b);
  if (!toggled.has(button))
    toggled.set(button, {
      panel,
      was: { expanded: button.getAttribute('aria-expanded'), ...Object.fromEntries(PANEL_ATTRS.map((a) => [a, panel.getAttribute(a)])) }
    });
  const r = toggled.get(button);
  r.panel = panel;
  r.now = String(!open);
  button.setAttribute('aria-expanded', r.now);
  for (const a of PANEL_ATTRS) panel.toggleAttribute(a, open);
  return true;
}

/** Puts back each panel the bridge showed or hid, and its button, where the page has not changed them since. */
export function restoreDisclosures() {
  if (bridge.mode === 'edit') return;
  for (const [button, r] of toggled) {
    if (!button.isConnected || button.getAttribute('aria-expanded') !== r.now) continue;
    button.setAttribute('aria-expanded', r.was.expanded);
    for (const a of PANEL_ATTRS) {
      if (r.was[a] === null) r.panel.removeAttribute(a);
      else r.panel.setAttribute(a, r.was[a]);
    }
  }
  toggled.clear();
}
