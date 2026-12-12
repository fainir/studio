# Framer seed

The seed for Framer (#5594): Hillside Notes, built in Framer from the reference content (`../reference/`) on the free plan, published at `https://sparkly-decisions-965422.framer.app`, and saved page by page. Framer's way in is a page by its address, so its six pages are `web-address` entries in `manifest.json`, read from `site/` with no request to Framer.

## How it was made

1. A new project on a free Framer account, from Framer's sample CMS page: an Articles collection (Title, Slug, Date, Image, Categories, Content) with its article page at `/blog/:slug`, and a Categories collection.
2. The 12 published reference posts went into Articles from the website seed's built posts (`../website/`): each post's body as HTML for Content, its featured picture as Image, its category as Categories. Framer's own assistant imported them and made the pages, since its CSV Import plugin couldn't be reached from the browser used. Framer re-hosts every picture on `framerusercontent.com`.
3. The pages: a home page listing every article, an About page from `reference/pages/about.md`, and the article page, each with a header linking home, Notes and About.
4. `save.mjs` saved the pages, on 13 December 2026. Run it from the repository to save them again while the site is up:

```sh
node tests/import-corpus/framer/save.mjs
```

It saves the home page, About, and four articles: `spring-planting` (headings, a nested list, an ordered list, a table, a quote, code and two pictures), `seed-swap` (four pictures in JPEG, WebP, PNG and HEIC), `garden-notes-arabic` (right-to-left text) and `planting-day-video` (the YouTube, Vimeo and map embeds). With each page come the pictures it names on `framerusercontent.com`, every size in its `srcset`. Scripts and fonts are left out: Import reads neither.

## What Framer does to a page

- **Pictures are sent in the format the browser asks for.** Asked with the app's Accept header, Framer's CDN sends a `.jpg` or `.png` address as AVIF or WebP, so a picture's name doesn't say its type. `site/addresses.json` names each one with the type it came with, and the HEIC, which Framer moves to `/assets/` and sends as `application/octet-stream`. The import counts the HEIC as missing.
- **A page's address has no extension**, so each page is saved as `<path>.html` and named in `site/addresses.json`.
- **The free plan's badge.** Each page ends with Framer's "Made in Framer" badge, a link to `https://www.framer.com` titled "Create a free website with Framer…". On the spring-planting page the import brings it in as a link at the end of the page (#5644); on the home page it leaves it out.

## What Framer couldn't hold

- Its formatted text has no iframes: the YouTube, Vimeo and map embeds are links named by their titles.
- Footnotes are plain `[1]` markers and an ordered list, with no links between them, and strikethrough is lost.
- The missing picture: Framer can't upload a picture that isn't there, so the polytunnel post has none.
- The draft, the scheduled post and the private post aren't in it, and categories aren't nested.

## What its import brings

Each page imports as one page with no posts, its two scripts named as left out. The home page brings 4 pictures, About 1, spring-planting 2, seed-swap 3 and the HEIC missing, and the Arabic and video articles none.
