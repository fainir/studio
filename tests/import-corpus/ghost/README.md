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

## The recording

`reference/` is the recording of the whole site, made as step 3 says from a fresh fill. Its manifest entry is `ghost/reference` in `../manifest.json`'s replays. `blog/` is the smaller set made by hand when replays were added (#5606).

- `baseline`, `changed` and `deleted` are what Ghost answered: 12 posts and the pictures they show, then `compost-heap` with its new title, then 11 posts with `harvest-supper` gone, which a sync unpublishes. Each picture is a two-pixel placeholder of its kind.
- Three posts show a picture a sync can't take: the missing polytunnel picture (404), the SVG logo, and the HEIC in the seed-swap gallery. Each lands without it (#5636), and each later sync fetches those posts' pictures again.
- `repeat`, `empty` and `field-type` are made by hand from the baseline, in Ghost's own reply shape: a second page that sends the first again, a page with no posts that still counts 12, and `compost-heap` with an object for its title. Each is refused, and the manifest says why.

Recording it found three things, fixed with it:

- **The recorder dropped a refused picture's reply.** Safe-fetch gives a reply refused for what it is (an SVG, or the HEIC that GitHub sends untyped) no status, so the recorder kept nothing for it, and the replay had no answer for the request. It now keeps the reply's status and type with no body, which the replay's sync refuses the same way.
- **Every sync rewrote a post whose picture was still left out.** It counted as updated and landed a change each time, though nothing in it changed. An entry written without a picture is now stamped with the pictures left out as well as its record's hash, so a sync that finds the same ones still left out of the same record tries them again and says so, but leaves the entry as it is. When one comes back, the entry is written whole, as before.
- **The replay check let no picture be fetched twice.** A second sync now fetches the pictures of the records left incomplete, and only those, again.

The content key it was recorded with was revoked by deleting the local Ghost's database before the set was committed.
