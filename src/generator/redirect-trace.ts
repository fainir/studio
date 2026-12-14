/**
 * Test an address (#4551), as the exported website answers it. traceRedirect follows the redirects as the website is
 * worked out from (drafts included, so a way ending at one can say so); the website is then built from its published
 * state, worked out once more, where a collection's archive page can take back an address a redirect held only beside a
 * draft. Where that reading lands somewhere else, it is the answer. An address nothing of the site's own answers can
 * still be a file the generator writes for the website (the sitemap, robots.txt, a collection's feed, llms.txt), known
 * from the same published state (#5727).
 */
import type { ProjectState } from '@shared/types';
import { traceRedirect, type RedirectTrace } from '@shared/redirects';
import { publishedState } from '@engine/published-state';
import { websiteFileAt } from './website-files';
import { holdingState } from './holding';
import { holdingMode } from '@shared/site-visibility';

/** The generated files a site in Maintenance always serves beside its holding page (main/maintenance.ts holdingPageFiles). */
const MAINTENANCE_FILES = ['/robots.txt', '/favicon.ico'];

/** A tracer for one project state: its published state is worked out once, the first time an address needs it. */
export function createRedirectTracer(state: ProjectState): (input: string) => RedirectTrace | null {
  let published: ProjectState | undefined;
  return (input) => {
    const trace = traceRedirect(state, input);
    if (trace?.end.kind === 'none') {
      published ??= publishedState(state);
      // A file whose ending is too long to read as a file's (manifest.webmanifest) is looked up as a folder's address;
      // asked for as the file, with no final "/", it is the file's.
      const file = trace.path.length > 1 ? trace.path.replace(/\/$/, '') : trace.path;
      const typed = input.trim().replace(/[?#][\s\S]*$/, '');
      const asked = file !== trace.path && typed.endsWith(file.slice(file.lastIndexOf('/') + 1)) ? file : trace.path;
      // Held (Coming soon or Maintenance), the website writes the files of its holding page alone (generator/holding.ts),
      // and in Maintenance its server answers every address but robots.txt, favicon.ico and what the holding page loads
      // with the holding page (main/maintenance.ts): only those two are certain.
      const found =
        holdingMode(state.site) === 'maintenance' && !MAINTENANCE_FILES.includes(asked)
          ? null
          : websiteFileAt(holdingState(published), asked);
      return found
        ? {
            ...trace,
            path: asked,
            end:
              found.kind === 'feed'
                ? { kind: 'feed', to: asked, title: found.title }
                : { kind: 'file', to: asked, title: found.title, generated: true }
          }
        : trace;
    }
    // Only an address a redirect starts at can be answered otherwise once drafts are left out, and never one ending at a
    // draft, which the published state has no word for.
    if (!trace || !trace.hops.length || ((trace.end.kind === 'page' || trace.end.kind === 'entry') && trace.end.draft)) return trace;
    published ??= publishedState(state);
    if (published === state) return trace;
    // The published state keeps only the redirects that arrive, so one that leads nowhere is gone from it: its reading is
    // the answer only where it lands visitors somewhere the first one does not.
    const built = traceRedirect(published, input);
    const lands =
      built &&
      (built.landing !== undefined || (!built.hops.length && ['page', 'entry', 'archive', 'feed', 'file'].includes(built.end.kind)));
    return built && lands && (built.end.kind !== trace.end.kind || built.landing !== trace.landing) ? built : trace;
  };
}
