# Studio Help source

This folder holds the articles Studio Help is built from. Each locale has a folder (`en/` first: every article is
written in English, and other locales translate it). Engineering notes live in `docs/` and are not part of Help.

The format is checked by `src/shared/help-docs/` (`readHelpCorpus`), and anything it reports is named with its file,
line and column. Every build of the app compiles this folder into `out/main/help/` (`scripts/help-build.ts`) and fails
on any problem; `npm run help:check` runs the same check on its own ([AUTHORING.md](AUTHORING.md) has the steps).

## What is read

- Every Markdown file (`.md`, in any case) under a locale folder that Studio has (`en`, `ar`, `zh-CN`, `zh-TW`, spelled
  exactly so), at any depth. The file's name and folder are only for writers: moving or renaming a file changes nothing
  a reader or a link sees.
- Left out: files at the top of this folder (this README included), any `README.md` in any case, any file or folder
  whose name starts with `_` (templates, `_drafts/`) or `.`, and files that aren't Markdown. Markdown in a folder that
  isn't a Studio locale is an error.

## An article

```markdown
---
id: importing.wordpress
title: Import a WordPress site
summary: Bring the pages, posts and pictures of a WordPress site into Studio.
aliases:
  - WXR export
---

Optional opening text, addressed as `importing.wordpress`.

## Import into this project {#existing-project}

<!-- destination: import.wordpress -->

Steps, lists, `### subheadings` and code under the heading all belong to this section,
addressed as `importing.wordpress#existing-project`.
```

**Metadata** (YAML between `---` lines at the very top; any other setting is an error):

| Setting   | Required | What it is                                                                         |
| --------- | -------- | ---------------------------------------------------------------------------------- |
| `id`      | yes      | Lowercase words joined by hyphens, in dot-separated parts. Never change it.        |
| `title`   | yes      | The article's title. Don't repeat it as a `#` heading.                             |
| `summary` | yes      | A short sentence, at most 200 characters.                                          |
| `aliases` | no       | Other names people use for the topic, for search.                                  |
| `draft`   | no       | `true` leaves the article out entirely. Unfinished metadata belongs in `_drafts/`. |

**Sections.** Each `##` heading starts a section and ends with its ID: `## Heading {#section-id}`, lowercase words
joined by hyphens, unique within the article. Change the visible words freely and keep the ID, and every link to the
section keeps working. A section heading is plain text: no links. `###` and deeper headings stay inside their section
and take no ID. A section needs text under its heading.

**Destinations.** A section can name an editor action with a marker on its own, straight under its heading (or, for
the opening, above its first text):
`<!-- destination: import.wordpress -->`. The names are fixed in `src/shared/help-docs/destinations.ts`
(`import.wordpress`, `welcome.wordpress`, `history.versions`); Studio supplies what each one does and its label. Markers
are left out of search and the reader.

**Links.** Link to another article or section with `help:`, as in
`[import into a project](help:importing.wordpress#existing-project)`, or to a whole article, read from its top, with
`help:importing.wordpress`. Every link must reach an English article, and the section it names in that article. Web pages are linked with `https:`
(not `http:`), email with `mailto:`.

**Search.** Help search prefers a section's heading, then the article's title and aliases, then words set apart in
bold (control labels, like **Saved versions**) or code (file names, like `.wpress`), over its running text. Name a
control in bold exactly as Studio shows it. A question in other words is also searched by meaning, over the English
sections every build encodes from the same words: `docs/help-search-relevance.md` has how the two are combined.

**Left out.** Help is plain CommonMark: no HTML (comments other than destination markers included), images, tables,
reference-style links, MDX or scripts.

## Translations

A translation sits at the same place under its locale's folder (by convention) and uses the same `id` and section IDs
as the English article. It may translate only some sections: the rest are read in English, and it may not add sections
English doesn't have. Links in a translation are checked against English, so they work whether or not their target is
translated.
