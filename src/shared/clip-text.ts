/**
 * Text cut to `max` characters at a word, ending in an ellipsis when it was cut: how an import shortens what is longer
 * than the project keeps, a WordPress post's title or a record's (#5634).
 */
export function clipAtWord(text: string, max: number): { text: string; cut: boolean } {
  const t = text.trim();
  if (t.length <= max) return { text: t, cut: false };
  const at = t.lastIndexOf(' ', max - 1);
  let end = at > max / 2 ? at : max - 1;
  // Never half of a character written in two code units (an emoji).
  if (/[\uD800-\uDBFF]/.test(t[end - 1] ?? '')) end--;
  return { text: `${t.slice(0, end).trimEnd()}…`, cut: true };
}
