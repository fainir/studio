import { useEffect, useLayoutEffect } from 'react';
import { ChevronRight, Pencil } from 'lucide-react';
import { Tooltip } from '../components/Tooltip';
import { escapeKeptText, KEPT_TEXT_ID, noteBeforeKeptText, putKeptTextAway, showKeptText } from '../components/ui';
import { setState, useStore } from '../store';
import { plural } from './health/status';

/**
 * Text typed in a live session that its host never had (#1462), counted in the status bar (#5831). It is kept through
 * whatever is opened next, and its cards would lie over the new project's document, the caret's line included, so in the
 * editor they show only when asked for here. Without this bar (Welcome, a viewer's window, a screen that failed) the
 * cards show with the notices.
 */
export function KeptTextStatus() {
  const count = useStore((s) => s.unsentTexts.length);
  const open = useStore((s) => s.keptTextView === 'open');
  const opening = useStore((s) => s.snapshot?.workspaceKey);
  // Before the editor is painted, so the cards never show over it for a moment.
  useLayoutEffect(() => {
    setState({ keptTextView: 'away' });
    return () => setState({ keptTextView: 'cards' });
  }, []);
  // Another project, or the last of them discarded: what is kept next waits here too.
  const none = count === 0;
  useEffect(putKeptTextAway, [opening, none]);
  if (none) return null;
  return (
    <>
      <span className="status-sep" aria-hidden="true" />
      <Tooltip
        side="top"
        state="Text you typed in a live session that may not have reached its host. It is kept to copy until you discard it or quit."
      >
        <button
          type="button"
          className="kept-text"
          aria-expanded={open}
          aria-controls={open ? KEPT_TEXT_ID : undefined}
          // A press leaves focus where it was (the line being written), which the cards then give it back to.
          onMouseDown={(e) => e.preventDefault()}
          onFocus={(e) => noteBeforeKeptText(e.relatedTarget)}
          onKeyDown={escapeKeptText}
          onClick={(e) => {
            if (open) return putKeptTextAway();
            if (document.activeElement !== e.currentTarget) noteBeforeKeptText(document.activeElement);
            showKeptText();
          }}
        >
          <Pencil aria-hidden="true" />
          {plural(count, 'kept text')}
          <ChevronRight className="go" aria-hidden="true" />
        </button>
      </Tooltip>
    </>
  );
}
