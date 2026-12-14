# Writing a Studio Help article

This guide is for writers. The exact rules are in [README.md](README.md) and are checked by `src/shared/help-docs/`. Start from [`_template.md`](_template.md). Neither file is published: Help only reads Markdown inside a locale folder such as `en/`, and skips anything whose name starts with `_`, every `README.md`, and files outside the locale folders.

## Add an article

1. Copy `_template.md` to `documentation/en/<topic>/<name>.md`. The folder and file name are for you; readers never see them.
2. Change `id`, `title`, `summary` and `aliases`. Do not repeat the title as a `#` heading.
3. Write sections, check the change (below), and open a pull request. No TypeScript changes are needed to add an article for an existing destination.

Work in progress goes in `documentation/en/_drafts/` (skipped), or sets `draft: true` and stays out of Help until it is removed.

## IDs

- The article `id` (`importing.wordpress`) and each section ID (`{#existing-project}`) are what links, search results and chat use. Lowercase words joined by hyphens; article IDs may have dot-separated parts.
- Never change an ID once published. Rename the file or the visible heading freely: references keep working.
- A section is addressed as `article.id#section-id`. The text before the first `##` is the article itself, `article.id`.

## Synonyms

`aliases` lists other names people use ("WXR export", "undo"). They are used for search only and are never shown as text. Add the words readers type, not variations of the title.

## What Markdown works

Plain CommonMark: paragraphs, bold and italic, lists, numbered steps, `###` subheadings, block quotes and code. Not allowed: HTML, images, tables, reference-style links, MDX and scripts. Section headings are plain text with no links. Every `##` section needs text and must read as a short answer by itself, because search can show it alone.

## Links

- To a section: `[import into a project](help:importing.wordpress#existing-project)`.
- To a whole article: `help:importing.wordpress`.
- To the web: `https:` addresses. Email: `mailto:`.

Every `help:` link must reach an English article and, if it names one, a section in it.

## Destinations

A section can offer an editor action with `<!-- destination: import.wordpress -->`, straight under its heading. Only the names in `src/shared/help-docs/destinations.ts` work, and Studio decides what each does and what the button says. A section without a destination is just text, which is fine.

## Translations

A translation sits under its locale folder (`ar/`, `zh-CN/`, `zh-TW/`) and uses the same article `id` and the same section IDs as the English file. It may translate only some sections: the rest are shown in English. It cannot add sections English lacks. Links in a translation are checked against English.

## Check a change locally

Every build of Studio (`npm run dev`, `npm run build`, `pack` and `dist`) compiles this folder into the app, so the Help in a build is always its own checkout's. A problem in any article fails the build and names its file, line and column.

1. **Edit** the Markdown file.
2. **Check** it, and see what will ship:

   ```sh
   npm run help:check
   npm run help:check -- --search "wordpress backup"
   npm run help:check -- --read importing.wordpress#file-types
   ```

   The first lists each problem as `documentation/<file> line:column message`, or, with none, the articles and sections each locale ships and the size of the search index. `--search` lists the sections a search finds, best first (`--locale ar` searches as an Arabic reader), and `--read` shows one section as the reader gets it.

3. **Rebuild** the app to see the change in it: restart `npm run dev` (or run `npm run dev -- --watch`, which rebuilds when an article is added, changed or deleted), or `npm run build`. `npm run help:check -- --built` then confirms the build's Help is this source's.

The unit tests read every real file too:

```sh
npx vitest run tests/unit/help-docs-seed.test.ts tests/unit/help-docs-corpus.test.ts
```
