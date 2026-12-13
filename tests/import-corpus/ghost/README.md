# Ghost seed

The reference content (`../reference/`) on a local Ghost, the source the Ghost seed's replies are recorded from (#5593). Ghost runs locally with no account, so the site is made by a script, and anyone can make it again.

## Making the site

1. Install Ghost 6 in a folder of its own, outside this repository. It needs Node 24.24 or later, and pnpm 11.10 or later on the `PATH`:

   ```sh
   npx ghost-cli install local
   ghost config url http://127.0.0.1:2368   # the address the recorder's --replace names
   ghost restart
   ```

2. Fill it. On a fresh Ghost, this sets it up with a made-up owner (`editor@example.com`), uploads the pictures, imports the posts, pages, tags and authors as one Ghost import file, and makes an integration:

   ```sh
   npx tsx scripts/import-corpus/ghost-seed.ts fill
   ```

   The owner's password and the integration's keys go to `.tmp/ghost-seed/keys.json`, which is never printed. Its `content` key is `GHOST_KEY` for the recorder.

3. Record with `scripts/import-corpus/record.ts` (#5607), as `../README.md` says. Before the `changed` capture, `ghost-seed.ts change` adds "(updated)" to `compost-heap`'s title. Before the `deleted` capture, `ghost-seed.ts delete` deletes `harvest-supper`.

To start again, stop Ghost, delete its `content/data/ghost-local.db` and `content/images/`, start it, and delete `.tmp/ghost-seed/keys.json`.

## What Ghost can't hold

- **Private posts:** Ghost has none, so the members' post is for members only. The Content API leaves it out, so it never reaches a sync.
- **Categories:** Ghost has only tags. The categories are tags, listed first on each post, with "A category" in their description, and Vegetables says it is under Growing.
- **Page parents:** Ghost's pages have no parent, so The team and Volunteers are at `/team/` and `/volunteers/`, not under About.
- **Pictures:** HEIC can't be uploaded, so the seed-swap gallery links to its HEIC picture on GitHub. The polytunnel picture is a broken link, missing on purpose.
- **Tables and raw HTML:** Ghost's editor has no table, so the spacing table and the map are HTML cards.
- **Addresses:** `Été en Fête 2026` became `ete-en-fete-2026`.

Scheduled and draft posts, the post by two authors, footnotes, the gallery, captions, nested lists, and the YouTube and Vimeo embeds all come through.

## Recording it today

A sync that can't fetch one picture fails as a whole (`src/main/sources/fetch-image.ts`). Three reference posts each have a picture a sync can't take: the missing polytunnel picture, the SVG logo, and the HEIC in the seed-swap gallery. So a baseline of this site fails until a sync can leave a bad picture out (#5636). With those three posts as drafts, the recorder's baseline passes its checks with 9 entries.
