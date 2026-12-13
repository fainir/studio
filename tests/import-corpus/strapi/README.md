# Strapi seed

The reference content (`../reference/`) on a local Strapi 5, the source the Strapi seed's replies are recorded from (#5597). Strapi runs locally with no account, so the site is made by a script, and anyone can make it again.

## Making the site

1. Make a Strapi 5 project in a folder of its own, outside this repository (Node 22 or later):

   ```sh
   npx create-strapi-app@latest strapi-seed --skip-cloud --no-run --dbclient=sqlite --no-example --ts --use-npm
   ```

2. Give it the content types. This writes five collection types into the project, and lets its uploads take SVG files, which a new project refuses:

   ```sh
   npx tsx scripts/import-corpus/strapi-seed.ts schema --project ../strapi-seed
   ```

   | Type | Fields |
   | --- | --- |
   | `posts` | title, slug, date, excerpt, body (Blocks), cover, authors, categories, tags; drafts and publishing on |
   | `pages` | title, slug, body (Blocks), order, parent; drafts and publishing on |
   | `authors` | name, slug |
   | `categories` | name, slug, parent |
   | `tags` | name, slug |

3. Build and start it. A TypeScript project reads its built settings, so build again after step 2:

   ```sh
   cd ../strapi-seed && npm run build && HOST=127.0.0.1 npm run start
   ```

   Don't make the admin in the browser: the fill makes it.

4. Fill it. On a Strapi with no admin yet, this registers a made-up admin (`editor@example.com`), makes a full-access token to fill with and a read-only one to record with, uploads the pictures and creates every entry:

   ```sh
   npx tsx scripts/import-corpus/strapi-seed.ts fill
   ```

   The admin's password and both tokens go to `.tmp/strapi-seed/keys.json`, which is never printed. Its `readOnly` token is `STRAPI_TOKEN` for the recorder, and the password signs in to the admin at `http://127.0.0.1:1337/admin`.

5. Record with `scripts/import-corpus/record.ts` (#5607), as `../README.md` says:

   ```sh
   npx tsx --tsconfig tsconfig.node.json scripts/import-corpus/record.ts --adapter strapi --set blog \
     --config '{"url":"http://127.0.0.1:1337","resource":"posts","credentials":{"token":{"$secret":"strapi-token"}}}' \
     --secret strapi-token=STRAPI_TOKEN --replace http://127.0.0.1:1337=https://cms.example.com \
     --captures baseline,changed,deleted
   ```

   When it asks for the `changed` capture, run `strapi-seed.ts change`, which adds "(updated)" to `compost-heap`'s title. When it asks for the `deleted` capture, run `strapi-seed.ts delete`, which deletes `harvest-supper`.

To start again, stop Strapi, delete the project's `.tmp/data.db` and `public/uploads/`, start it, and delete `.tmp/strapi-seed/keys.json`.

## What Strapi can't hold

- **Private and scheduled posts:** Strapi has only drafts and published entries, so the members' post, the scheduled post and the draft are all drafts. The REST API leaves drafts out, so 12 of the 15 posts reach a sync.
- **Tables, embeds and raw HTML:** Blocks have none. The spacing and volunteering tables are a paragraph a row, cells joined with commas and the header row bold. The YouTube and Vimeo videos and the map are links.
- **Footnotes:** Blocks have none, so each is its number in brackets, and the notes are a numbered list at the end.
- **Pictures:** Blocks keep a copy of each picture's media library record, not a link to it. Strapi doesn't measure an SVG or a HEIC, and a picture in Blocks must have a size, so the fill measures them. The polytunnel picture is a record of a file since deleted from the library, so its address is a broken link, missing on purpose.
- **Addresses:** a slug can hold only letters, numbers and `-_.~`, so `Été en Fête 2026` became `ete-en-fete-2026`.

The post by two authors, the categories with a parent, tags, covers, the gallery's pictures, captions, nested lists, headings, quotes, code, inline formatting, the links and the page parents (About, The team under it, Volunteers under that) all come through.

## The recording

`blog/` is the recording, made as step 5 says from a fresh fill, with no mapping. Its manifest entry is `strapi/blog` in `../manifest.json`'s replays.

- `baseline`, `changed` and `deleted` are what Strapi answered: 12 entries, then `compost-heap` with its new title, then 11 entries with `harvest-supper` gone, which a sync unpublishes. Each capture is one request, and no picture is fetched, since a sync without a mapping takes none.
- `repeat`, `empty` and `field-type` are made by hand from the baseline, in Strapi's own reply shape: a second page that sends the first again, a page with no entries that still counts 12, and `compost-heap` with its title as Blocks rather than text. Each is refused, and the manifest says why.
- **Order.** Strapi lists entries by row unless asked, and Strapi 5 gives a document a new row each time it is published, so an edited post came back last and the sync moved its entry to the end. The adapter now asks for the order the records were made in (`sort[0]=createdAt:asc`, then `id:asc`), unless the Site address sorts its own way, and the recording was made with it.
- **Count.** The `empty` variant first synced as if every post had been deleted, since the adapter didn't check the reply against its own `meta.pagination.total`. It now refuses a read that doesn't add up to that count, and a record sent on two pages, as the Ghost adapter does.
- The read-only key it was recorded with was revoked by deleting the local Strapi's database before the set was committed.
