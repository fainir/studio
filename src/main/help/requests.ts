/**
 * The editor's Help requests (#5805), answered from the app's one Help service (service.ts). The IPC contract has checked
 * their arguments; this turns what the service finds or why it found nothing into the answers the editor reads
 * (HelpListAnswer, HelpReadAnswer, HelpSearchAnswer), since only an error's message would reach it across IPC, and
 * holds each search under way by the editor's ID for it, so the editor can give it up.
 *
 * A search belongs to the page that asked: `releaseAll` gives up every one under way when that page has gone, so none of
 * them keeps a place in line that the next page's searches need, and an ID the next page uses again is free.
 */
import type { EditorLocale } from '@shared/i18n/locales';
import type { HelpListAnswer, HelpReadAnswer, HelpSearchAnswer, HelpSearchRequest } from '@shared/help-docs/types';
import { HelpServiceError, type HelpService } from './service';

export interface HelpRequests {
  list(locale: EditorLocale): Promise<HelpListAnswer>;
  read(ref: string, locale: EditorLocale): Promise<HelpReadAnswer>;
  search(request: HelpSearchRequest): Promise<HelpSearchAnswer>;
  /** Give up the search under way by that ID; false when there is none. */
  cancelSearch(requestId: string): boolean;
  /** Give up every search under way: the page that asked for them has gone. */
  releaseAll(): void;
}

export function createHelpRequests(help: Pick<HelpService, 'list' | 'read' | 'search'>): HelpRequests {
  const searches = new Map<string, AbortController>();
  return {
    async list(locale) {
      try {
        return { status: 'ok', sections: await help.list(locale) };
      } catch {
        return { status: 'unavailable' };
      }
    },
    async read(ref, locale) {
      try {
        const found = await help.read(ref, locale);
        return found.status === 'ok' ? { status: 'ok', section: found.section } : { status: 'missing', ref };
      } catch {
        return { status: 'unavailable' };
      }
    },
    async search({ requestId, text, locale, limit }) {
      if (searches.has(requestId)) return { status: 'busy' };
      const giveUp = new AbortController();
      searches.set(requestId, giveUp);
      try {
        const hits = await help.search({ text, locale, limit }, { signal: giveUp.signal });
        // Given up as its hits were on their way: they are nobody's now.
        return giveUp.signal.aborted ? { status: 'cancelled' } : { status: 'ok', hits };
      } catch (e) {
        if (giveUp.signal.aborted) return { status: 'cancelled' };
        const code = e instanceof HelpServiceError ? e.code : 'unavailable';
        return { status: code === 'queue-full' ? 'busy' : code === 'stopped' ? 'cancelled' : 'unavailable' };
      } finally {
        // Given up, its ID may already be another search's.
        if (searches.get(requestId) === giveUp) searches.delete(requestId);
      }
    },
    cancelSearch(requestId) {
      const giveUp = searches.get(requestId);
      searches.delete(requestId);
      giveUp?.abort();
      return giveUp !== undefined;
    },
    releaseAll() {
      const all = [...searches.values()];
      searches.clear();
      for (const giveUp of all) giveUp.abort();
    }
  };
}
