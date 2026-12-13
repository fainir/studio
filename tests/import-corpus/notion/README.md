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

The export holds only the two CSVs: a database export gives no row bodies or pictures. Those come through Notion's API, recorded once the connected-source recorder (#5629) lands.

## What it leaves out

- The posts' cover pictures: the database has no column for them.
- The reference's missing picture: the ZIP had no file for it, so the bodies that use it have no picture there.
