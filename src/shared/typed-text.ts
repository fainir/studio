/**
 * Plain text typed on the canvas, as it is saved (#6329). A one-line field takes its words with the spacing evened
 * out: every run of spaces, tabs and line breaks is one space. A field that declares `multiline` keeps the lines its
 * text shows, blank lines between them included: only the spacing inside each line is evened out, and lines with
 * nothing on them at the start or end (the empty line an editor keeps open for the caret) are no part of it.
 */
export function typedText(text: string, multiline = false): string {
  if (!multiline) return text.replace(/\s+/g, ' ').trim();
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .join('\n')
    .replace(/^\n+|\n+$/g, '');
}

/** Text pasted into a multiline field: its own line breaks, written as the page writes them, with no other change. */
export const pastedLines = (text: string): string => text.replace(/\r\n?/g, '\n');
