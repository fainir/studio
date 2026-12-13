# Contentful seed

The reference posts (`../reference/`) in a Contentful space, the source the Contentful seed's replies are recorded from (#5597). The space is on Contentful's free plan, and a script fills it, so anyone with an empty space can make it again.

## Making the space

1. Make an empty space on Contentful's free plan. Skip its templates: the fill needs a space with no content types. Put its ID in `CONTENTFUL_SPACE_ID` in your shell, which the commands below read.
2. Make a personal access token in **Account settings › CMA tokens**, authorize it for the space's organization, and save it to `.tmp/contentful-seed/cma` (mode 0600; `mkdir -p .tmp/contentful-seed` first). Never paste it anywhere else.
3. Fill the space. This makes three content types, uploads the pictures and creates every entry, in the reference manifest's order, since the Delivery API reads entries in the order they were made:

   ```sh
   npx tsx scripts/import-corpus/contentful-seed.ts fill --space "$CONTENTFUL_SPACE_ID"
   ```

   A fill that stops partway leaves content types behind, and the next fill refuses the space: start again with a new empty space.

   | Type | Fields |
   | --- | --- |
   | `post` | title, slug, published date, excerpt, featured image, body (Rich Text, tables on), authors, categories, tags |
   | `author` | name, slug |
   | `category` | name, slug, parent |

4. Make a Delivery API key to record with. It goes to `.tmp/contentful-seed/keys.json`, which is never printed:

   ```sh
   npx tsx scripts/import-corpus/contentful-seed.ts key
   ```

5. Record with `scripts/import-corpus/record.ts` (#5607), as `../README.md` says, with the key's `delivery` value in `CONTENTFUL_TOKEN`:

   ```sh
   npx tsx --tsconfig tsconfig.node.json scripts/import-corpus/record.ts --adapter contentful --set blog \
     --config '{"spaceId":"'"$CONTENTFUL_SPACE_ID"'","contentType":"post","credentials":{"token":{"$secret":"contentful-token"}}}' \
     --secret contentful-token=CONTENTFUL_TOKEN --replace "$CONTENTFUL_SPACE_ID=hillsidenote" \
     --mapping '{"excerpt":"fields.excerpt","publishedAt":"fields.publishedDate","author":"fields.authors.0.fields.name","featuredImageUrl":"fields.featuredImage.fields.file.url","featuredImageAlt":"fields.featuredImage.fields.title"}' \
     --captures baseline,changed,deleted
   ```

   When it asks for the `changed` capture, run `contentful-seed.ts change`, which adds "(updated)" to `compost-heap`'s title. When it asks for the `deleted` capture, run `contentful-seed.ts delete`, which unpublishes `harvest-supper`. Afterwards, `contentful-seed.ts restore` puts both back.

   `change` and `restore` publish `compost-heap` only when it has no changes waiting, since publishing it publishes all of them. If one stops because a publish failed, set `compost-heap`'s title as it should be in Contentful's web app, publish it, and run the command again.

   `blog/` is there already, so the recorder refuses it. A trial recording takes a new `--set` name. Recording `blog` again takes `--force`, which replaces the whole folder, so `repeat`, `empty` and `field-type` (below) are made again by hand afterwards. A new space has new entry IDs, so the `contentful/blog` entry in `../manifest.json` takes the new IDs of `compost-heap` and `harvest-supper` from the manifest draft the recorder prints.

6. Delete the key with `contentful-seed.ts unkey`, revoke the personal access token in Contentful, and delete `.tmp/contentful-seed/`.

## The recording

`blog/` is the space's posts read through the Delivery API, with its entry `contentful/blog` in `../manifest.json`'s replays. The space's ID is written as `hillsidenote`.

- `baseline`, `changed` and `deleted` are what Contentful answered: the 12 published posts with their authors, categories and pictures, and each picture's file, a two-pixel placeholder (the SVG and HEIC replies keep no file). Then `compost-heap` retitled, then `harvest-supper` unpublished, which a sync unpublishes too.
- The SVG logo and the HEIC are files Contentful keeps and a sync can't take. Each is left out of its post (#5636).
- `repeat`, `empty` and `field-type` were made by hand from the baseline, in the Delivery API's shape:
  - `repeat`: a second page that sends the first page's entries again. It's refused as two records with the same ID.
  - `empty`: a reply with no entries that still counts 12. It's refused as stopping before its last entry.
  - `field-type`: `compost-heap`'s title as an object. It's refused as having no title.

## What Contentful can't hold

- **Private and scheduled posts:** the free plan has only drafts and published entries, so the members' post, the scheduled post and the draft are all drafts. The Delivery API reads only published entries, so 12 of the 15 posts reach a sync.
- **The missing picture:** an asset needs a file to be published, so the polytunnel picture is an asset with no file, never published. The Delivery API can't resolve the post's link to it and lists it under `errors`, so the sync never asks for it. The picture drops out of the post without being named as left out (#5661).
- **Code blocks and embeds:** Rich Text has neither. The code block is a paragraph in code type, and the YouTube and Vimeo videos and the map are links.
- **A picture's text in the body:** an embedded picture is a link to its asset, and each asset is titled with its file's name, so the alternative text and caption the Markdown gives a picture don't go with it.
- **Table column alignment:** Rich Text tables have none, so the spacing table's right and centred columns are plain.
- **Footnotes:** Rich Text has none, so each is its number in brackets, and the notes are a numbered list at the end.
- **Pages:** the recording reads posts only, so the space holds no pages.
