import { useId } from 'react';
import { Check, ExternalLink, TriangleAlert } from 'lucide-react';
import type { VisitorGoal } from '@shared/first-steps';
import { visitorLivePage, type VisitorPlace, type VisitorRoute as Route, type VisitorStage } from '@pipeline/visitor-action';
import { api, getState, toast, useStore } from '../store';
import { Segmented } from '../components/ui';
import { leaveStudio, selectPage, setMode } from '../lib/actions';
import { openEditorDestination } from '../lib/open-destination';
import { keepingPages } from '../lib/small-window-pages';
import { confirmVisitorAction, updateVisitor } from '../lib/visitor-route';

/**
 * Get started's route to the site's main visitor action (#5878): which goal matters (asked when the site has a contact
 * form and a signup form), every place the website shows that form with whether it can send and where to, each place's
 * settings a click away, and how far the owner has got, through to their own word that a real one arrived. The editor
 * never sends one: a test is the owner's, from the live page.
 */

/** The step's name, by the goal it follows. */
export function visitorStepTitle(goal: VisitorGoal | null | undefined): string {
  if (goal === 'signup') return 'Make your signup form work';
  if (goal === 'contact') return 'Make your contact form work';
  return 'Make your forms work';
}

/** What the owner sends to test it, and what arriving means: a message in their inbox, a sign-up in their list. */
const WORDS: Record<VisitorGoal, { form: string; one: string; arrived: string }> = {
  contact: { form: 'contact form', one: 'a message', arrived: 'It reached my inbox' },
  signup: { form: 'signup form', one: 'a sign-up', arrived: 'It’s in my list' }
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The step's hint while it is the next one: how far setting it up has got. */
export function visitorStepHint(route: Route): string {
  if (!route.goal) return 'Choose which matters most, then connect each place it appears.';
  const open = route.places.filter((p) => p.problem).length;
  if (!open) return 'Every place is connected.';
  return `${plural(open, 'place')} still to connect, of ${route.places.length}.`;
}

/** Where the form appears, in a sentence: how many places, and how many of the website's pages they reach. */
function whereText(goal: VisitorGoal, places: readonly VisitorPlace[]): string {
  const pages = places.reduce((n, p) => n + p.pages, 0);
  if (places.length === 1) return `Your ${WORDS[goal].form} appears in one place${pages > 1 ? `, on ${plural(pages, 'page')}` : ''}.`;
  return `Your ${WORDS[goal].form} appears in ${places.length} places, on ${plural(pages, 'page')}.`;
}

/** What the route says the owner has done, and what is left, by stage. A practice, an export and a live test differ. */
function stageText(stage: VisitorStage, route: Route, page: string | null, confirmedAt: string | undefined): string {
  const one = route.goal ? WORDS[route.goal].one : 'a message';
  const from = page ? `from the ${page} page` : 'from the live site';
  switch (stage) {
    case 'choose':
      return 'Choose what matters most, to check every place it appears.';
    case 'setup': {
      if (!route.places.length) return 'No page shows it yet.';
      const ready = route.places.filter((p) => !p.problem).length;
      return route.places.length === 1
        ? 'Connect it so it reaches you.'
        : `${ready} of ${route.places.length} places can send. Each place sends with its own settings, so connect every one.`;
    }
    case 'ready':
      return `Connected. Try a practice send in Preview, which sends nothing, then publish and send ${one} for real.`;
    case 'rehearsed':
      return `Practised in Preview, which sends nothing. Publish or export the site, then send ${one} for real.`;
    case 'exported':
      return `The website’s files are exported. Once a host serves them, send ${one} from the live site and check that it arrives.`;
    case 'pushed':
      return `The site is in its Git repository. Once a host builds it, send ${one} from the live site and check that it arrives.`;
    case 'unverified':
      return `Published, but the live site didn’t answer its check. Once it does, send ${one} ${from} and check that it arrives.`;
    case 'live':
      return `Your site is live. Send ${one} ${from} and check that it arrives. Nothing is sent for you.`;
    case 'confirmed':
      return `You confirmed ${one} arrived${confirmedAt ? ` on ${dateText(confirmedAt)}` : ''}.`;
    case 'changed':
      return `Where it sends changed since you confirmed ${one} arrived. Publish the change, then send a fresh test.`;
  }
}

function dateText(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
}

/** Open a place's form at the setting that connects it, or the component placement whose design holds it. */
function openPlace(p: VisitorPlace) {
  keepingPages(() =>
    openEditorDestination(
      p.direct
        ? { kind: 'form', owner: p.owner, nodeId: p.nodeId, setting: 'connection' }
        : { kind: 'element', owner: p.owner, nodeId: p.nodeId },
      'pages'
    )
  );
}

/** A practice send: Preview of the first place a page shows, where a form's send is answered inside the page. */
function practise(places: readonly VisitorPlace[]) {
  const s = getState();
  const st = s.snapshot?.state;
  if (!st) return;
  const page = places.find((p) => p.owner.kind === 'page')?.owner.id;
  leaveStudio();
  // A shared part or a layout's form shows on the home page or an entry's: Preview opens where the author is.
  if (page && Object.hasOwn(st.pages, page)) keepingPages(() => selectPage(page, null));
  setMode('preview');
}

export function VisitorRoutePanel({
  route,
  id,
  held,
  dismissable
}: {
  route: Route;
  id: string;
  /** The project is open read-only: nothing here can be changed. */
  held: boolean;
  /** It can be put away (Not now): not once every step is done, where Add a page would take its place undone. */
  dismissable: boolean;
}) {
  const goalLabel = useId();
  const liveUrl = useStore((s) => s.snapshot?.publishStatus?.hostTarget?.url);
  const site = useStore((s) => s.snapshot?.state.site);
  const confirmedAt = useStore((s) => s.firstSteps?.visitor?.confirmed?.at);
  const { goal, places, stage } = route;
  const live = goal && liveUrl && site ? visitorLivePage(goal, places, liveUrl, site) : null;
  const destinations = new Set(places.map((p) => p.print)).size;
  const testing = stage === 'exported' || stage === 'pushed' || stage === 'unverified' || stage === 'live' || stage === 'changed';

  const confirm = () => {
    const opening = getState().snapshot?.workspaceKey;
    const done = confirmVisitorAction(opening);
    if (!done) return;
    toast('Recorded. A change of where it sends will ask for a fresh test.', 'info', {
      label: 'Undo',
      opening,
      run: () => updateVisitor({ confirmed: done.was })
    });
  };
  const dismiss = () => {
    updateVisitor({ dismissed: true });
    toast('Put away. Get started offers Add a page in its place.', 'info', {
      label: 'Undo',
      opening: getState().snapshot?.workspaceKey,
      run: () => updateVisitor({ dismissed: undefined })
    });
  };

  return (
    <div className="gs-route" id={id} data-testid="gs-route">
      {route.goals.length > 1 && (
        <div className="gs-route-goal">
          <span id={goalLabel} className="gs-route-ask">
            What should visitors do first?
          </span>
          <Segmented
            radio
            full
            labelledBy={goalLabel}
            value={goal}
            locked={held}
            onChange={(g) => updateVisitor({ goal: g })}
            options={[
              { value: 'contact', label: 'Send a message' },
              { value: 'signup', label: 'Sign up' }
            ]}
          />
        </div>
      )}
      {goal && places.length > 0 && (
        <>
          <p className="gs-route-where">{whereText(goal, places)}</p>
          <ul className="gs-route-places" data-testid="gs-route-places">
            {places.map((p) => (
              <li key={`${p.owner.kind}:${p.owner.id}:${p.nodeId}`} className={p.problem ? 'open' : 'set'}>
                <span className="gs-route-mark" aria-hidden="true">
                  {p.problem ? <TriangleAlert /> : <Check />}
                </span>
                <span className="gs-route-place">
                  <span className="gs-route-label">
                    {p.label}
                    {p.shared && <span className="gs-route-reach">Shared, on {plural(p.pages, 'page')}</span>}
                  </span>
                  <span className="gs-route-dest">
                    {p.problem ? <span className="sr-only">Can’t send yet: </span> : <span className="sr-only">Sends to </span>}
                    {p.problem ?? p.destination}
                  </span>
                </span>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={held}
                  onClick={() => openPlace(p)}
                  aria-label={`${p.problem ? 'Connect' : 'Settings'}: ${p.label}`}
                >
                  {p.problem ? 'Connect' : 'Settings'}
                </button>
              </li>
            ))}
          </ul>
          {/* Another list or inbox for one place is the owner's to choose: said, never flagged. */}
          {destinations > 1 && !places.some((p) => p.problem) && (
            <p className="gs-route-note">They send to {destinations} different places, each as you set it.</p>
          )}
        </>
      )}
      <p className="gs-route-stage" data-testid="gs-route-stage" data-stage={stage}>
        {stageText(stage, route, live?.title ?? null, confirmedAt)}
      </p>
      <div className="gs-route-actions">
        {(stage === 'ready' || stage === 'rehearsed') && (
          <button type="button" className="btn btn-sm" onClick={() => practise(places)}>
            Practise in Preview
          </button>
        )}
        {live && (testing || stage === 'confirmed') && (
          <button data-external-link type="button" className="btn btn-sm" onClick={() => void api.app.openExternal(live.url)}>
            <ExternalLink size={13} aria-hidden /> <span className="label">Open the {live.title} page</span>
          </button>
        )}
        {goal && testing && (
          <button type="button" className="btn btn-sm" disabled={held} onClick={confirm}>
            {WORDS[goal].arrived}
          </button>
        )}
        {dismissable && stage !== 'confirmed' && (
          <button type="button" className="btn btn-ghost btn-sm gs-route-dismiss" disabled={held} onClick={dismiss}>
            Not now
          </button>
        )}
      </div>
    </div>
  );
}
