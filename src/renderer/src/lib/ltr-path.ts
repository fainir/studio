// Right-to-left letters, those of the supplementary planes (Adlam among them) included.
const RTL_LETTER = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF\u{10800}-\u{10FFF}\u{1E800}-\u{1EFFF}]/u;

/**
 * An address drawn in a left-to-right run, its segments in their order: two neighbouring ones in a right-to-left script
 * would otherwise be read as one run across the slash between them, and swap. A left-to-right mark before each slash
 * keeps them apart; an address with no right-to-left letters is unchanged.
 */
export const ltrPath = (path: string): string => (RTL_LETTER.test(path) ? path.replaceAll('/', '\u200E/') : path);
