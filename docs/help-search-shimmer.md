# Shimmer for offline Help search

Semantic Help search (#5765) scores queries with [Shimmer](https://huggingface.co/minishlab/shimmer), a small sparse retrieval model from the Minish Lab. Shimmer expands each document onto related tokens when it is indexed, so a query needs no model at all: its own tokens, weighted, against postings compiled at build time. This page covers the adapter from #5773: the pinned assets, the two halves of the code, the reference data that checks them, and how to refresh it all. It also covers how the data is built and packaged with the app (#5804). Help's search thread loads it (#5803), and [the hybrid ranking](help-search-relevance.md#the-hybrid-ranking) combines it with keyword results (#5808).

## Pinned assets

`resources/help-search/shimmer/` holds three files from revision [`5340bba846fb05cd1f1b8f027f2659f5fdbf2f06`](https://huggingface.co/minishlab/shimmer/tree/5340bba846fb05cd1f1b8f027f2659f5fdbf2f06), unmodified, with their sizes and SHA-256 hashes in `source.json`.

| File                |   Bytes | Contents                                                                                                           |
| ------------------- | ------: | ------------------------------------------------------------------------------------------------------------------ |
| `model.safetensors` | 850,656 | The codes: a 30,000 × 30,000 sparse matrix with 76,292 entries, each token's own weight and its nearest neighbours |
| `tokenizer.json`    | 448,224 | The 30,000-token WordPiece vocabulary of `minishlab/blink-8M`, with BERT normalization                             |
| `config.json`       |     311 | `k1` 0.2, `norm_coefficient` 2, `length_exponent` 0.4, `max_length` 2,048                                          |

The model card declares the MIT License, and `blink-8M`, whose tokenizer and embeddings Shimmer is built from, is MIT as well. The repository has no separate licence file. `NOTICE`, beside the files, holds the attribution and the licence's text, which the build carries into the app's third-party notices (`helpSearchNotice` in `build/notices.cjs`). The repository's `sparse_encoder.py` is remote code for Sentence Transformers: it is never downloaded or run.

None of these files is packaged from here: `electron-builder.yml` ships only the `resources/` folders it lists. The app gets the tokenizer and the compiled tables from the build's output ("What a build ships", below).

## Two halves

**The build-side encoder**, `scripts/help-search/shimmer-encoder.ts`, is the only code that reads the codes. `loadPinnedShimmerModel()` checks the files against `source.json` before it reads them. `encodeDocument()` gives a section's vector as Model2Vec's `encode_document` does, and two functions compile the files the scorer loads:

- `buildQueryData()`: each token's query weight, its own code value squared, as `query_weights`.
- `compilePostings(sections)`: for every token, the sections whose vector has it, in section order, with that weight.

**The query scorer**, `src/shared/help-search/shimmer/scorer.ts`, loads the original `tokenizer.json` text and those two files with `loadShimmerScorer()`. A query's vector is the square root of each token's count times its query weight, and a section's score is the dot product with its vector. `search()` returns the sections that share a token with the query, best first, ten by default, each with how much of the query it has and how far that rests on more than one word. `release()` drops everything the scorer holds. The scorer imports no Node built-in and none of the encoder, so a plain JavaScript worker can run it on macOS (arm64 and x64), Windows x64 and Linux x64. It needs no Python, GPU, native runtime, network or model download.

Both compiled files use the safetensors container, with string metadata naming their format and version, the Shimmer revision, the tokenizer's SHA-256 and a digest of all three pinned files. The scorer refuses anything else, including files compiled from another revision, from other model files at the same revision, or for another tokenizer. It also refuses weights that are negative or not finite, a section reference that repeats, and postings out of range or out of order.

## What a build ships

Every main build encodes Help (`scripts/help-semantic.ts`, called by the plugin in `scripts/help-build.ts`), so dev, `build`, `pack` and `dist` all do, offline, on every platform. It reads the pinned files from the checkout and writes three files beside the keyword index, which `out/**` carries into `app.asar`:

| File in `out/main/help/`        | Contents                             |
| ------------------------------- | ------------------------------------ |
| `semantic/tokenizer.json`       | The tokenizer, as published          |
| `semantic/query.safetensors`    | The query weights                    |
| `semantic/postings.safetensors` | The postings of this Help's sections |

**What is encoded.** The English sections, in catalogue order: the vocabulary is English. As in the keyword index, an article's title and aliases go on its first section, followed by that section's heading, if it has one, and its text. Every other section has its heading and text. The words are normalized to NFC with one space between them. `HELP_SEMANTIC_NORMALIZATION` names that recipe: change it whenever the recipe changes.

**What ties it together.** `manifest.json` names the model's repository, revision and digest, the scoring parameters, the sizes of the vocabulary, sections and postings, and each file's size and SHA-256. The tokenizer's is the published file's. `sectionsSha256` is the digest of the encoded sections and the normalization, and the postings carry it in their header with one digest of the catalogue, content and keyword index. So postings from another compilation are refused even when the section references are the same. `loadHelpSemantic()` in `src/shared/help-docs/semantic.ts` checks all of it. It also holds the sections the postings name to the catalogue's, each in its place. The build runs that check on its own output before writing it, `npm run help:check -- --built` runs it on what a build wrote, and the search thread runs it on the installed files before it ranks with them.

**When a build fails.** A pinned file that is missing, or that `source.json` does not match, fails the build with the file's path and how to restore it.

**Rebuilding.** Everything is rebuilt each time and nothing is cached, so a removed section leaves nothing behind, and another model, tokenizer or normalization gives other digests. The same inputs give the same bytes.

**Who reads it.** Only `src/main/help/semantic.ts` opens the installed files, for the search thread's first query that can use them, and it loads the scorer, so nothing at launch or in the article reader may import it. Reading and keyword search never look at the semantic files or at what the manifest says of them.

### Runtime data sizes

Uncompressed, as `tests/unit/shimmer-encoder.test.ts` and `tests/unit/help-semantic.test.ts` hold them (`npm run help:check` prints the current ones):

| Data                                                                                                |                   Bytes |
| --------------------------------------------------------------------------------------------------- | ----------------------: |
| `tokenizer.json`, as published                                                                      |                 448,224 |
| Query data: 30,000 float32 weights, plus a header of about 400 bytes                                |                 120,392 |
| Postings: 30,001 uint32 offsets, then 8 bytes per posting, plus a header and the section references | 120,004 + 8 per posting |

On 2026-12-14 the two published articles, 10 sections, had 2,033 postings, so their file was 137,308 bytes and the three files together were 705,924. The seven sample sections of the reference data have 401 postings. A section has a posting for each token its vector reaches: its own tokens and their neighbours, about three times its distinct tokens in that sample.

## The tokenizer

`src/shared/help-search/shimmer/tokenizer.ts` reproduces the pipeline `tokenizer.json` names, and refuses any other: Hugging Face's `BertNormalizer` (clean text, spaces around CJK ideographs, NFD with nonspacing marks dropped, then each code point lowercased alone), `BertPreTokenizer`, and greedy longest-match WordPiece with a 100-character word limit. A literal `[UNK]` in the text is the unknown token, as it is for the reference. On top of that it applies model2vec-rs's cuts. The text is cut to 2,048 × 6 code points (the vocabulary's median token length is 6) and its IDs to the first 2,048, then unknown tokens are dropped.

The Rust crates behind the reference know an older Unicode than JavaScript engines do. A mark or punctuation sign assigned since then would make a JavaScript tokenizer split or drop a word the reference keeps whole. So the character classes come from the reference itself: which characters clean text removes and which it turns into a space, which marks accent stripping drops after NFD, and which characters the pre-tokenizer isolates as punctuation. `unicode-classes.json` holds them as about 620 ranges, with the marks NFD would reorder listed apart: dropping those before NFD gives the same text and spares it sorting a long run of marks. NFD, run over the whole text as the reference runs it, and lowercasing are the engine's. On Node 24, every code point gives the reference's IDs (`tests/unit/shimmer-codepoints-slow.test.ts`).

## Reference data and tolerance

`scripts/help-search/shimmer-reference.py` runs the reference implementation, Model2Vec 0.13.0 and its Rust backend model2vec-rs 0.6.1, on the committed assets. It writes:

- `src/shared/help-search/shimmer/unicode-classes.json`: the character classes above.
- `tests/unit/fixtures/shimmer/reference.json`: token IDs for 25 texts, the vectors of 9 queries and 7 sections, and the 63 scores between them. The texts cover repeated words, punctuation, WordPress terms, unknown tokens, empty text, non-Latin scripts and both length cuts.
- `tests/unit/fixtures/shimmer/codepoints.json`: a digest of the reference's IDs for every code point, in blocks of 256.

It also checks that Hugging Face `tokenizers` and model2vec-rs agree on every code point. Each file records the revision and package versions it came from.

Token IDs must match exactly. Values are compared with a relative tolerance:

- **Vector values: 2 × 10⁻⁶.** The adapter rounds to float32 at every step, in the reference's order. The only difference left is `pow`: double precision rounded to float32, against the platform's `powf`. Each call can differ by one float32 unit, about 1.2 × 10⁻⁷, and a value goes through two calls.
- **Scores: 10⁻⁵.** Scores are summed in double precision where SciPy sums in float32, which adds a few more units over a long query.

The largest differences measured are 1.3 × 10⁻⁷ for section values, 4 × 10⁻⁸ for query values and 5.5 × 10⁻⁸ for scores.

## Refreshing

Routine builds and tests read only the committed files. They never touch the network. Refreshing is explicit:

1. `node scripts/help-search/shimmer-assets.mjs --check` hashes the committed files against `source.json`, offline. `--download` fetches them again at the pinned revision, and keeps them only if every size and hash matches.
2. To move to another revision, run `node scripts/help-search/shimmer-assets.mjs --download --revision <full commit hash>`. It fetches only the three files and writes their new sizes and hashes to `source.json`. Review the diff, the model card's licence and `NOTICE`.
3. Regenerate the reference data with `uv run scripts/help-search/shimmer-reference.py` ([uv](https://docs.astral.sh/uv/) installs the pinned Python 3.12 packages the script lists). Update the package pins first when the new revision needs a newer Model2Vec.
4. Run the Shimmer tests: `tests/unit/shimmer-*.test.ts`, and the slow `tests/unit/shimmer-codepoints-slow.test.ts`.
