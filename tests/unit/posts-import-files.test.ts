/**
 * The files a WordPress post links to (#3876): a PDF menu, a recording, a video, beside the pictures it shows. Each one
 * in the site's uploads is brought into Assets with the post, from the folder beside the export or, when the author
 * asks, downloaded from the old site; its links download it from the new site. One the library won't take, or that
 * can't be found, is named in the review, and its links keep the old site's addresses.
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { AssetRecord, LinkValue, ProjectState, RichText } from '@shared/types';
import { createStarterState } from '@catalogue/starters';
import { applyOperations } from '@pipeline/apply';
import { normalizeLink, normalizeRichText } from '@engine/values';
import { validateState } from '@pipeline/validate';
import { validateOperation, type EditOperation } from '@shared/ops';
import { linkFromTarget, linkToTarget, richTextToPlain, spanRuns } from '@shared/richtext';
import { blocksFromDom } from '@shared/richtext-tree';
import { linkRoutes } from '@shared/archives';
import { resolveLink } from '../../src/generator/index';
import { readWordPress } from '../../src/main/posts-import/wxr';
import { readMarkdownFolder } from '../../src/main/posts-import/folder';
import { reportNotes } from '../../src/main/posts-import/notes';
import { emptyReport, htmlToRichText, readShortcodes } from '@shared/html-reader';
import { planOperations, planPostImport } from '../../src/main/posts-import/plan';
import { postImportPreview } from '../../src/main/posts-import/preview';
import { createDownloadStore, downloadPictures } from '../../src/main/posts-import/download';
import { AdapterError } from '../../src/main/sources/registry';
import type { ImageFetcher } from '../../src/main/sources/run';

const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'posts-import-files-')));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const SITE = 'https://riverside.example';
const UP = `${SITE}/wp-content/uploads/2024/05`;
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

/** A WordPress export of one post (or `type`) whose text is `body`, with `files` beside it in its uploads folder; `site`: its address, if it names one. */
function exportWith(body: string, files: Record<string, string | Buffer> = {}, site: string | null = SITE, type = 'post'): string {
  const dir = mkdtempSync(join(scratch, 'wxr-'));
  const item = `<wp:post_id>1</wp:post_id><wp:post_type>${type}</wp:post_type><title><![CDATA[Menus]]></title><link><![CDATA[${site ?? ''}/2024/05/menus/]]></link><wp:status><![CDATA[publish]]></wp:status><wp:post_date><![CDATA[2024-05-01 00:00:00]]></wp:post_date><content:encoded><![CDATA[${body}]]></content:encoded>`;
  writeFileSync(
    join(dir, 'export.xml'),
    `<?xml version="1.0"?><rss xmlns:wp="w" xmlns:content="c" xmlns:dc="d" xmlns:excerpt="e"><channel>${site ? `<link>${site}</link>` : ''}<wp:wxr_version>1.2</wp:wxr_version><item>${item}</item></channel></rss>`
  );
  for (const [name, bytes] of Object.entries(files)) {
    mkdirSync(join(dir, 'uploads', '2024', '05'), { recursive: true });
    writeFileSync(join(dir, 'uploads', '2024', '05', name), bytes);
  }
  return join(dir, 'export.xml');
}

const links = (body: RichText): Array<[string, LinkValue]> =>
  body.flatMap((b) =>
    spanRuns(b)
      .flat()
      .flatMap((s) => (s.link ? [[s.text, s.link] as [string, LinkValue]] : []))
  );
const site = (): ProjectState => createStarterState('business', 'Riverside Bakery', false);

const BODY = [
  `<p>See our <a href="${UP}/menu.pdf">menu</a>, the <a href="/wp-content/uploads/2024/05/setup.exe">installer</a> and <a href="https://supplier.example/wp-content/uploads/spec.pdf">their spec sheet</a>.</p>`,
  `<p><img src="${UP}/logo.svg" alt="Logo"></p>`,
  `[audio mp3="${UP}/talk.mp3"][/audio]`,
  `<figure class="wp-block-video"><video controls src="${UP}/tour.mp4?_=1"><source src="${UP}/tour.mp4" type="video/mp4"><a href="${UP}/tour.mp4">tour.mp4</a></video></figure>`
].join('\n');

describe('reading the files a WordPress post links to (#3876)', () => {
  it('keeps each file of the uploads a post links to or plays, found beside the export or offered for downloading', async () => {
    const path = exportWith(BODY, { 'menu.pdf': PDF, 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' });
    const source = await readWordPress(path, {});
    const uploads = realpathSync(join(path, '..', 'uploads', '2024', '05'));
    const byRef = (end: string) => source.media.find((m) => m.ref.endsWith(end))!;
    expect(byRef('menu.pdf')).toMatchObject({ file: true, path: join(uploads, 'menu.pdf'), fallback: `${UP}/menu.pdf` });
    expect(byRef('menu.pdf').problem).toBeUndefined();
    // A kind the library doesn't take is never looked for, nor offered: the review names it at once.
    expect(byRef('setup.exe')).toMatchObject({
      file: true,
      problem: 'it is a .exe file, which is not a kind of file the library takes',
      fallback: `${UP}/setup.exe`
    });
    expect(byRef('setup.exe').download).toBeUndefined();
    // An SVG drawing the post shows is a picture now.
    expect(byRef('logo.svg')).toMatchObject({ path: join(uploads, 'logo.svg') });
    expect(byRef('logo.svg').file).toBeUndefined();
    // A player's file, missing beside the export, may be downloaded when the author asks; WordPress's `?_=1` names no other file.
    expect(byRef('talk.mp3')).toMatchObject({ file: true, notFound: true, download: `${UP}/talk.mp3` });
    expect(source.media.filter((m) => m.ref.includes('tour.mp4'))).toEqual([
      expect.objectContaining({ file: true, notFound: true, download: `${UP}/tour.mp4` })
    ]);
    // Another site's file stays a link to it.
    expect(source.media.some((m) => m.ref.includes('supplier.example'))).toBe(false);

    const read = links(source.posts[0].body);
    const keyOf = (end: string) => byRef(end).key;
    expect(read).toEqual([
      ['menu', { type: 'document', target: keyOf('menu.pdf'), open: true }],
      ['installer', { type: 'document', target: keyOf('setup.exe'), open: true }],
      ['their spec sheet', { type: 'url', target: 'https://supplier.example/wp-content/uploads/spec.pdf' }],
      ['talk.mp3', { type: 'document', target: keyOf('talk.mp3'), open: true }],
      ['tour.mp4', { type: 'document', target: keyOf('tour.mp4'), open: true }]
    ]);
    // A player turned into its link is not said to be dropped, nor its closing [/audio] said to be removed, but the
    // review names the post as one to check: its players play nothing in place now (#6193).
    expect(source.posts[0].notes.join(' ')).not.toMatch(/embed|\[audio\]/i);
    expect(source.posts[0].notes).toContain(
      'An audio player and a video player no longer play in place: imported text holds no player, only links to download their files where it keeps them.'
    );
  });

  it('drops a player that names no file, as before, and reads one left open', () => {
    const opts = { image: () => null, link: (href: string) => ({ type: 'url' as const, target: href }), wordpress: { footnotes: [] } };
    const report = emptyReport();
    expect(links(htmlToRichText('<p>Listen: <audio controls></audio></p>', opts, report))).toEqual([]);
    expect(report.embeds).toEqual(['']);
    // Its own file, each source's and the link it offers a browser that plays none: each a link of its own.
    expect(
      links(htmlToRichText(`<p><video src="${UP}/a.webm"><source src="${UP}/a.mp4"><a href="${UP}/a.ogv">Download</a>`, opts))
    ).toEqual([
      ['a.webm', { type: 'url', target: `${UP}/a.webm` }],
      ['a.mp4', { type: 'url', target: `${UP}/a.mp4` }],
      ['a.ogv', { type: 'url', target: `${UP}/a.ogv` }]
    ]);
    expect(links(htmlToRichText(`<p><audio controls><a href="${UP}/b.mp3">b</a></audio></p>`, opts))).toEqual([
      ['b.mp3', { type: 'url', target: `${UP}/b.mp3` }]
    ]);
    // WordPress's own `?_=N` names no other file, before a fragment too; many repeats never crowd out another file.
    const repeats = Array.from({ length: 20 }, (_, i) => `<source src="${UP}/c.mp3?_=${i}#t=5">`).join('');
    expect(links(htmlToRichText(`<p><audio src="${UP}/c.mp3?_=1#t=5">${repeats}<source src="${UP}/c.ogg"></audio></p>`, opts))).toEqual([
      ['c.mp3', { type: 'url', target: `${UP}/c.mp3#t=5` }],
      ['c.ogg', { type: 'url', target: `${UP}/c.ogg` }]
    ]);
    // Outside a WordPress post (a Markdown folder's), a player is left out as it always was.
    expect(links(htmlToRichText(`<p><video src="${UP}/a.webm"></video></p>`, { image: () => null, link: opts.link }))).toEqual([]);
  });
});

describe('naming the WordPress players that became download links (#6193)', () => {
  const opts = { image: () => null, link: (href: string) => ({ type: 'url' as const, target: href }), wordpress: { footnotes: [] } };
  const VIDEO = `<figure class="wp-block-video"><video controls poster="${UP}/beacon.jpg" src="${UP}/beacon-pattern.mp4"><track src="${UP}/beacon.vtt" kind="captions" srclang="en" label="English" default/></video><figcaption class="wp-element-caption">The beacon</figcaption></figure>`;

  it('counts each player kept as links, the posters its videos showed, and the text tracks it offered', () => {
    const report = emptyReport();
    const body = htmlToRichText(
      [
        '<p>Enable captions to follow the signal.</p>',
        VIDEO,
        `<details><summary>Recording</summary><figure class="wp-block-audio"><audio controls src="${UP}/oral-history.mp3"><track src="${UP}/oral-history.vtt"></audio></figure></details>`,
        // A track of data for scripts is no reader's, and never crowds out one that is; one named twice is named once.
        `<video src="${UP}/b.mp4">${`<track src="${UP}/b.json" kind="metadata">`.repeat(25)}<track src="${UP}/beacon.vtt"><track src="${UP}/b-fr.vtt" kind="subtitles"></video>`,
        // A video without a poster shows none; a track outside any player is no player's.
        `<video src="${UP}/c.mp4"></video><p><track src="${UP}/stray.vtt"></p>`
      ].join('\n'),
      opts,
      report
    );
    // The download links stay, the caption under the player with them.
    expect(links(body).map(([text]) => text)).toEqual(['beacon-pattern.mp4', 'oral-history.mp3', 'b.mp4', 'c.mp4']);
    expect(richTextToPlain(body)).toContain('The beacon');
    expect(report.players).toEqual({ audio: 1, video: 3, posters: 1 });
    expect(report.tracks).toEqual([`${UP}/beacon.vtt`, `${UP}/oral-history.vtt`, `${UP}/b-fr.vtt`]);
    expect(report.embeds).toEqual([]);
  });

  it('names a [video] shortcode’s player, its poster and the tracks it holds, where its links are kept', () => {
    const report = emptyReport();
    const body = htmlToRichText(
      [
        `[video mp4="${UP}/c.mp4" poster="${UP}/c.jpg"]<track src="${UP}/c.vtt" kind="captions" srclang="en"><track src="${UP}/c.json" kind="metadata">[/video]`,
        `[video src="${UP}/e.mp4"][/video] <track src="${UP}/after.vtt">`,
        `[audio src="${UP}/d.mp3"][/audio]`,
        // A player that names no file is left out, as it says already, with its tracks.
        `<audio controls><track src="${UP}/lost.vtt"></audio>`,
        // One in a comment is never read, nor are its links kept.
        `<!-- [video mp4="${UP}/hidden.mp4" poster="${UP}/h.jpg"]<track src="${UP}/hidden.vtt">[/video] -->`
      ].join('\n\n'),
      { ...opts, autop: true, shortcodes: true },
      report
    );
    expect(links(body).map(([text]) => text)).toEqual(['c.mp4', 'e.mp4', 'd.mp3']);
    expect(report.players).toEqual({ audio: 1, video: 2, posters: 1 });
    expect(report.tracks).toEqual([`${UP}/c.vtt`]);
    expect(report.embeds).toEqual(['']);
  });

  it('says on each post and page which players and captions no longer play or show, a track the player alone named included', async () => {
    const source = await readWordPress(exportWith(`<!-- wp:video -->\n${VIDEO}\n<!-- /wp:video -->`), {});
    expect(source.posts[0].notes).toEqual([
      'A video player no longer plays in place: imported text holds no player, only links to download its files where it keeps them, and a video’s poster is left out.',
      'Left out a text track of its media (beacon.vtt): a download link shows no captions or subtitles. Put its words in the text if visitors need them.'
    ]);
    const page = await readWordPress(
      exportWith(
        `<p>Listen:</p>[audio mp3="${UP}/a.mp3"]<track src="${UP}/a.vtt">[/audio]<p>And:</p><audio controls src="${UP}/b.mp3"></audio>`,
        {},
        SITE,
        'page'
      ),
      {},
      () => undefined,
      undefined,
      true
    );
    expect(page.pages?.[0].notes).toEqual([
      '2 audio players no longer play in place: imported text holds no player, only links to download their files where it keeps them.',
      'Left out a text track of its media (a.vtt): a download link shows no captions or subtitles. Put its words in the text if visitors need them.'
    ]);
  });

  it('names many tracks by the first three, telling apart two of one name by their folders', () => {
    const report = emptyReport();
    const tracks = ['a', 'b', 'c', 'd', 'e'].map((n) => `<track src="${UP}/${n}.vtt">`).join('');
    htmlToRichText(
      `<video src="${UP}/v.mp4">${tracks}</video><video poster="${UP}/p.jpg" src="${UP}/w.mp4"></video><video poster="${UP}/q.jpg" src="${UP}/x.mp4"></video>`,
      opts,
      report
    );
    expect(reportNotes(report)).toEqual([
      '3 video players no longer play in place: imported text holds no player, only links to download their files where it keeps them, and 2 videos’ posters are left out.',
      'Left out 5 text tracks of its media (a.vtt, b.vtt, c.vtt and 2 more): a download link shows no captions or subtitles. Put their words in the text if visitors need them.'
    ]);
    // Two of one name are told apart by as much of their paths as it takes, never by an address's name and password.
    const twins = emptyReport();
    htmlToRichText(
      `<video src="${UP}/v.mp4"><track src="${UP}/en/a/captions.vtt"><track src="${UP}/fr/a/captions.vtt"><track src="https://ann:secret@cdn.example/captions.vtt"></video>`,
      opts,
      twins
    );
    expect(reportNotes(twins)[1]).toContain('(en/a/captions.vtt, fr/a/captions.vtt, captions.vtt)');
    expect(reportNotes(twins).join(' ')).not.toContain('secret');
    // Nor one a browser reads past more slashes, however deep the paths that share a name.
    const deep = emptyReport();
    const folders = Array.from({ length: 5000 }, () => 'x').join('/');
    htmlToRichText(
      `<video src="${UP}/v.mp4"><track src="https:///ann:secret@cdn.example/a/captions.vtt"><track src="https:/\t/bo:hidden@cdn.example/a/captions.vtt"><track src="${UP}/a/captions.vtt"><track src="https://cdn.example/1/${folders}/captions.vtt"><track src="https://cdn.example/2/${folders}/captions.vtt"></video>`,
      opts,
      deep
    );
    expect(reportNotes(deep).join(' ')).not.toMatch(/secret|hidden/);
    expect(deep.tracks).toHaveLength(5);
    // A report names at most 20 tracks.
    const many = emptyReport();
    const all = Array.from({ length: 25 }, (_, i) => `<track src="${UP}/t${i}.vtt">`).join('');
    htmlToRichText(`<video src="${UP}/v.mp4">${all}</video>`, opts, many);
    expect(many.tracks).toHaveLength(20);
  });

  it('reads a shortcode’s tracks as a browser would, once however its players nest, and never a mark a post writes itself', () => {
    const report = emptyReport();
    const nested = `${`[video src="${UP}/n.mp4"]`.repeat(30)}<track label="A > B" src="${UP}/n.vtt"><!-- <track src="${UP}/old.vtt"> -->${'[/video]'.repeat(30)}`;
    const body = htmlToRichText(nested, { ...opts, autop: true, shortcodes: true }, report);
    expect(report.players.video).toBe(30);
    expect(report.tracks).toEqual([`${UP}/n.vtt`]);
    // A track before a player nested in its own is the outer player's, and still named.
    const outer = emptyReport();
    htmlToRichText(
      `[video src="${UP}/o.mp4"]<track src="${UP}/outer.vtt">[video src="${UP}/i.mp4"]<track src="${UP}/inner.vtt">[/video]<track src="${UP}/late.vtt">[/video]`,
      { ...opts, autop: true, shortcodes: true },
      outer
    );
    expect(outer.tracks).toEqual([`${UP}/outer.vtt`, `${UP}/inner.vtt`, `${UP}/late.vtt`]);
    expect(links(body)).toHaveLength(30);
    // Its track is read once, not once for each player around it: the text keeps it, and one mark names it.
    expect(readShortcodes(nested, emptyReport()).match(/n\.vtt/g)).toHaveLength(2);
    // One in a template is never read; a post's own markup can't pass for a player.
    const own = emptyReport();
    htmlToRichText(
      `<template>[video src="${UP}/t.mp4"][/video]</template><p data-siteorigin-shortcode-player="video">Not one.</p><track data-siteorigin-shortcode-track src="${UP}/x.vtt">`,
      { ...opts, autop: true, shortcodes: true },
      own
    );
    expect([own.players, own.tracks]).toEqual([{ audio: 0, video: 0, posters: 0 }, []]);
  });
});

describe('which links are to the site’s own uploads (#3876)', () => {
  it('reads an old http:// link to the site as its https:// one, and a file named with a # by its escaped address', async () => {
    const path = exportWith(
      `<p><a href="http://riverside.example/wp-content/uploads/2024/05/menu.pdf">menu</a> <a href="${UP}/menu%23winter.pdf">winter</a> <a href="${UP}/guide.pdf#page=3">page 3</a></p>`,
      { 'menu.pdf': PDF, 'menu#winter.pdf': PDF }
    );
    const source = await readWordPress(path, {});
    const uploads = realpathSync(join(path, '..', 'uploads', '2024', '05'));
    expect(source.media.map((m) => [m.path, m.fallback, m.problem])).toEqual([
      [join(uploads, 'menu.pdf'), `${UP}/menu.pdf`, undefined],
      [join(uploads, 'menu#winter.pdf'), `${UP}/menu%23winter.pdf`, undefined],
      // One not beside the export: the page it opened at is its link's own (#6192), kept should it go to the old site.
      [undefined, `${UP}/guide.pdf`, expect.any(String)]
    ]);
    expect(source.media[2].download).toBe(`${UP}/guide.pdf`);
    expect(links(source.posts[0].body).map(([, l]) => [l.type, l.fragment])).toEqual([
      ['document', undefined],
      ['document', undefined],
      ['document', 'page=3']
    ]);
  });

  it('never keeps a user name or password an upload’s address was written with', async () => {
    const source = await readWordPress(
      exportWith('<p><a href="https://ann:secret@riverside.example/wp-content/uploads/2024/05/price-list.pdf">prices</a></p>'),
      {}
    );
    expect(source.media.map((m) => [m.ref, m.fallback])).toEqual([[`${UP}/price-list.pdf`, `${UP}/price-list.pdf`]]);
    const { state } = applyOperations(site(), planOperations(planPostImport(site(), source, '2026-11-24'), new Map(), []));
    expect(JSON.stringify(Object.values(state.collections.posts.entries)[0].body)).not.toContain('secret');
  });

  it('never takes another host named without a scheme for the site, when the export names no address', async () => {
    const source = await readWordPress(
      exportWith(
        '<p><a href="//cdn.example/wp-content/uploads/spec.pdf">spec</a> <a href="/wp-content/uploads/2024/05/menu.pdf">menu</a></p>',
        { 'menu.pdf': PDF },
        null
      ),
      {}
    );
    expect(source.media.map((m) => m.ref)).toEqual(['/wp-content/uploads/2024/05/menu.pdf']);
    expect(links(source.posts[0].body).map(([text, l]) => [text, l.type])).not.toContainEqual(['spec', 'document']);
  });
});

describe('a Markdown folder’s links to library files (#3876)', () => {
  it('keeps only the words of a link to a file of the project the post was written for', async () => {
    const dir = mkdtempSync(join(scratch, 'md-'));
    writeFileSync(
      join(dir, 'a.md'),
      '---\ntitle: A\ndate: 2024-04-04\n---\nGet [the guide](document:a_guide) or [the site](https://example.com).'
    );
    const source = await readMarkdownFolder(dir, {});
    expect(links(source.posts[0].body)).toEqual([['the site', { type: 'url', target: 'https://example.com' }]]);
    expect(JSON.stringify(source.posts[0].body)).toContain('the guide');
  });
});

describe('planning and importing the files a post links to (#3876)', () => {
  it('names each file left out in the review, and points the links at the library or the old site', async () => {
    const source = await readWordPress(exportWith(BODY, { 'menu.pdf': PDF, 'logo.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>' }), {});
    const s = site();
    const plan = planPostImport(s, source, '2026-11-24');
    expect(plan.problems).toEqual([]);
    expect(plan.missing.map((m) => [m.ref.split('/').pop(), m.file ?? false, m.download !== undefined])).toEqual([
      ['setup.exe', true, false],
      ['talk.mp3', true, true],
      ['tour.mp4', true, true]
    ]);
    const preview = postImportPreview('r', plan);
    expect(preview).toMatchObject({ pictures: 1, files: 1, missingCount: 0, missingFileCount: 3, downloads: { offered: 2, files: 2 } });

    // The PDF and the drawing as the library adds them; the rest not added.
    const menu = plan.media.find((m) => m.ref.endsWith('menu.pdf'))!;
    const logo = plan.media.find((m) => m.ref.endsWith('logo.svg'))!;
    const assets: AssetRecord[] = [
      {
        id: 'a_menu',
        name: 'menu',
        file: 'static/assets/menu-1a2b3c4d.pdf',
        mime: 'application/pdf',
        bytes: PDF.length,
        hash: 'h1',
        kind: 'document',
        originalName: 'menu.pdf',
        createdAt: '2026-01-01T00:00:00.000Z'
      },
      {
        id: 'a_logo',
        name: 'logo',
        file: 'static/assets/logo-5e6f7a8b.svg',
        mime: 'image/svg+xml',
        bytes: 40,
        hash: 'h2',
        kind: 'image',
        createdAt: '2026-01-01T00:00:00.000Z'
      }
    ];
    const ops = planOperations(
      plan,
      new Map([
        [menu.key, 'a_menu'],
        [logo.key, 'a_logo']
      ]),
      assets
    );
    const checked = ops.map((op) => {
      const v = validateOperation(op);
      expect(v).toMatchObject({ ok: true });
      return (v as { op: EditOperation }).op;
    });
    const { state } = applyOperations(s, checked);
    const entry = Object.values(state.collections.posts.entries)[0];
    expect(links(entry.body as RichText)).toEqual([
      // A plain link to it opens it, as it did on the old site (#6192).
      ['menu', { type: 'document', target: 'a_menu', open: true }],
      ['installer', { type: 'url', target: `${UP}/setup.exe` }],
      ['their spec sheet', { type: 'url', target: 'https://supplier.example/wp-content/uploads/spec.pdf' }],
      ['talk.mp3', { type: 'url', target: `${UP}/talk.mp3` }],
      ['tour.mp4', { type: 'url', target: `${UP}/tour.mp4` }]
    ]);
    expect(validateState(state).filter((d) => d.code === 'LINK_BROKEN')).toEqual([]);
    // The site downloads the PDF from its own folder, under the name it was imported with.
    expect(resolveLink({ type: 'document', target: 'a_menu' }, { state } as Parameters<typeof resolveLink>[1])).toMatchObject({
      href: '/assets/menu-1a2b3c4d.pdf',
      download: 'menu.pdf'
    });
    // A recording's and a video's the same way; a picture's never.
    const files = structuredClone(state);
    files.assets.assets.a_talk = {
      id: 'a_talk',
      name: 'talk',
      file: 'static/assets/talk-1a2b3c4d.mp3',
      mime: 'audio/mpeg',
      bytes: 10,
      hash: 'h3',
      kind: 'audio',
      originalName: 'talk.mp3',
      createdAt: ''
    } as AssetRecord;
    files.assets.assets.a_tour = {
      id: 'a_tour',
      name: 'tour',
      file: 'static/assets/tour-1a2b3c4d.mp4',
      mime: 'video/mp4',
      bytes: 10,
      hash: 'h4',
      kind: 'video',
      originalName: 'tour.mp4',
      createdAt: ''
    } as AssetRecord;
    const ctx = { state: files } as Parameters<typeof resolveLink>[1];
    expect(resolveLink({ type: 'document', target: 'a_talk' }, ctx)).toMatchObject({
      href: '/assets/talk-1a2b3c4d.mp3',
      download: 'talk.mp3'
    });
    expect(resolveLink({ type: 'document', target: 'a_tour' }, ctx)).toMatchObject({
      href: '/assets/tour-1a2b3c4d.mp4',
      download: 'tour.mp4'
    });
    expect(resolveLink({ type: 'document', target: 'a_logo' }, ctx)).toBeNull();
  });

  it('keeps a link whose file could not be added at its old address, and a relative one with none as its words', async () => {
    const source = await readWordPress(exportWith(`<p><a href="${UP}/menu.pdf" target="_blank">menu</a></p>`, { 'menu.pdf': PDF }), {});
    const plan = planPostImport(site(), source, '2026-11-24');
    const { state } = applyOperations(site(), planOperations(plan, new Map(), []));
    expect(links(Object.values(state.collections.posts.entries)[0].body as RichText)).toEqual([
      ['menu', { type: 'url', target: `${UP}/menu.pdf`, newTab: true }]
    ]);

    // An export that names no site address: a missing file's relative link has nowhere to go, and keeps its words.
    const relative = await readWordPress(exportWith('<p>Our <a href="/wp-content/uploads/2024/05/menu.pdf">menu</a>.</p>', {}, null), {});
    expect(relative.media).toEqual([expect.objectContaining({ file: true, notFound: true })]);
    expect(relative.media[0].fallback).toBeUndefined();
    const lost = applyOperations(site(), planOperations(planPostImport(site(), relative, '2026-11-24'), new Map(), [])).state;
    const body = Object.values(lost.collections.posts.entries)[0].body as RichText;
    expect(links(body)).toEqual([]);
    expect(JSON.stringify(body)).toContain('menu');
  });
});

describe('a link to a page of a PDF (#6192)', () => {
  const doc = (id: string, name: string): AssetRecord => ({
    id,
    name,
    file: `static/assets/${name}-1a2b3c4d.pdf`,
    mime: 'application/pdf',
    bytes: PDF.length,
    hash: `h-${id}`,
    kind: 'document',
    originalName: `${name}.pdf`,
    createdAt: '2026-01-01T00:00:00.000Z'
  });

  it('opens the file at the page it named, with its query, and downloads it only where the link said to', async () => {
    const source = await readWordPress(
      exportWith(
        [
          `<p>Open the map on <a href="${UP}/beacon-programme.pdf#page=2">page 2</a>.</p>`,
          `<p>Or in <a href="${UP}/beacon-listening-guide.pdf?edition=large#page=2">large print</a>.</p>`,
          `<p>The <a href="${UP}/beacon-programme.pdf">programme</a>, to <a href="${UP}/beacon-programme.pdf" download>keep</a>, and the <a href="${UP}/beacon-listening-guide.pdf" target="_blank" download="guide.pdf">guide</a>.</p>`
        ].join('\n'),
        { 'beacon-programme.pdf': PDF, 'beacon-listening-guide.pdf': PDF }
      ),
      {}
    );
    // Every link to a file finds it beside the export: its query and fragment are no part of which file it is, so each
    // file is one row of the review, its old address bare.
    expect(source.media.every((m) => m.path && !m.problem)).toBe(true);
    expect(source.media.map((m) => m.fallback)).toEqual([`${UP}/beacon-programme.pdf`, `${UP}/beacon-listening-guide.pdf`]);
    const plan = planPostImport(site(), source, '2026-11-24');
    const ids = new Map(plan.media.map((m) => [m.key, m.ref.includes('programme') ? 'a_programme' : 'a_guide']));
    const ops = planOperations(plan, ids, [doc('a_programme', 'beacon-programme'), doc('a_guide', 'beacon-listening-guide')]);
    const checked = ops.map((op) => {
      const v = validateOperation(op);
      expect(v).toMatchObject({ ok: true });
      return (v as { op: EditOperation }).op;
    });
    const { state } = applyOperations(site(), checked);
    const read = links(Object.values(state.collections.posts.entries)[0].body as RichText);
    expect(read).toEqual([
      ['page 2', { type: 'document', target: 'a_programme', open: true, fragment: 'page=2' }],
      ['large print', { type: 'document', target: 'a_guide', open: true, query: '?edition=large', fragment: 'page=2' }],
      ['programme', { type: 'document', target: 'a_programme', open: true }],
      ['keep', { type: 'document', target: 'a_programme' }],
      ['guide', { type: 'document', target: 'a_guide' }]
    ]);
    const ctx = { state } as Parameters<typeof resolveLink>[1];
    const resolved = read.map(([, l]) => resolveLink(l, ctx));
    expect(resolved).toEqual([
      { href: '/assets/beacon-programme-1a2b3c4d.pdf#page=2', mime: 'application/pdf' },
      { href: '/assets/beacon-listening-guide-1a2b3c4d.pdf?edition=large#page=2', mime: 'application/pdf' },
      { href: '/assets/beacon-programme-1a2b3c4d.pdf', mime: 'application/pdf' },
      { href: '/assets/beacon-programme-1a2b3c4d.pdf', download: 'beacon-programme.pdf' },
      { href: '/assets/beacon-listening-guide-1a2b3c4d.pdf', download: 'beacon-listening-guide.pdf' }
    ]);
    expect(validateState(state).filter((d) => d.code === 'LINK_BROKEN')).toEqual([]);
  });

  it('finds one file for every link to it by a relative address, whatever its query and fragment', async () => {
    const source = await readWordPress(
      exportWith(
        '<p><a href="/wp-content/uploads/2024/05/beacon-programme.pdf?edition=large#page=2">map</a> <a href="/wp-content/uploads/2024/05/beacon-programme.pdf">all</a></p>',
        { 'beacon-programme.pdf': PDF },
        null
      ),
      {}
    );
    expect(source.media.map((m) => m.ref)).toEqual(['/wp-content/uploads/2024/05/beacon-programme.pdf']);
    expect(links(source.posts[0].body).map(([, l]) => [l.query, l.fragment])).toEqual([
      ['?edition=large', 'page=2'],
      [undefined, undefined]
    ]);
  });

  it('keeps the page a link named on the old address of a file it could not add, and its new tab', async () => {
    const source = await readWordPress(
      exportWith(
        `<p><a href="${UP}/beacon-programme.pdf?edition=large#page=2" target="_blank">map</a> <a href="${UP}/beacon-programme.pdf#page=3">plan</a> <a href="${UP}/beacon-programme.pdf">all</a></p>`
      ),
      {}
    );
    const { state } = applyOperations(site(), planOperations(planPostImport(site(), source, '2026-11-24'), new Map(), []));
    expect(links(Object.values(state.collections.posts.entries)[0].body as RichText)).toEqual([
      ['map', { type: 'url', target: `${UP}/beacon-programme.pdf?edition=large#page=2`, newTab: true }],
      ['plan', { type: 'url', target: `${UP}/beacon-programme.pdf#page=3` }],
      ['all', { type: 'url', target: `${UP}/beacon-programme.pdf` }]
    ]);
  });

  it('reads a page’s rendered link back as the link it was, opening or downloading', () => {
    const s = site();
    s.assets.assets.a_programme = doc('a_programme', 'beacon-programme');
    const routes = linkRoutes(s);
    // As the canvas sends an edited text: each anchor with whether it had a download attribute.
    const read = (href: string, download: boolean, newTab = false) =>
      links(
        blocksFromDom(
          [{ tag: 'p', children: [{ tag: 'a', href, download, ...(newTab ? { newTab } : {}), children: ['map'] }] }],
          {},
          undefined,
          {},
          routes
        ).blocks
      )[0]?.[1];
    expect(read('/assets/beacon-programme-1a2b3c4d.pdf?edition=large#page=2', false, true)).toEqual({
      type: 'document',
      target: 'a_programme',
      open: true,
      query: '?edition=large',
      fragment: 'page=2',
      newTab: true
    });
    expect(read('/assets/beacon-programme-1a2b3c4d.pdf', true)).toEqual({ type: 'document', target: 'a_programme' });
    // Its text form says all of it, whatever the anchor: the writer's own links are written so.
    const open: LinkValue = {
      type: 'document',
      target: 'a_programme',
      open: true,
      query: '?edition=large',
      fragment: 'page=2',
      newTab: true
    };
    expect(linkToTarget(open, {})).toBe('document:open/a_programme?edition=large#page=2');
    expect(linkFromTarget('document:open/a_programme?edition=large#page=2', {}, true)).toEqual(open);
    expect(read('document:a_programme#page=2', false)).toEqual({ type: 'document', target: 'a_programme', fragment: 'page=2' });
    const stored = normalizeRichText([{ type: 'p', spans: [{ text: 'map', link: open }] }], s, 'text');
    expect(stored).toEqual([{ type: 'p', spans: [{ text: 'map', link: open }] }]);
    // Read back in the very order it is stored, as Posts Live compares them.
    expect(JSON.stringify(read('/assets/beacon-programme-1a2b3c4d.pdf?edition=large#page=2', false, true))).toBe(
      JSON.stringify(links(stored)[0][1])
    );
    // Written as text, with its new tab, as the rich text field applies it.
    expect(links(normalizeRichText('[map](document:open/a_programme?edition=large#page=2 "new tab")', s, 'text'))).toEqual([['map', open]]);
    // A download opens no tab of its own.
    const tabbed: LinkValue = { type: 'document', target: 'a_programme', newTab: true };
    expect(links(normalizeRichText([{ type: 'p', spans: [{ text: 'map', link: tabbed }] }], s, 'text'))).toEqual([
      ['map', { type: 'document', target: 'a_programme' }]
    ]);
  });
});

describe('downloading the files a post links to (#3876)', () => {
  const fetcher =
    (answers: Record<string, { mime: string; bytes: Uint8Array }>): ImageFetcher =>
    async (url, _max, _signal, check) => {
      const refused = check(url);
      if (refused) throw new AdapterError('image', refused);
      const a = answers[url];
      if (!a) throw new AdapterError('image', 'a picture could not be loaded (404)');
      return { ...a, size: a.bytes.byteLength };
    };

  it('keeps a file only when its server says it is the kind its address names, and it is no web page', async () => {
    const store = await createDownloadStore(realpathSync(mkdtempSync(join(scratch, 'dl-'))));
    const page = new TextEncoder().encode('<!DOCTYPE html><html><body>Not found</body></html>');
    const fetchImage = fetcher({
      [`${UP}/menu.pdf`]: { mime: 'application/pdf', bytes: new Uint8Array(PDF) },
      [`${UP}/talk.mp3`]: { mime: 'text/html; charset=utf-8', bytes: page },
      [`${UP}/price-list.pdf`]: { mime: 'application/octet-stream', bytes: page },
      [`${UP}/tour.mp4`]: { mime: 'video/mp4', bytes: new Uint8Array(0) },
      [`${UP}/logo.svg`]: { mime: 'image/svg+xml', bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>') },
      // A server that names no type sends the file itself, or a login page behind a byte-order mark and a comment.
      [`${UP}/hours.pdf`]: { mime: 'application/octet-stream', bytes: new Uint8Array(PDF) },
      [`${UP}/stock.csv`]: {
        mime: 'application/octet-stream',
        bytes: new Uint8Array([
          0xef,
          0xbb,
          0xbf,
          ...new TextEncoder().encode('<!-- cache -->\n<!DOCTYPE html><html><body>Sign in</body></html>')
        ])
      }
    });
    const urls = [
      `${UP}/menu.pdf`,
      `${UP}/talk.mp3`,
      `${UP}/price-list.pdf`,
      `${UP}/tour.mp4`,
      `${UP}/logo.svg`,
      `${UP}/hours.pdf`,
      `${UP}/stock.csv`
    ];
    await downloadPictures(store, urls, { signal: new AbortController().signal, fetchImage });
    const got = urls.map((u) => store.outcomes.get(u));
    expect(got[0]).toEqual({ path: expect.stringMatching(/menu\.pdf$/) });
    expect(got.slice(1, 4)).toEqual([
      { problem: 'riverside.example sent text/html, not the MP3 audio its address names' },
      { problem: 'riverside.example sent a web page instead of the file' },
      { problem: 'it arrived empty' }
    ]);
    expect(got[4]).toEqual({ path: expect.stringMatching(/logo\.svg$/) });
    expect(got[5]).toEqual({ path: expect.stringMatching(/hours\.pdf$/) });
    expect(readFileSync((got[5] as { path: string }).path).equals(PDF)).toBe(true);
    expect(got[6]).toEqual({ problem: 'riverside.example sent a web page instead of the file' });
    rmSync(store.dir, { recursive: true, force: true });
  });
});

describe('links to library files in text (#3876)', () => {
  const withFiles = () => {
    const s = site();
    s.assets.assets.a_talk = {
      id: 'a_talk',
      name: 'talk',
      file: 'static/assets/talk-1a2b3c4d.mp3',
      mime: 'audio/mpeg',
      bytes: 10,
      hash: 'h',
      kind: 'audio',
      createdAt: ''
    } as AssetRecord;
    s.assets.assets.a_tour = {
      id: 'a_tour',
      name: 'tour',
      file: 'static/assets/tour-1a2b3c4d.mp4',
      mime: 'video/mp4',
      bytes: 10,
      hash: 't',
      kind: 'video',
      createdAt: ''
    } as AssetRecord;
    s.assets.assets.a_pic = {
      id: 'a_pic',
      name: 'pic',
      file: 'static/assets/pic-1a2b3c4d.jpg',
      mime: 'image/jpeg',
      bytes: 10,
      hash: 'p',
      kind: 'image',
      createdAt: ''
    } as AssetRecord;
    return s;
  };

  it('keeps a download link in any text, to a document, a recording or a video, never to a picture', () => {
    const s = withFiles();
    const text = (target: string) => [{ type: 'p', spans: [{ text: 'Listen', link: { type: 'document', target } }] }];
    expect(normalizeRichText(text('a_talk'), s, 'Text')).toEqual([
      { type: 'p', spans: [{ text: 'Listen', link: { type: 'document', target: 'a_talk' } }] }
    ]);
    expect(normalizeRichText('[Listen](document:a_talk)', s, 'Text')).toEqual([
      { type: 'p', spans: [{ text: 'Listen', link: { type: 'document', target: 'a_talk' } }] }
    ]);
    expect(normalizeRichText(text('a_tour'), s, 'Text')).toEqual(text('a_tour'));
    expect(() => normalizeRichText(text('a_pic'), s, 'Text')).toThrow(/is not in the library/);
    // The token every editor writes reads back as the same link, whose file the project then checks.
    expect(linkFromTarget('document:a_tour', {})).toEqual({ type: 'document', target: 'a_tour' });
    expect(linkFromTarget('document:../x', {})).toBeNull();
  });

  it('reads a download back from the address a page shows it at, as text edited on the page sends it', () => {
    const s = withFiles();
    expect(linkFromTarget('/assets/talk-1a2b3c4d.mp3', {}, false, undefined, {}, linkRoutes(s))).toEqual({
      type: 'document',
      target: 'a_talk'
    });
    expect(linkFromTarget('/assets/tour-1a2b3c4d.mp4', {}, false, undefined, {}, linkRoutes(s))).toEqual({
      type: 'document',
      target: 'a_tour'
    });
    // A picture's file is no download.
    expect(linkFromTarget('/assets/pic-1a2b3c4d.jpg', {}, false, undefined, {}, linkRoutes(s))).toBeNull();
  });
});

describe('a WordPress File block’s two actions (#6191)', () => {
  const fileBlock = (file: string, title: string, button?: string) =>
    `<!-- wp:file {"id":7,"href":"${UP}/${file}"} --><div class="wp-block-file"><a id="wp-block-file--media-7" href="${UP}/${file}">${title}</a>${
      button
        ? `<a href="${UP}/${file}" class="wp-block-file__button wp-element-button" download aria-describedby="wp-block-file--media-7">${button}</a>`
        : ''
    }</div><!-- /wp:file -->`;

  it('keeps the title and the download button as two links, each with its own name and action', async () => {
    const path = exportWith(fileBlock('guide.pdf', 'Pier listening guide (PDF)', 'Save guide'), { 'guide.pdf': PDF });
    const source = await readWordPress(path, {});
    const key = source.media.find((m) => m.ref.endsWith('guide.pdf'))!.key;
    expect(links(source.posts[0].body)).toEqual([
      ['Pier listening guide (PDF)', { type: 'document', target: key, open: true }],
      ['Save guide', { type: 'document', target: key }]
    ]);
  });

  it('keeps a title with the download button off opening its file', async () => {
    const path = exportWith(fileBlock('guide.pdf', 'Pier listening guide (PDF)'), { 'guide.pdf': PDF });
    const source = await readWordPress(path, {});
    const key = source.media.find((m) => m.ref.endsWith('guide.pdf'))!.key;
    expect(links(source.posts[0].body)).toEqual([['Pier listening guide (PDF)', { type: 'document', target: key, open: true }]]);
  });
});

describe('what the site does with a File block’s two actions (#6191)', () => {
  const block = (file: string, title: string, button: string) =>
    `<div class="wp-block-file"><a id="wp-block-file--media-7" href="${UP}/${file}">${title}</a><a href="${UP}/${file}" class="wp-block-file__button wp-element-button" download aria-describedby="wp-block-file--media-7">${button}</a></div>`;
  const asset = (id: string): AssetRecord => ({
    id,
    name: 'guide',
    file: 'static/assets/guide-1a2b3c4d.pdf',
    mime: 'application/pdf',
    bytes: PDF.length,
    hash: 'h1',
    kind: 'document',
    originalName: 'guide.pdf',
    createdAt: '2026-01-01T00:00:00.000Z'
  });
  const imported = async (files: Record<string, Buffer>) => {
    const s = site();
    const source = await readWordPress(exportWith(block('guide.pdf', 'Pier guide', 'Save guide'), files), {});
    const plan = planPostImport(s, source, '2026-12-14');
    const ops = planOperations(
      plan,
      new Map(Object.keys(files).length ? [[source.media[0].key, 'a_guide']] : []),
      Object.keys(files).length ? [asset('a_guide')] : []
    ).map((op) => (validateOperation(op) as { op: EditOperation }).op);
    const { state } = applyOperations(s, ops);
    return { state, body: Object.values(state.collections.posts.entries)[0].body as RichText };
  };

  it('opens the file from its title and downloads it from its button', async () => {
    const { state, body } = await imported({ 'guide.pdf': PDF });
    const [title, button] = links(body);
    expect([title, button]).toEqual([
      ['Pier guide', { type: 'document', target: 'a_guide', open: true }],
      ['Save guide', { type: 'document', target: 'a_guide' }]
    ]);
    const ctx = { state } as Parameters<typeof resolveLink>[1];
    expect(resolveLink(title[1], ctx)).toEqual({ href: '/assets/guide-1a2b3c4d.pdf', mime: 'application/pdf' });
    expect(resolveLink(button[1], ctx)).toEqual({ href: '/assets/guide-1a2b3c4d.pdf', download: 'guide.pdf' });
    expect(validateState(state).filter((d) => d.code === 'LINK_BROKEN')).toEqual([]);
  });

  it('keeps both names when the file is not found and both go to the old site', async () => {
    const { body } = await imported({});
    expect(body).toEqual([
      {
        type: 'p',
        spans: [
          { text: 'Pier guide', link: { type: 'url', target: `${UP}/guide.pdf` } },
          { text: ' ' },
          { text: 'Save guide', link: { type: 'url', target: `${UP}/guide.pdf` } }
        ]
      }
    ]);
  });

  it('keeps an opening link through its text form and a stored edit, with its new tab', async () => {
    const state = (await imported({ 'guide.pdf': PDF })).state;
    const link: LinkValue = { type: 'document', target: 'a_guide', open: true, newTab: true };
    expect(linkToTarget(link, state.pages)).toBe('document:open/a_guide');
    expect(linkFromTarget('document:open/a_guide', state.pages, true)).toEqual(link);
    const spans = [{ type: 'p', spans: [{ text: 'Guide', link }] }];
    expect(normalizeRichText(spans, state, 'Body')).toEqual(spans);
    expect(normalizeRichText('[Guide](document:open/a_guide)', state, 'Body')).toEqual([
      { type: 'p', spans: [{ text: 'Guide', link: { type: 'document', target: 'a_guide', open: true } }] }
    ]);
    expect(normalizeLink('document:open/a_guide', state, 'Link')).toEqual({ type: 'document', target: 'a_guide', open: true });
    expect(resolveLink(link, { state } as Parameters<typeof resolveLink>[1])).toMatchObject({ newTab: true, mime: 'application/pdf' });
    // A download still takes no tab of its own.
    expect(
      normalizeRichText(
        [{ type: 'p', spans: [{ text: 'Guide', link: { type: 'document', target: 'a_guide', newTab: true } }] }],
        state,
        'Body'
      )
    ).toEqual([{ type: 'p', spans: [{ text: 'Guide', link: { type: 'document', target: 'a_guide' } }] }]);
  });
});

describe('a File block however its markup is written (#6191)', () => {
  const opts = {
    image: () => null,
    link: () => ({ type: 'document' as const, target: 'a_guide' }),
    wordpress: { footnotes: [] }
  };

  it('opens any kind of file from its title, and keeps a space between links inside a paragraph', () => {
    const html = `<div class="wp-block-file"><p><a href="${UP}/pack.zip">Pack</a><a href="${UP}/pack.zip" download>Save</a></p></div>`;
    const body = htmlToRichText(html, opts);
    expect(links(body)[0]).toEqual(['Pack', { type: 'document', target: 'a_guide', open: true }]);
    expect(
      spanRuns(body[0])
        .flat()
        .map((s) => s.text)
    ).toEqual(['Pack', ' ', 'Save']);
  });

  it('keeps both actions when the classic editor wraps them in a paragraph, and a named download downloads', () => {
    const html = `<div class="wp-block-file"><p><a href="${UP}/guide.pdf" target="_blank">Guide</a><a href="${UP}/guide.pdf" download="visitor.pdf">Save</a></p></div>`;
    expect(links(htmlToRichText(html, opts))).toEqual([
      ['Guide', { type: 'document', target: 'a_guide', open: true, newTab: true }],
      ['Save', { type: 'document', target: 'a_guide' }]
    ]);
  });

  it('keeps a new tab on the opening link when the import gives it its file', async () => {
    const s = site();
    const source = await readWordPress(
      exportWith(`<div class="wp-block-file"><a href="${UP}/guide.pdf" target="_blank">Guide</a></div>`, { 'guide.pdf': PDF }),
      {}
    );
    const plan = planPostImport(s, source, '2026-12-14');
    const asset: AssetRecord = {
      id: 'a_guide',
      name: 'guide',
      file: 'static/assets/guide-1a2b3c4d.pdf',
      mime: 'application/pdf',
      bytes: PDF.length,
      hash: 'h1',
      kind: 'document',
      originalName: 'guide.pdf',
      createdAt: '2026-01-01T00:00:00.000Z'
    };
    const ops = planOperations(plan, new Map([[source.media[0].key, 'a_guide']]), [asset]).map(
      (op) => (validateOperation(op) as { op: EditOperation }).op
    );
    const { state } = applyOperations(s, ops);
    expect(links(Object.values(state.collections.posts.entries)[0].body as RichText)).toEqual([
      ['Guide', { type: 'document', target: 'a_guide', open: true, newTab: true }]
    ]);
  });
});
