# Measuring Help search

`npm run help:relevance` asks Help search a fixed set of questions and reports how often the right section is in the first ten results (#5786). It exists to show whether a change to the ranking, such as combining keyword search with [Shimmer](help-search-shimmer.md) (#5808), finds more than it loses. It runs offline on this checkout: no model, service or user data.

```sh
npm run help:relevance                # the report, and what changed from the recorded baseline
npm run help:relevance -- --tuning    # only the tuning questions, while adjusting a ranking
npm run help:relevance -- --check     # also fail unless the baseline is reproduced exactly
npm run help:relevance -- --record    # write the keyword ranking's results as the new baseline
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

## The keyword baseline

Recorded on 2026-12-14, for held-out questions:

| Measure | Keyword |
| --- | ---: |
| Correct section in the first ten | 10 of 32 (31.3%) |
| Everything needed in the first ten | 10 of 32 (31.3%) |
| First correct section in first place | 6 of 32 (18.8%) |
| WordPress | 7 of 15 (46.7%) |
| History | 1 of 7 (14.3%) |
| Sample articles | 2 of 10 (20.0%) |
| Unsupported questions that found something | 1 of 6 (16.7%) |
| Empty questions that found something | 0 of 3 (0.0%) |

Exact names and file types are found for 6 of 6. Most misses are whole sentences: unless a question is exactly a heading, alias or control name, keyword search needs two thirds of its distinct words (joining words like `how` aside) in one section, and people use other words than the article does. The sample is small, so one question is worth about three points. Finding a correct section for 98% is a longer-term goal that needs a larger manual and more questions, not a target for this set.

## Extending it

- **A question**: add it to `questions.yaml`, worded before looking at what search returns. No code changes. The report names any that repeat an article's own words.
- **A competing article**: add a Markdown file under `en/`, in the format of [documentation/README.md](../documentation/README.md), with an ID starting `sample.`.
- **A ranking**: add it to `RANKINGS` in `scripts/help-search/relevance.ts`, a function from the compiled articles to one that returns references, best first. `npm run help:relevance -- --ranking <name>` then measures it on the same inputs and lists every question that got better or worse than the keyword baseline.

Editing a question, a sample article or a published article changes the inputs, so the report says the baseline no longer applies rather than comparing unlike runs. Record it again in the same change when the ranking is being worked on. An article edit alone doesn't have to. A change to keyword ranking should record it too: the unit tests (`tests/unit/help-relevance.test.ts`) check the scoring and the questions that must pass, never the exact baseline, which only `--check` does.
