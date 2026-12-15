// ---------------------------------------------------------------------------
// A disclosure button's panel shown and hidden while editing (#6457)
// ---------------------------------------------------------------------------

import { bridge } from './state.js';
import { declineHidden } from './hidden-reveal.js';

// A button that says whether it is expanded (aria-expanded) and names the panel it shows (aria-controls), hiding that
// panel with the hidden attribute while it is collapsed: a header menu's arrow beside a link with others under it. In
// Edit its press never reaches the site's own code, so the bridge shows and hides the panel itself, as it opens and
// closes a <details> from its summary, and what is inside can be reached and edited. A panel hidden in another way (a
// component state's class) is left as it is. Preview closes again what the bridge opened, so the page's own state and
// what it shows agree again for the visitor's presses.

/** Panels the bridge opened: button -> { panel, was: the button's and panel's attributes before it did }. */
const opened = new Map();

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
  // A tab says which panel it shows by being selected, whatever else it says (#6457).
  if (!button || button.hasAttribute('data-so-overlay-peek') || button.getAttribute('role') === 'tab') return false;
  const panel = panelOf(button);
  if (!panel) return false;
  const open = button.getAttribute('aria-expanded') === 'true';
  // Shown for the selection without being expanded (#4516): the press hides it, as the button says it is collapsed.
  if (declineHidden(panel, 'hidden') && !open) return true;
  // Collapsed, and hidden some other way than the attribute: not a panel the bridge knows how to show.
  if (!open && !panel.hasAttribute('hidden')) return false;
  for (const [b, r] of opened) if (!b.isConnected || !r.panel.isConnected) opened.delete(b);
  const r = opened.get(button);
  if (open && r && r.panel === panel) {
    // One the bridge opened: closed again exactly as the page had it.
    opened.delete(button);
    putBack(button, r);
  } else if (open) {
    // One the page opened (in Preview, before Edit): closed, and left closed, as the page may close it too meanwhile.
    button.setAttribute('aria-expanded', 'false');
    for (const a of PANEL_ATTRS) panel.setAttribute(a, '');
  } else {
    opened.set(button, { panel, was: { expanded: 'false', ...Object.fromEntries(PANEL_ATTRS.map((a) => [a, panel.getAttribute(a)])) } });
    button.setAttribute('aria-expanded', 'true');
    for (const a of PANEL_ATTRS) panel.removeAttribute(a);
  }
  return true;
}

function putBack(button, r) {
  button.setAttribute('aria-expanded', r.was.expanded);
  for (const a of PANEL_ATTRS) {
    if (r.was[a] === null) r.panel.removeAttribute(a);
    else r.panel.setAttribute(a, r.was[a]);
  }
}

/**
 * Closes again each panel the bridge opened, as the page had it, where the page has not changed it since: Preview
 * shows the page as the site's own state has it.
 */
export function restoreDisclosures() {
  if (bridge.mode === 'edit') return;
  for (const [button, r] of opened)
    if (button.isConnected && button.getAttribute('aria-expanded') === 'true' && !r.panel.hasAttribute('hidden')) putBack(button, r);
  opened.clear();
}
