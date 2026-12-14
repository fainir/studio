/**
 * Studio Help in the startup chat (#5814): the documentation tools both assistants share (help-tools.ts, #5806), bound
 * to the app's one Help service, so Welcome can say how to do something before there is a project. They read the
 * installed manual and nothing else: with no project open there are no project topics to offer.
 */
import { createHelpLookup, helpToolDefinitions, type HelpLibrary, type HelpLookup } from '@agent/help-tools';
import type { EditorLocale } from '@shared/i18n/locales';
import type { StartupChatTool } from './startup-chat';

/** `locale`: the language the editor reads in, read as each run first looks in Help. */
export function startupHelpTools({ help, locale }: { help: HelpLibrary; locale: () => EditorLocale }): StartupChatTool[] {
  /** Each run's lookup, by the run's own signal: a section one run was offered can't be read in another. */
  const lookups = new WeakMap<AbortSignal, HelpLookup>();
  const lookupOf = (signal: AbortSignal) => {
    let lookup = lookups.get(signal);
    if (!lookup) lookups.set(signal, (lookup = createHelpLookup({ help, locale: locale(), signal })));
    return lookup;
  };
  return helpToolDefinitions().map((definition) => ({
    definition,
    run: (rawArgs, { signal }) => lookupOf(signal).run(definition.name, rawArgs)
  }));
}
