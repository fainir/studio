import { useMemo, type ReactNode } from 'react';
import type { ProjectState } from '@shared/types';
import { draftStopsAt, type LinkPlace } from '../lib/draft-stops';
import { DraftStops } from '../panels/prop-editors/shared';

/** Says where the link fields under it are edited, so a page link that stops the website export is flagged (#5849). */
export function DraftStopsAt({ state, place, children }: { state: ProjectState; place: LinkPlace; children: ReactNode }) {
  // The caller's `place` may be a new object each render; what it names is what counts.
  const key = JSON.stringify(place);
  const stops = useMemo(() => draftStopsAt(state, place), [state, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <DraftStops.Provider value={stops}>{children}</DraftStops.Provider>;
}
