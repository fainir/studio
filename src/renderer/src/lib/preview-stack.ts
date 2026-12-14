/**
 * A font stack as the editor draws it, apart from the editor's loaded fonts (editor-fonts.ts), which names them.
 */
import { FAMILY_KEYWORDS } from '@shared/fonts';

/** A family as CSS matches it: case folded, a run of spaces as one. */
export const familyKey = (family: string) => family.trim().replace(/\s+/g, ' ').toLowerCase();

/** A family's quoted name may hold a comma of its own. */
const COMMA_OUTSIDE_QUOTES = /,(?=(?:[^'"]|'[^']*'|"[^"]*")*$)/;

/**
 * Every family the project imports, and every theme font with a face loaded, is swapped for its private name, so the
 * sample shows those files whatever the machine has installed. A family that is both is drawn in the imported files,
 * then the theme's for the characters they lack, as the site's one family of that name does. Everything else (installed
 * and system fonts, generic keywords) stays as it is. Each lookup takes a family as `familyKey` gives it.
 */
export function previewStack(
  stack: string,
  imported: (family: string) => string | null,
  theme: (family: string) => string | null = () => null
): string {
  return stack
    .split(COMMA_OUTSIDE_QUOTES)
    .map((part) => {
      const bare = !/^\s*['"]/.test(part);
      const name = familyKey(part.trim().replace(/^['"]|['"]$/g, ''));
      if (bare && FAMILY_KEYWORDS.has(name)) return part;
      const aliases = [imported(name), theme(name)].filter(Boolean).join(', ');
      return aliases ? `${part.startsWith(' ') ? ' ' : ''}${aliases}` : part;
    })
    .join(',');
}
