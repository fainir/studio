/**
 * The editor destinations a Help section can name (#5772). A document only names one, with a standalone
 * `<!-- destination: import.wordpress -->` marker: what the destination does and what its button says belong to Studio,
 * so a writer can never invent an action. A name not listed here is a validation error.
 */
export const HELP_DESTINATIONS = ['import.wordpress', 'welcome.wordpress', 'history.versions'] as const;

export type HelpDestination = (typeof HELP_DESTINATIONS)[number];

const KNOWN: ReadonlySet<string> = new Set(HELP_DESTINATIONS);

export const isHelpDestination = (name: string): name is HelpDestination => KNOWN.has(name);
