# Measuring Help search

`npm run help:relevance` asks Help search a fixed set of questions and reports how often the right section is in the first ten results (#5786). It exists to show whether a change to the ranking finds more than it loses. It is how combining keyword search with [Shimmer](help-search-shimmer.md) was judged (#5808, [below](#the-hybrid-ranking)). It runs offline on this checkout: no model, service or user data.

```sh
npm run help:relevance                       # the keyword ranking's report, and what changed from its recorded baseline
npm run help:relevance -- --ranking hybrid   # the ranking the app uses, against the same baseline
npm run help:relevance -- --tuning           # only the tuning questions, while adjusting a ranking
npm run help:relevance -- --check            # also fail unless the baseline is reproduced exactly
npm run help:relevance -- --record           # write the keyword ranking's results as the new baseline
```

It exits with 1 when a question that must pass fails, whatever the totals are.

## What is measured

Everything is in `tests/unit/fixtures/help-relevance/`:

- `questions.yaml`: the questions, and the sections that answer each. Its opening comment explains every field.
- `en/`: sample articles that compete with the real ones. Their IDs start with `sample.`. They are not a description of Studio and never ship: the app's Help is built from `documentation/` alone.
- `keyword-baseline.json`: the recorded keyword results, with hashes of the articles and questions they came from.

The questions are asked of the English articles in `documentation/en/` and the sample ones together, 64 sections when the baseline was recorded. With only the ten published sections, returning all of them would look perfect.

A section counts only by its whole reference, so the right article at the wrong heading is a miss. The report gives counts with percentages:

- **Correct section in the first ten**: any section that answers the question, or any part of it, with the place of the first one.
- **Everything needed**: every part of a question with several. Each missed part is named.
- **Unsupported** questions, which Help has no answer to, and **empty** ones, which have no words, are counted apart. Finding something for an unsupported question is reported, since a keyword can match by chance. Finding anything for an empty one fails.

The headline is the `held-out` questions alone. Adjust a ranking with `--tuning`, which shows nothing of the others: once a held-out question has shaped a ranking, it no longer measures it, so move it to `tuning` and write another. `exact` questions are control names and file types typed as they are, which any ranking has to keep.

## Results

Recorded on 2026-12-14, for held-out questions. Keyword is the recorded baseline, and hybrid is what the app uses:

| Measure                                        |          Keyword |            Hybrid |
| ---------------------------------------------- | ---------------: | ----------------: |
| Correct section in the first ten               | 10 of 32 (31.3%) |  27 of 32 (84.4%) |
| Everything needed in the first ten             | 10 of 32 (31.3%) |  26 of 32 (81.3%) |
| First correct section in first place           |  7 of 32 (21.9%) |  16 of 32 (50.0%) |
| First correct section in second or third place |   3 of 32 (9.4%) |   8 of 32 (25.0%) |
| First correct section lower down               |   0 of 32 (0.0%) |    3 of 32 (9.4%) |
| WordPress                                      |  7 of 15 (46.7%) | 15 of 15 (100.0%) |
| History                                        |   1 of 7 (14.3%) |    5 of 7 (71.4%) |
| Sample articles                                |  2 of 10 (20.0%) |   7 of 10 (70.0%) |
| Unsupported questions that found something     |   1 of 6 (16.7%) |    2 of 6 (33.3%) |
| Empty questions that found something           |    0 of 3 (0.0%) |     0 of 3 (0.0%) |

Exact names and file types are found for 10 of 10 by both, in the same places.

Most keyword misses are whole sentences: unless a question is exactly a heading, alias or control name, keyword search needs two thirds of its distinct words (joining words like `how` aside) in one section, and people use other words than the article does. The sample is small, so one question is worth about three points. Finding a correct section for 98% is a longer-term goal that needs a larger manual and more questions, not a target for this set.

## The hybrid ranking

`src/shared/help-docs/hybrid.ts` combines the keyword ranking with Shimmer's by section reference (#5808). Both assistants, the Help window and `npm run help:check -- --search` get this one order.

- **Exact names first.** A section whose whole label the query is, or that has a file type the query names (`.sql.gz`), keeps its keyword place above the rest.
- **The rest by reciprocal rank fusion**: a section counts 1 / (60 + its place) for each ranking that has it in its first ten. Equal sections keep their keyword order.
- **Evidence.** Shimmer scores every section that shares a word with the query, so one found by meaning counts only when it has at least a third of the query's weight, and a fifth by how much the section is about it. Both are shares of the query's own weights, so they don't move as articles are added.
- **English.** Queries with a letter outside the Latin script, and queries of one word, are searched by keyword alone, in any locale. Queries in French, German, Spanish and other Latin-script languages have too little evidence to find anything by meaning. Translated titles and aliases are found by keyword.

The two shares were chosen on the tuning questions alone. Hybrid finds 16 of those 23 against keyword's 6, and something for 2 of the 12 unsupported ones against none. The held-out questions were first asked of it after that.

**What improved** on held-out questions, among 17 found that were not and 3 that moved up: "bring across my old blog" (third place), "will the photos from my old site come over too" (second), "keep writing in WordPress and have new posts show up in Studio" (first), "how can I save a version before a big change" (first) and "undo what the AI just did" (first).

**What got worse.** No question with an answer lost one or moved down. "merge two projects into one", which Help doesn't cover, now finds three WordPress import sections, and "import my Wix site" still finds five. Five held-out questions are still missed, such as "alt text for blind visitors", and "publish my site and connect my domain" finds only its second half.

**What it costs.** The semantic files are 705,924 bytes, already in every package since #5804 and now read. The search thread's code grows by about 22 KB minified, most of it the tokenizer's character classes. The first query that can use meaning takes about 160 ms more on an M-series Mac, once for each search thread, and holds about 2 MB there until the thread ends. Later searches take under 1 ms. #5813 measures this in the packaged app.

When the semantic files are missing, damaged or from other Help, or a search with them fails, the thread answers from the keyword ranking until it ends, without trying them again.

## Extending it

- **A question**: add it to `questions.yaml`, worded before looking at what search returns. No code changes. The report names any that repeat an article's own words.
- **A competing article**: add a Markdown file under `en/`, in the format of [documentation/README.md](../documentation/README.md), with an ID starting `sample.`.
- **A ranking**: add it to `RANKINGS` in `scripts/help-search/relevance.ts`, a function from the articles, parsed and compiled, to one that returns references, best first. `npm run help:relevance -- --ranking <name>` then measures it on the same inputs and lists every question that got better or worse than the keyword baseline.

Editing a question, a sample article or a published article changes the inputs, so the report says the baseline no longer applies rather than comparing unlike runs. Record it again in the same change when the ranking is being worked on. An article edit alone doesn't have to. A change to keyword ranking should record it too: the unit tests (`tests/unit/help-relevance.test.ts`) check the scoring and the questions that must pass, never the exact baseline, which only `--check` does.
