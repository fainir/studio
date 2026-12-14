/**
 * The words Studio Help search compares (#5785). The same function reads the articles when the index is built and the
 * query when someone searches, so both sides always agree, and it needs no dictionary, segmenter or locale data: the
 * build's Node and the app's Electron could carry different ICU versions, and nothing here depends on either.
 *
 * - Text is compared without case, compatibility forms or accents (`Café` is `cafe`), and Arabic without its vowel
 *   marks, tatweel or the spelling variants of alef, ya and ta marbuta.
 * - A word joined by dots, hyphens or underscores (`.sql.gz`, `wp-content`, `.wpress`) is a term as written, leading dot
 *   included, and each of its parts is a term too, so `.wpress` is found by `wpress` and `.sql.gz` by `sql`.
 * - Chinese, Japanese and Korean text has no spaces between words, so a run of it is indexed as overlapping pairs of
 *   characters (`导入网站` is `导入`, `入网`, `网站`), a single character on its own as itself, and a query's run is
 *   found only where every one of its pairs is.
 * - English words lose common endings (`versions`, `importing`, `imported` are all `import`/`version`), and a short list
 *   of English words that only join a question together (`how`, `do`, `the`) is left out.
 */

/**
 * A word of a query or a document, as the terms it is found by:
 * - `word`: one plain word, `term` its stem (`version`), `raw` as written (`versions`);
 * - `joined`: words joined by hyphens or underscores or dots (`wp-content`), `term` as written, `parts` each word's stem;
 * - `extension`: a word led by a dot (`.sql.gz`, `.wpress`), `term` as written, `parts` its pieces;
 * - `cjk`: a run of Chinese, Japanese or Korean text, `term` the run, `parts` its overlapping character pairs.
 */
export interface HelpToken {
  kind: 'word' | 'joined' | 'extension' | 'cjk';
  term: string;
  raw: string;
  parts: string[];
}

const STOPWORDS: ReadonlySet<string> = new Set(
  (
    'a about an and are as at be by can could do does for from get got had has have hey how i if in into is it its me my ' +
    'of on or our please should so than that the their them then there these this those to us want was we were what ' +
    'when where which who why will with would you your'
  ).split(' ')
);

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
/** A word: letters, digits and combining marks, optionally led by a dot and joined by `.`, `-` or `_`. */
const WORD = /\.?[\p{L}\p{N}\p{M}]+(?:[._-][\p{L}\p{N}\p{M}]+)*/gu;
const CJK_RUN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+/gu;

/**
 * Text as search compares it: compatibility forms folded (full-width letters, ligatures), lower case, and non-spacing
 * marks (accents, Arabic vowel marks) left out. Hangul and other composed letters are put back together afterwards.
 */
export function normalizeHelpText(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{Mn}/gu, '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/ـ/g, '') // Arabic tatweel only stretches a word.
    .replace(/[آأإٱ]/g, 'ا') // alef with hamza or madda
    .replace(/ى/g, 'ي') // alef maksura as ya
    .replace(/ة/g, 'ه') // ta marbuta as ha
    .replace(/['’]/g, ''); // don't, Studio’s
}

/** An English word without its common endings, so `versions`, `importing` and `imported` meet their stem. */
export function stemHelpWord(word: string): string {
  if (word.length <= 3 || !/^[a-z]+$/.test(word)) return word;
  let w = word;
  if (w.endsWith('ies') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('ied') && w.length > 4) w = w.slice(0, -3) + 'y';
  else if (w.endsWith('sses')) w = w.slice(0, -2);
  else if (/(?:x|z|ch|sh|ss)es$/.test(w)) w = w.slice(0, -2);
  else if (w.endsWith('ing') && w.length - 3 >= 3) w = undouble(w.slice(0, -3));
  else if (w.endsWith('ed') && w.length - 2 >= 3) w = undouble(w.slice(0, -2));
  else if (w.endsWith('s') && !/(?:ss|us|is)$/.test(w)) w = w.slice(0, -1);
  // A silent e goes too, so `save`, `saved` and `saving` all read `sav`.
  if (w.length > 3 && w.endsWith('e')) w = w.slice(0, -1);
  return w;
}

/**
 * `running` loses one of its doubled consonants; `install`, `press` and `buzz` keep theirs, and so does a stem that would
 * be left shorter than three letters (`adding` is `add`, as `add` is).
 */
const undouble = (w: string) => (w.length > 3 && /([b-df-hj-km-np-rtv-z])\1$/.test(w) && !/(?:ll|ss|zz)$/.test(w) ? w.slice(0, -1) : w);

/** Overlapping character pairs of a run of CJK text, or the character alone. */
function bigrams(run: string): string[] {
  const chars = [...run];
  if (chars.length === 1) return chars;
  const out: string[] = [];
  for (let i = 0; i + 1 < chars.length; i++) out.push(chars[i] + chars[i + 1]);
  return out;
}

/** The plain-word term of a part: stemmed English, anything else as written. */
const termOf = (part: string) => stemHelpWord(part);

/**
 * The terms a token is indexed under: its own and its parts', or for CJK only its character pairs. A dotted name is
 * also indexed by each extension it ends with, so `backup.sql.gz` is found by `.sql.gz` and `.gz`.
 */
export function indexTermsOf(token: HelpToken): string[] {
  if (token.kind === 'cjk') return token.parts;
  if (token.kind === 'word') return [token.term];
  const extensions: string[] = [];
  for (let at = token.term.indexOf('.', 1); at > 0; at = token.term.indexOf('.', at + 1)) extensions.push(token.term.slice(at));
  return [token.term, ...extensions, ...token.parts];
}

/**
 * A label (a heading, title, alias or UI term) or a whole query as one comparable key: its words as written, case and
 * accents aside, stopwords kept and nothing stemmed, so `Save` is not `Saved`.
 */
export const helpLabelKey = (text: string): string =>
  tokenizeHelpText(text, true)
    .map((t) => t.raw)
    .join(' ');

/**
 * The words of `text` in order, each as the term it is found by. Plain stopwords are left out unless `keepStopwords`
 * is set, as it is for comparing a whole label.
 */
export function tokenizeHelpText(text: string, keepStopwords = false): HelpToken[] {
  const out: HelpToken[] = [];
  // CJK runs are set apart first, so `WordPress导入` is a word and a run, not one token.
  const spaced = normalizeHelpText(text).replace(CJK_RUN, ' $& ');
  for (const match of spaced.matchAll(WORD)) {
    const word = match[0];
    // CJK runs were spaced apart above, so a word with any CJK in it is all CJK.
    if (CJK.test(word)) {
      const run = word.replace(/^\./, '');
      out.push({ kind: 'cjk', term: run, raw: run, parts: bigrams(run) });
      continue;
    }
    const pieces = word.split(/[._-]/).filter(Boolean);
    if (word.startsWith('.')) {
      out.push({ kind: 'extension', term: word, raw: word, parts: pieces.map(termOf) });
      continue;
    }
    if (pieces.length > 1) {
      // Every part counts, stopwords too: `in-app` is not just `app`.
      out.push({ kind: 'joined', term: word, raw: word, parts: pieces.map(termOf) });
      continue;
    }
    if (!keepStopwords && STOPWORDS.has(word)) continue;
    out.push({ kind: 'word', term: termOf(word), raw: word, parts: [] });
  }
  return out;
}
