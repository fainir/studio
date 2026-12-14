import { useMemo, type ReactNode } from 'react';
import type { ProjectState } from '@shared/types';
import { draftStopsAt, type LinkPlace } from '../lib/draft-stops';
import { useScheduleTick } from '../lib/schedule-tick';
import { DraftStops } from '../panels/prop-editors/shared';

/** Says where the link fields under it are edited, so a page link that stops the website export is flagged (#5849). */
export function DraftStopsAt({ state, place, children }: { state: ProjectState; place: LinkPlace; children: ReactNode }) {
  // The caller's `place` may be a new object each render; what it names is what counts.
  const key = JSON.stringify(place);
  // A scheduled entry's links, or a date-filtered list's, start to count as time passes, with the project unchanged.
  const clock = useScheduleTick() + new Date().toDateString();
  const stops = useMemo(() => draftStopsAt(state, place, clock), [state, key, clock]); // eslint-disable-line react-hooks/exhaustive-deps
  return <DraftStops.Provider value={stops}>{children}</DraftStops.Provider>;
}
