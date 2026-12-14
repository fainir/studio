import { Plus, SquareDashed } from 'lucide-react';
import type { ElementRef } from '@shared/types';
import { Tooltip } from '../../components/Tooltip';
import { openInsertSearch } from '../../lib/insert-focus';
import { Header } from './chrome';
import { selectAndFocus } from './reveal';

/**
 * A slot of a placement: picked by its empty box on the canvas (#652), or picked in Layers as where Insert puts the
 * next thing (`target`, #653), with nothing selected meanwhile. Either way it has no settings or styles of its own: what
 * is clicked in Insert, or dragged onto it, goes in it, and its placement's own settings are one click away. Picked in
 * Layers it says so, and how many things it holds already, so the place the next one goes is never only a row's
 * highlight (#6066).
 */
export function SlotInspector({
  label,
  description,
  placement,
  placementName,
  target,
  count
}: {
  label: string;
  description?: string;
  placement: ElementRef;
  placementName: string;
  /** Picked in Layers as Insert's destination, rather than selected on the canvas. */
  target?: boolean;
  /** What it holds already, which the next thing inserted goes after. */
  count?: number;
}) {
  const after =
    count === undefined
      ? 'New content goes after what it holds.'
      : count === 0
        ? 'It is empty, so new content goes first.'
        : `New content goes after the ${count === 1 ? 'layer' : `${count} layers`} it holds.`;
  return (
    <>
      <Header
        title={label}
        icon={<SquareDashed />}
        kind={
          <>
            Place for content in{' '}
            <Tooltip state="Select the whole component" shortcut="stepOut">
              <button className="link-btn" onClick={() => selectAndFocus(placement)}>
                {placementName}
              </button>
            </Tooltip>
          </>
        }
      />
      <div className="insp-slot">
        {description?.trim() ? <p className="insp-note">{description.trim()}</p> : null}
        {target ? (
          <>
            <p className="insp-note insp-slot-target">
              <strong>Adding to {label}.</strong> {after}
            </p>
            <div className="insp-slot-actions">
              <button className="btn btn-sm" onClick={openInsertSearch}>
                <Plus aria-hidden="true" />
                Open Insert
              </button>
            </div>
            <p className="insp-note muted">You can also drag something onto this place. Press Esc to stop adding here.</p>
          </>
        ) : (
          <p className="insp-note muted">Click an element or component in Insert, or drag one onto this place, to put it here.</p>
        )}
      </div>
    </>
  );
}
