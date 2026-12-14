/** The files a posts import's posts link to that it does not bring (#3876), as its review and result say them (#6194). */
import type { PostImportMissing } from './api';

/** One file left out, however many places link to it. */
export interface LostFile {
  /** Which file it is, apart from any other of the same name. */
  key: string;
  name: string;
  /** The address the first place to link it wrote. */
  ref: string;
  reason: string;
  posts: string[];
  unaddable?: 'type' | 'size';
}

const nameOf = (ref: string) => ref.split(/[?#]/)[0].split('/').pop() || ref;

/** The files of `rows`, which hold a row for each place, each file once with every post and page linking to it. */
export function lostFiles(rows: PostImportMissing[]): LostFile[] {
  const out = new Map<string, LostFile>();
  // The posts and pages already named for each file: two of one title are still two places.
  const named = new Set<string>();
  for (const m of rows) {
    if (!m.file) continue;
    const key = m.picture ?? m.ref;
    const found = out.get(key);
    const place = `${key}\n${m.item ?? m.post}`;
    const again = named.has(place);
    named.add(place);
    if (!found)
      out.set(key, {
        key,
        name: nameOf(m.ref),
        ref: m.ref,
        reason: m.problem,
        posts: [m.post],
        ...(m.unaddable ? { unaddable: m.unaddable } : {})
      });
    else {
      if (!again) found.posts.push(m.post);
      if (m.unaddable) found.unaddable ??= m.unaddable;
    }
  }
  return [...out.values()];
}

/**
 * How to keep the files left out on the new site: `added` is how many Assets may take, `refused` how many it won't
 * (not a kind it takes, or too large), which need a host of their own.
 */
export function lostFilesAdvice(added: number, refused: number): string {
  if (!refused)
    return added === 1
      ? 'To keep the file on the new site, add a usable copy of it to Assets and link to it there.'
      : 'To keep a file on the new site, add a usable copy of it to Assets and link to it there.';
  const elsewhere = (one: boolean) =>
    `to keep offering ${one ? 'it' : 'them'}, host ${one ? 'it' : 'them'} somewhere else and link to ${one ? 'it' : 'them'} there, or remove the links.`;
  if (!added) return `Assets can’t take ${refused === 1 ? 'this file' : 'these files'}: ${elsewhere(refused === 1)}`;
  return `To keep a file on the new site, add a usable copy of it to Assets and link to it there. Assets can’t take ${
    refused === 1 ? 'the one' : 'those'
  } marked “Not for Assets”: ${elsewhere(refused === 1)}`;
}
