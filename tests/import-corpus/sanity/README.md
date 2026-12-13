# Sanity seed

The reference posts (`../reference/`) in a Sanity dataset, the source the Sanity seed's replies are recorded from (#5597). A script fills an empty dataset, so anyone with a Sanity project can make it again. Sanity keeps no schema on its server, so no Studio is needed.

## Making the dataset

1. Make a project with an empty, public `production` dataset (the default for a new project).
2. Make an API token with the Editor role in the project's **API › Tokens**, and save it to `.tmp/sanity-seed/token` (mode 0600). Never paste it anywhere else. Sanity shows it once, under the new token's row.
3. Fill the dataset. This uploads the pictures and creates the authors, the categories (with a parent) and the posts, each post in a transaction of its own and in the reference manifest's order, so a query ordered by `_createdAt` reads them as the reference lists them:

   ```sh
   npx tsx scripts/import-corpus/sanity-seed.ts fill --project <project ID>
   ```

   | Type | Fields |
   | --- | --- |
   | `post` | title, slug, publishedAt, excerpt, mainImage, body (Portable Text), authors, categories, tags |
   | `author` | name, slug |
   | `category` | title, slug, parent |

4. Record with `scripts/import-corpus/record.ts` (#5607), as `../README.md` says. The dataset is public, so the recording uses no token, as a public site is read:

   ```sh
   npx tsx --tsconfig tsconfig.node.json scripts/import-corpus/record.ts --adapter sanity --set blog \
     --config '{"projectId":"<project ID>","dataset":"production","groq":"*[_type == \"post\"] | order(_createdAt asc) {_id, _createdAt, _updatedAt, title, slug, publishedAt, excerpt, mainImage, body, \"authors\": authors[]->name, \"categories\": categories[]->title, tags}"}' \
     --replace <project ID>=hillside \
     --mapping '{"publishedAt":"publishedAt","excerpt":"excerpt","author":"authors.0","featuredImageUrl":"mainImage.asset.url","body":"body"}' \
     --captures baseline,changed,deleted
   ```

   When it asks for the `changed` capture, run `sanity-seed.ts change`, which adds "(updated)" to `compost-heap`'s title. When it asks for the `deleted` capture, run `sanity-seed.ts delete`, which unpublishes `harvest-supper` as Studio does, leaving a draft. Afterwards, `sanity-seed.ts restore` puts both back.

   An unsigned query is read from Sanity's API CDN, which took about a minute to show each change. Wait until the CDN's reply to the same query shows it before pressing Enter, or the capture holds the reply before it.

5. Delete the token in **API › Tokens**, and delete `.tmp/sanity-seed/`.

## The recording

`blog/` is the dataset's posts read by the query above, with its entry `sanity/blog` in `../manifest.json`'s replays. The project's ID is written as `hillside`.

- `baseline`, `changed` and `deleted` are what Sanity answered: the 12 published posts with their authors, categories and pictures, and the pictures themselves, each a two-pixel placeholder. Then `compost-heap` retitled, then `harvest-supper` unpublished, which a sync unpublishes too.
- The SVG logo is a file a sync can't take, and the polytunnel picture is a weak reference to an asset that isn't there, as a deleted one leaves it: the seed makes up its ID, and Sanity's CDN answers it with 404. Each is left out of its post (#5636).
- `repeat`, `empty` and `field-type` were made by hand from the baseline, in a query reply's shape. Recording the set again takes `--force`, which replaces the whole folder, so make them again from the new baseline afterwards. Sanity's reply is one list, with no pages and no count:
  - `repeat`: the list with `compost-heap` twice. It's refused as two records with the same ID.
  - `empty`: an empty list. Nothing says how many posts there should be, so every post is unpublished, as a dataset emptied on purpose would be.
  - `field-type`: `compost-heap`'s title as an object. It's refused as having no title.

## What Sanity can't hold

- **Private and scheduled posts:** each is a draft, which a query of published documents leaves out, so 12 of the 15 posts reach a sync.
- **HEIC:** Sanity's image pipeline can't decode it, so Studio can't upload one either. The seed-swap gallery has three pictures.
- **Tables and embeds:** Portable Text has neither without a plugin. The spacing table is a paragraph a row, cells joined with commas and the header row bold. The YouTube and Vimeo videos and the map are links.
- **Footnotes:** Portable Text has none, so each is its number in brackets, and the notes are a numbered list at the end.
- **Pages:** the recording reads posts only, so the dataset holds no pages.

Sanity could hold two more things the seed leaves out: a picture's caption (the spring planting's beds) and a code block's language (its watering timer). Adding them changes the posts, so it waits for a new recording.
