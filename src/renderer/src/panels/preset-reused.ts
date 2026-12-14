import type { PresetPlan } from '@engine/style-preset';

/**
 * The review's note on the author's own styles the site has already: each by the name the site gives it, with the
 * file's name beside one the site calls something else, so a repeat import names the style it really found (#5913).
 */
export function reusedNote(reused: PresetPlan['reused']): string {
  const names = reused.map((r) => (r.savedLabel ? `“${r.label}” (“${r.savedLabel}” in the file)` : `“${r.label}”`));
  return `Already here: ${names.join(', ')}.`;
}
