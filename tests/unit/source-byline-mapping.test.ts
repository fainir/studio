/**
 * A synced record's byline (#6184): the mapping's Author reads one name or a list of names, in the source's order, as
 * the entry's credits written out. Nothing there credits no one, as the source says; a value that is no name or list of
 * names is refused, so a sync never clears every byline over a mapping that cannot read it. A converter gives the
 * same list as `authors`.
 */
import { describe, expect, it } from 'vitest';
import type { SourceMapping } from '@shared/types';
import { effectiveMapping } from '@shared/sources';
import { MAX_ENTRY_AUTHORS } from '@shared/authors';
import { TEXT_LIMITS } from '@shared/text-limits';
import { ghostView } from '../../src/main/sources/adapters';
import { mapRecord, MappingError, shapeConverted } from '../../src/main/sources/mapping';
import { recordProblem } from '../../src/main/sources/protocol';
import { recordHash } from '../../src/main/sources/hash';

const map = (byline: unknown, mapping: SourceMapping = { author: 'by' }) =>
  mapRecord({ id: 'p1', title: 'A', by: byline }, { externalId: 'id', title: 'title', ...mapping }, {}, 0);

describe('mapping a byline', () => {
  it('reads one name, or a list of names in order, each credited once', () => {
    expect(map('  Kamal   Bose ').authors).toEqual(['Kamal Bose']);
    expect(map(['Kamal Bose', 'Chloé Rive']).authors).toEqual(['Kamal Bose', 'Chloé Rive']);
    expect(map(['Chloé Rive', 'Kamal Bose']).authors).toEqual(['Chloé Rive', 'Kamal Bose']);
    // The same name twice, however it is spaced or cased, is one credit, where it first comes.
    expect(map(['Kamal Bose', 'Chloé Rive', 'kamal  BOSE']).authors).toEqual(['Kamal Bose', 'Chloé Rive']);
    // "Smith, Jane" is one name, as a list item or alone.
    expect(map('Smith, Jane').authors).toEqual(['Smith, Jane']);
    // A name past a credit's limit is cut to it.
    const [long] = map(['x'.repeat(200)]).authors!;
    expect(long.length).toBeLessThanOrEqual(TEXT_LIMITS.entryCredit);
  });

  it('refuses two people alike only past the longest a credit holds, rather than crediting one of them', () => {
    const shared = 'x'.repeat(TEXT_LIMITS.entryCredit);
    expect(() => map([`${shared} Ana`, `${shared} Ben`])).toThrow(`alike in their first ${TEXT_LIMITS.entryCredit} characters`);
    // The same long name twice is still one credit.
    expect(map([`${shared} Ana`, `${shared}  ana`]).authors).toHaveLength(1);
  });

  it('reads one name and a list of that one name as the same record, so switching between them changes no entry', () => {
    expect(recordHash(map('Kamal Bose'))).toBe(recordHash(map(['Kamal Bose'])));
  });

  it('credits no one for nothing there: a missing path, null, blank text or an empty list', () => {
    for (const v of [undefined, null, '', '   ', []]) expect(map(v).authors, JSON.stringify(v)).toBeUndefined();
    expect(mapRecord({ id: 'p1', title: 'A' }, { externalId: 'id', title: 'title', author: 'by' }, {}, 0)).not.toHaveProperty('authors');
  });

  it('refuses a byline that is neither a name nor a list of names, rather than clearing it', () => {
    for (const v of [
      42,
      true,
      { name: 'Kamal Bose' },
      [{ name: 'Kamal Bose' }],
      ['Kamal Bose', null],
      ['Kamal Bose', 7],
      ['Kamal Bose', '  ']
    ]) {
      expect(() => map(v), JSON.stringify(v)).toThrow(MappingError);
      expect(() => map(v), JSON.stringify(v)).toThrow('record 1’s author at by is not a name or a list of names');
    }
  });

  it('refuses more people than an entry credits, never dropping the ones past the limit', () => {
    const names = Array.from({ length: MAX_ENTRY_AUTHORS + 1 }, (_, i) => `Writer ${i + 1}`);
    expect(map(names.slice(0, MAX_ENTRY_AUTHORS)).authors).toHaveLength(MAX_ENTRY_AUTHORS);
    expect(() => map(names)).toThrow(`names more than ${MAX_ENTRY_AUTHORS} people`);
  });
});

describe('a Ghost record’s byline', () => {
  const post = {
    id: 'g1',
    title: 'Two hands',
    primary_author: { name: 'Kamal Bose' },
    authors: [{ name: 'Kamal Bose' }, { name: 'Chloé Rive' }]
  };
  const ghost = (p: unknown, own?: SourceMapping) =>
    mapRecord(ghostView(p), effectiveMapping('ghost', own), {}, 0, undefined, {}, false, own ?? {});

  it('credits every author by default, in Ghost’s order, and the primary author alone when the mapping says author', () => {
    expect(effectiveMapping('ghost', undefined).author).toBe('authors');
    expect(ghost(post).authors).toEqual(['Kamal Bose', 'Chloé Rive']);
    expect(ghost({ ...post, authors: [...post.authors].reverse() }).authors).toEqual(['Chloé Rive', 'Kamal Bose']);
    // The primary author, not the first listed.
    expect(ghost({ ...post, authors: [...post.authors].reverse() }, { author: 'author' }).authors).toEqual(['Kamal Bose']);
  });

  it('refuses an author Ghost sent with no name, by default and when the mapping reads the list', () => {
    const odd = { ...post, authors: [{ name: 'Kamal Bose' }, { slug: 'chloe' }] };
    expect(ghostView(odd).authors).toEqual(['Kamal Bose', null]);
    expect(() => ghost(odd)).toThrow(/author at authors is not a name or a list of names/);
    expect(() => ghost(odd, { author: 'authors' })).toThrow(/author at authors is not a name or a list of names/);
    // The primary author alone still reads.
    expect(ghost(odd, { author: 'author' }).authors).toEqual(['Kamal Bose']);
  });
});

describe('a record’s byline as a converter gives it', () => {
  const record = (authors: unknown) => ({ externalId: '1', title: 'A', authors });

  it('takes a list of names, and an empty list as no one', () => {
    expect(recordProblem(record(['Kamal Bose', 'Chloé Rive']))).toBeNull();
    expect(recordProblem(record(Array.from({ length: MAX_ENTRY_AUTHORS }, (_, i) => `W${i}`)))).toBeNull();
    expect(shapeConverted(record(['Kamal Bose']), {})).toEqual(record(['Kamal Bose']));
    expect(shapeConverted(record([]), {})).toEqual({ externalId: '1', title: 'A' });
    expect(recordProblem(shapeConverted(record([]), {}))).toBeNull();
  });

  it('refuses a byline that is no list of distinct one-line names, and the single author key', () => {
    for (const authors of [
      'Kamal Bose',
      [],
      [42],
      ['Kamal Bose', 'kamal bose'],
      // Alike once each run of spaces is one, as the entry is credited.
      ['AΣ\uFEFFB', 'AΣ B'],
      ['Kamal\nBose'],
      ['x'.repeat(TEXT_LIMITS.entryCredit + 1)],
      ['  ']
    ])
      expect(recordProblem(record(authors)), JSON.stringify(authors)).not.toBeNull();
    expect(recordProblem(record(Array.from({ length: MAX_ENTRY_AUTHORS + 1 }, (_, i) => `W${i}`)))).toMatch(/more than/);
    expect(recordProblem({ externalId: '1', title: 'A', author: 'Kamal Bose' })).toBe('a record has a detail no entry has');
  });
});
