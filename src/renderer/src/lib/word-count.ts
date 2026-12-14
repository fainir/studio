import { minutesToRead, type TextLength } from '@shared/entry-fields';

const count = (n: number, one: string, many: string) => `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/**
 * The writer's length readout, counted and rounded as the site's reading time is: `420 words, 3 min read`, or for
 * Chinese and Japanese `1,776 characters, 6 min read`, and both for text that mixes them. Text with no words reads
 * `0 words`, with no reading time.
 */
export function wordCountLabel(length: TextLength): string {
  const parts = [
    ...(length.words > 0 || !(length.characters > 0) ? [count(Math.max(0, length.words), 'word', 'words')] : []),
    ...(length.characters > 0 ? [count(length.characters, 'character', 'characters')] : [])
  ];
  const minutes = minutesToRead(length);
  return minutes ? `${parts.join(', ')}, ${minutes} min read` : parts.join(', ');
}
