# Notion seed

A Notion database of the reference posts (`../reference/posts/`), exported from Notion as Markdown & CSV. The two files are Notion's export as it comes, unchanged:

- `Posts 434e45048dd081c3ae46f7b80f92585b.csv`: the database's view, filtered to Status is Published (12 rows), with its columns in the view's order.
- `Posts 434e45048dd081c3ae46f7b80f92585b_all.csv`: every row (15), with its columns in a different order (Title first, then the rest alphabetically).

Both start with a byte order mark. Dates are written as Notion writes them (`March 3, 2026`), and Authors, Categories and Tags are comma-separated lists.

Each has a manifest entry, read with the `webflow-csv` reader: the records check, which maps the columns the way Import's review suggests. Import refused both as they came until #5641.

## How the database was made

1. `Posts.csv` was written from the reference posts' front matter: Title, Slug, Date, Status, Authors, Categories, Tags and Excerpt (the front matter's `description`).
2. It was imported into a free Notion workspace (Import, a ZIP holding the CSV and the post bodies as Markdown with their pictures). Notion made the CSV a database. Tags was changed to Multi-select and Status to Select.
3. Notion's Import doesn't attach a Markdown body to a CSV row, so each body was imported as a page of its own and its blocks were copied into its row's page. The pictures are files uploaded to Notion. "Nothing to say yet" has no body.
4. The five pages (About Hillside Notes, The team under it, Volunteers under The team, Contact, Visit the garden) were imported from the reference pages and nested as they are there.
5. The view was filtered to Status is Published, then exported: Export, Markdown & CSV, Current view, Everything, without subpages.

The export holds only the two CSVs: a database export gives no row bodies or pictures. Those come through Notion's API, in the recording below.

## What it leaves out

- The posts' cover pictures: the database has no column for them.
- The reference's missing picture: the ZIP had no file for it, so the bodies that use it have no picture there.

## The recording

`blog/` is the Posts database read through Notion's API by `scripts/import-corpus/record.ts`, with its entry `notion/blog` in `../manifest.json`'s replays. It was recorded with an internal connection made for it in the same workspace, able to read and edit only the Hillside Notes page and what is under it, with no access to user information. The connection was deleted, revoking its key, before the set was committed. The recorder wrote Notion's users as stand-ins.

The mapping reads each page's body (and so its pictures), and its Slug, Excerpt and Date columns: `{"body":"body","slug":"properties.Slug","excerpt":"properties.Excerpt","publishedAt":"properties.Date.start"}`.

- `baseline`, `changed` and `deleted` are what Notion answered: the query of all 15 pages, each page's blocks and the pictures they show, then `compost-heap` with "(updated)" added to its title, then `harvest-supper` moved to the trash, which a sync unpublishes. The changes were made through the API and put back afterwards. Each picture is a two-pixel placeholder, and Notion's signed file addresses are written as `signed-files.example.com` ones that never expire.
- The SVG logo and the HEIC in the seed-swap gallery are files Notion keeps, which a sync can't take, and the polytunnel picture is missing on purpose. Each is left out of its post (#5636).
- `repeat`, `empty` and `field-type` are made by hand from the baseline, in Notion's reply shape: a cursor that leads back to the same page (refused), a query with no pages (Notion gives no count, so every post is unpublished), and the Date column sent as text on every page, as Notion sends it once the column's type is changed. That last one syncs every post as updated without a word: the mapped date no longer reads, so the update leaves each post's published date as it was and nothing says the column stopped reading (#5657).

Notion's Markdown import made the polytunnel post's missing picture an external image at the relative address `pictures/polytunnel.jpg`. A sync refuses a whole read for a picture with no address it can fetch from (#5656), so before recording, that block was pointed at the reference's own address on GitHub, where the picture is missing on purpose, as the Ghost seed does.
