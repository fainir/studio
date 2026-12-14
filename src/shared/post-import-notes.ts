/**
 * The note a post's review row gives for the pictures its text shows that were not found (#2131), written by the plan
 * (src/main/posts-import/plan.ts) and recognised by the review, which lists those pictures once, by file, with the
 * posts they go in, and so leaves the note off the post's own row (#5953).
 */
export const picturesNotFoundNote = (count: number, place: string) =>
  `${count === 1 ? 'A picture it shows was' : `${count} pictures it shows were`} not found in ${place}, so ${count === 1 ? 'it was' : 'they were'} left out.`;

const NOT_FOUND = /^(?:A picture it shows was|\d+ pictures it shows were) not found in .+, so (?:it was|they were) left out\.$/;

/** Whether a note is that one. */
export const isPicturesNotFoundNote = (note: string) => NOT_FOUND.test(note);

/** The note for a post's featured picture that was not found (#2131): the review lists it with the other pictures. */
export const featuredLeftNote = (ref: string, problem: string) => `Its featured picture (${ref}) was left out: ${problem}.`;

const FEATURED_LEFT = /^Its featured picture \(.+\) was left out: .+\.$/;

/** Whether a note is that one. */
export const isFeaturedLeftNote = (note: string) => FEATURED_LEFT.test(note);
