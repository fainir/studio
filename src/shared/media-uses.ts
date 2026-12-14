/**
 * How the site uses a video or a recording (#5986): players that play it, and links that download it. Replacing the
 * file changes both, so whatever describes its uses says which there are.
 */
export interface MediaUses {
  players: number;
  links: number;
}

/** "1 player", "2 download links", "1 player and 1 download link". */
export function mediaUsesPhrase({ players, links }: MediaUses): string {
  const played = players ? `${players} player${players === 1 ? '' : 's'}` : '';
  const linked = links ? `${links} download link${links === 1 ? '' : 's'}` : '';
  return played && linked ? `${played} and ${linked}` : played || linked;
}

/** What a result says when only links used a file that now has another in its place. */
export function downloadLinksNow(links: number, from: string, to: string): string {
  return links === 1 ? `The download link to ${from} now downloads ${to}.` : `All ${links} download links to ${from} now download ${to}.`;
}
