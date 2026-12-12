/**
 * The AI composer's built-in commands (#4542). Each runs in the editor and never reaches the AI provider, and only on
 * its own: a command word followed by anything else (`/export these notes`) is an ordinary message. The one exception
 * is a command that takes a name (`/branch Coastal palette`, #5173): what follows its word is the name.
 */
export const SLASH_COMMANDS = [
  { name: 'new', text: '/new', description: 'Start a new conversation and keep this one' },
  { name: 'clear', text: '/clear', description: 'Confirm a fresh start and keep this chat', typedOnly: true },
  { name: 'find', text: '/find', description: 'Search this conversation' },
  { name: 'guide', text: '/guide', description: 'See what chat can change' },
  { name: 'chats', text: '/chats', description: 'Open conversations, branches and drafts' },
  { name: 'export', text: '/export', description: 'Copy the chat as Markdown' },
  { name: 'compare', text: '/compare', description: 'Compare this conversation’s variations side by side' },
  { name: 'fork', text: '/branch', description: 'Branch from the last finished reply, with an optional name', named: true },
  { name: 'fork', text: '/fork', description: 'Branch from the last finished reply, with an optional name', named: true, typedOnly: true }
] as const;

export type SlashCommand = (typeof SLASH_COMMANDS)[number];
export type SlashCommandName = SlashCommand['name'];

/** A command typed in full: its name, and the name typed after a command that takes one (empty when none was). */
function parse(text: string): { name: SlashCommandName; arg: string } | null {
  const typed = text.trim();
  for (const c of SLASH_COMMANDS) {
    if (typed === c.text) return { name: c.name, arg: '' };
    // Only a command that takes a name reads on past its word, and only past a space or a line break after it.
    if ('named' in c && c.named && typed.startsWith(c.text) && /\s/.test(typed.charAt(c.text.length)))
      return { name: c.name, arg: typed.slice(c.text.length).replace(/\s+/g, ' ').trim() };
  }
  return null;
}

/** The command a whole message is, spaces around it aside, or null when it is a message for the AI. */
export function slashCommand(text: string): SlashCommandName | null {
  return parse(text)?.name ?? null;
}

/** The name typed after a command that takes one (`/fork Coastal` gives `Coastal`): empty when there is none. */
export function slashArgument(text: string): string {
  return parse(text)?.arg ?? '';
}

/** The commands the composer's menu offers: those a draft that is nothing but `/` and the start of a name could become. */
export function slashMatches(
  draft: string,
  chat?: { hasMessages: boolean; canLeave: boolean; canBranch: boolean; canCompare: boolean }
): readonly SlashCommand[] {
  // List each action once with the same words as the header and the reply. Typing a specific verb
  // also offers /clear (with a confirmation) and /fork, so completion keeps the word being typed.
  if (!draft.startsWith('/')) return [];
  if (draft !== '/') return SLASH_COMMANDS.filter((c) => c.text.startsWith(draft));
  return SLASH_COMMANDS.filter((c) => {
    if ('typedOnly' in c) return false;
    if (!chat) return true;
    if (c.name === 'new') return chat.canLeave;
    if (c.name === 'find' || c.name === 'export') return chat.hasMessages;
    if (c.name === 'fork') return chat.canBranch;
    if (c.name === 'compare') return chat.canCompare;
    return true;
  });
}
