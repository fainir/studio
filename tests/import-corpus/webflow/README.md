# Webflow seed

Webflow's own copies of the reference content (`../reference/`), the seed for its import routes (#5592): a code export, each collection's CSV export and one Designer paste, from one throwaway site.

## How it was made

- **When:** 12 December 2026, on a private Webflow site named Hillside Notes, on a Freelancer workspace (the plan that allows code export). The site was never published.
- **The collections:** Authors (3), Tags (16), Categories (4, with a Parent reference to itself: Vegetables is under Growing) and Posts (15, at `/notes`), with fields for the date, summary, body (rich text), featured picture and multi-references to authors, categories and tags. Each was filled by Webflow's CSV import from files a script made from the reference posts, their bodies as Webflow rich text and their pictures as links to the reference pictures on GitHub, which Webflow uploads.
- **The pages:** About (`/about`), The team (`/about/team`), Volunteers (`/about/team/volunteers`), Visit (`/visit`) and Contact (`/contact`), each a heading and a Rich Text block made in the Designer, and Home with the site's name. The Posts template binds the name and body.

## The files

- `hillside-notes.webflow.zip`: **Export code** in the Designer. It holds the six pages, a `detail_<collection>.html` template for each collection, Webflow's CSS and script, and the pages' pictures. It leaves CMS items out.
- `Hillside Notes - <Collection> - <id>.csv`: each collection's **Export** in the CMS, under the name Webflow gives it.
- `designer-visit.json`: the Visit page's Rich Text block (a paragraph and a picture), copied in the Designer. Webflow puts it on the clipboard as `application/json` (`@webflow/XscpData`).
- `designer-visit.web-custom-data.bin`: the same copy as the clipboard holds it, Chromium's web custom data entry (`org.chromium.web-custom-data`), read off the macOS pasteboard.

## What Webflow couldn't hold

- **Rich text** has no strikethrough or table: strikethrough comes out as plain text, and a table flattens into one heading. The Volunteers table is in a Code Embed instead.
- **HEIC** isn't taken, so the seed-swap post links to its HEIC picture on GitHub. The missing polytunnel picture is a link too, and it is broken on purpose.
- **Statuses:** Webflow has no private posts, so the members' post is archived. A post can't be scheduled until the site is published, so the 2027 fair is a draft, as is the winter post. The rest are queued to publish, and since the site never was, their CSV rows have no publish date.
- **Addresses:** `Été en Fête 2026` became `ete-en-fete-2026`.

## What the import should bring

- **The ZIP:** 6 pages and 2 pictures (the logo and the beds), its script and the unused picture sizes left out. Today it brings 10 pages: the four collection templates come in as blank pages (#5634).
- **The CSVs:** Authors 3, Categories 4 and Tags 16 entries, read as a Webflow export. Never published, they come in as drafts. The Posts CSV is refused for its 239-character title (#5634), so it has no manifest entry until that is fixed.
- **The paste:** the block's paragraph and its picture. Today the picture is left out as "1 other element" (#5634).
