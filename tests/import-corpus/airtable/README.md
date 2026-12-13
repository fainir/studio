# Airtable seed

The reference posts (`../reference/`) in an Airtable base, the source the Airtable seed's replies are recorded from (#5597). A script makes the base and fills it, so anyone with an Airtable account can make it again. The free plan is enough.

## Making the base

1. Make a personal access token at **airtable.com/create/tokens** with the `data.records:read`, `data.records:write`, `schema.bases:read` and `schema.bases:write` scopes, and access to a workspace with nothing else in it where you have creator access, which making a base needs. Save it to `.tmp/airtable-seed/token` (mode 0600; `mkdir -p .tmp/airtable-seed` first). Never paste it anywhere else. Airtable shows it once, in the dialog after you make it.
2. Make and fill the base. Put the workspace's ID (`wsp…`, in the address of its page) in `AIRTABLE_WORKSPACE_ID` in your shell. This makes a base with a Posts table and a record for each post, one every two seconds in the reference manifest's order, so each has a `createdTime` of its own and a sync reads them in that order, and attaches the pictures:

   ```sh
   npx tsx scripts/import-corpus/airtable-seed.ts fill --workspace "$AIRTABLE_WORKSPACE_ID"
   ```

   The base's ID is kept in `.tmp/airtable-seed/state.json`, which the other commands read. Put it in `AIRTABLE_BASE_ID` for the recorder:

   ```sh
   AIRTABLE_BASE_ID=$(node -p "require('./.tmp/airtable-seed/state.json').base")
   ```

   | Field | Type |
   | --- | --- |
   | Name, Slug | single line text |
   | Published | date |
   | Status | single select: Published, Draft, Scheduled or Private |
   | Draft | checkbox |
   | Excerpt | long text |
   | Body | long text with rich text formatting |
   | Featured image, Gallery | attachments |
   | Authors, Categories, Tags | multiple select |

3. Record with `scripts/import-corpus/record.ts` (#5607), as `../README.md` says:

   ```sh
   AIRTABLE_PAT=$(cat .tmp/airtable-seed/token) npx tsx --tsconfig tsconfig.node.json scripts/import-corpus/record.ts --adapter airtable --set blog \
     --config '{"baseId":"'"$AIRTABLE_BASE_ID"'","table":"Posts","credentials":{"token":{"$secret":"airtable-token"}}}' \
     --secret airtable-token=AIRTABLE_PAT --replace "$AIRTABLE_BASE_ID=appHillsideNote01" \
     --mapping '{"slug":"fields.Slug","publishedAt":"fields.Published","draft":"fields.Draft","excerpt":"fields.Excerpt","author":"fields.Authors.0","featuredImageUrl":"fields.Featured image","body":"fields.Body","bodyFormat":"markdown"}' \
     --captures baseline,changed,deleted
   ```

   `blog/` is already there, so a trial recording names another set. Recording `blog` again takes `--force`, which replaces the whole folder: the hand-made variants below are then made again from the new baseline, and the record IDs in `../manifest.json` brought up to date.

   When it asks for the `changed` capture, run `npx tsx scripts/import-corpus/airtable-seed.ts change`, which adds "(updated)" to `compost-heap`'s Name. When it asks for the `deleted` capture, run `airtable-seed.ts delete`, which deletes `harvest-supper`'s record. It refuses a record holding anything the seed didn't make, which it couldn't make again. Afterwards, `airtable-seed.ts restore` puts both back. A deleted record comes back as a new one, with a new ID, and its pictures are uploaded again from the reference. A restore that stops partway, or follows a delete that failed, can be run again: it finishes the record that's there rather than making another.

4. Delete the token, and delete `.tmp/airtable-seed/`.

## The recording

`blog/` is the Posts table's records, with its entry `airtable/blog` in `../manifest.json`'s replays. The base's ID is written as `appHillsideNote01`, and each attachment's signed address as a stand-in on `signed-files.example.com`, the same one for an attachment however often Airtable signs it.

- `baseline`, `changed` and `deleted` are what Airtable answered: all 15 records, the 3 that aren't published with their Draft box ticked, and the two featured pictures, each a two-pixel placeholder. Then `compost-heap` renamed, then `harvest-supper` deleted, which a sync unpublishes.
- The records were made a quarter of a second apart, before the fill spaced them out, so three pairs share a `createdTime` and a sync reads each pair in the order of its IDs. That turns one pair round: `harvest-supper` comes before `garden-notes-arabic`, where the manifest has it after.
- The polytunnel post has no featured image: Airtable keeps a copy of every file it is given, so an attachment can't go missing as a link to a deleted file does.
- The Gallery holds the pictures each post shows in its text, the SVG logo and the HEIC seed packet among them, but not the missing one. A sync doesn't fill a gallery yet, so the mapping leaves it out, and the replay never fetches them.
- `repeat`, `empty` and `field-type` were made by hand from the baseline. Airtable's reply is a page of records with no count:
  - `repeat`: the page with `compost-heap` twice. It's refused as the records changing while they were read.
  - `empty`: a page with no records. Nothing says how many there should be, so the 12 published posts are unpublished, as a table emptied on purpose would be, and the 3 drafts are kept as they are.
  - `field-type`: `compost-heap`'s Name as an object. It's refused as having no title.

## What Airtable can't hold

- **Drafts:** Airtable has none. A post that isn't published has its Draft box ticked, which the mapping reads, and its Status says which kind it is.
- **Pictures in the text:** a rich text field holds none, so each is attached to the Gallery instead.
- **Tables and embeds:** a rich text field has neither. The spacing and volunteering tables are a paragraph a row, cells joined with commas and the header row bold. The YouTube and Vimeo videos and the map are links.
- **Footnotes:** none, so each is its number in brackets, and the notes are a numbered list at the end.
- **A category's parent:** a multiple select has no hierarchy, so Vegetables isn't under Growing.
- **Pages:** the recording reads posts only, so the base holds no pages.
