import { useSyncExternalStore } from 'react';
import type { FrameRect, FrameSpacing } from '../lib/payload';
import { gridHint, gridHintRect, gridHintVersion, subscribeGridHint } from '../lib/grid-hint';
import { clipBand, type Clip, type Rect } from '../lib/spacing-hint';

const TAG_H = 20;
const TAG_CHAR = 7;
const TAG_PAD = 14;

/**
 * The grid area the Inspector has under the pointer or focus (#5940), outlined where it is on the page with its name:
 * in the selected grid, or in the grid around the selected item. Drawn over the page only; it changes nothing.
 */
export function GridHints({
  spacing,
  toBox,
  clipNow
}: {
  spacing: FrameSpacing;
  /** A rectangle in frame pixels as it is on screen, inside the overlay. */
  toBox: (r: FrameRect) => Rect;
  clipNow: () => Clip;
}) {
  useSyncExternalStore(subscribeGridHint, gridHintVersion);
  const hint = gridHint();
  if (!hint || !spacing.layout) return null;
  const rtl = hint.target === 'parent' ? !!spacing.layout.cell?.rtl : spacing.rtl;
  const rect = gridHintRect(spacing.layout, hint, rtl);
  if (!rect) return null;
  const clip = clipNow();
  const band = clipBand(toBox(rect), clip);
  if (!band) return null;
  // Its name sits just above the area at its start corner, clear of what the area holds; inside that corner where the
  // canvas shows nothing above it.
  const width = Math.min(hint.name.length * TAG_CHAR + TAG_PAD, Math.max(0, clip.right - clip.left - 8));
  const above = band.top - TAG_H - 3 >= clip.top + 2;
  const startX = rtl ? band.left + band.width - width : band.left;
  const tag = {
    left: Math.max(clip.left + 2, Math.min(startX, clip.right - width - 2)),
    top: above ? band.top - TAG_H - 3 : band.top + 3
  };
  return (
    <div className="ov-grid-hints" data-testid="grid-hint" aria-hidden="true">
      <div className="ov-grid-hint" style={band} />
      {width > 24 && (
        <div className="ov-space-tag ov-grid-hint-tag" style={{ ...tag, maxWidth: width }}>
          {hint.name}
        </div>
      )}
    </div>
  );
}
