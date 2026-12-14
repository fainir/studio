# /// script
# requires-python = "==3.12.*"
# dependencies = [
#   "model2vec[sparse]==0.13.0",
#   "model2vec-rs==0.6.1",
#   "tokenizers==0.23.3",
#   "numpy==2.5.5",
#   "scipy==1.18.1",
# ]
# ///
"""Shimmer's known answers from the Model2Vec reference implementation (#5773).

A one-off preparation step, run by hand and never by a build or a test:

    uv run scripts/help-search/shimmer-reference.py

It reads the pinned assets in resources/help-search/shimmer/ (checked against source.json first), so the only network
use is uv installing the pinned packages above. It runs no code from the model repository: Model2Vec loads the
safetensors, config and tokenizer itself. It writes:

- src/shared/help-search/shimmer/unicode-classes.json: the reference tokenizer's own character classes (what its
  normalizer removes or turns into a space, the marks accent stripping drops, and what its pre-tokenizer isolates as
  punctuation), so the TypeScript
  tokenizer follows the reference's Unicode tables rather than the JavaScript engine's newer ones.
- tests/unit/fixtures/shimmer/reference.json: token IDs, query and document vectors and their scores for a small set
  of texts, compared by tests/unit/shimmer-*.test.ts.
- tests/unit/fixtures/shimmer/codepoints.json: a digest of the reference's token IDs for every code point, compared by
  tests/unit/shimmer-codepoints-slow.test.ts.

docs/help-search-shimmer.md says when and how to run it.
"""

from __future__ import annotations

import hashlib
import json
import platform
import unicodedata
import sys
from importlib.metadata import version
from pathlib import Path

import numpy as np
from model2vec.sparse import SparseStaticModel
from tokenizers import Tokenizer
from tokenizers.normalizers import BertNormalizer
from tokenizers.pre_tokenizers import BertPreTokenizer

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "resources" / "help-search" / "shimmer"
CLASSES_OUT = ROOT / "src" / "shared" / "help-search" / "shimmer" / "unicode-classes.json"
FIXTURES = ROOT / "tests" / "unit" / "fixtures" / "shimmer"

# Texts whose token IDs are compared. A `recipe` builds a long text from a short one: `text` repeated `times` times,
# then `then`.
TOKEN_CASES: list[dict] = [
    {"name": "empty", "text": ""},
    {"name": "white space only", "text": " \t\n 　 "},
    {"name": "help question", "text": "Hey, how do I import my old site from WordPress?"},
    {"name": "repeated words", "text": "plugin plugin plugin Plugin PLUGIN"},
    {"name": "punctuation", "text": "Hello, world! (Draft) — “quoted”; 50% off: $9.99 & more... #tags @user ~tilde"},
    {"name": "wordpress terms", "text": "wp-admin/permalinks, WooCommerce & Gutenberg blocks: shortcodes, wp_options, .htaccess"},
    {"name": "unknown symbols", "text": "launch \U0001F680 ☃ ͸ rocket"},
    {"name": "unknown inside a word", "text": "wordpress͸wordpress wordpress[UNK]wordpress"},
    {"name": "literal unknown token", "text": "[UNK] [unk] a[UNK]b"},
    {"name": "newer unicode mark", "text": "ab࢘c test\U00010EADupload"},
    {"name": "controls and format characters", "text": "a\u0000b\u0007c​d­e�f\u0085g\u000bh\u000ci"},
    {"name": "accents", "text": "Café café naïve Ångström résumé İstanbul"},
    {"name": "greek", "text": "ΟΔΟΣ οδος Αθήνα"},
    {"name": "chinese", "text": "你好世界，如何导入网站？"},
    {"name": "cjk extension blocks", "text": "A\U0002B920B A\U0002B820B"},
    {"name": "japanese", "text": "ワードプレスからインポート"},
    {"name": "korean", "text": "워드프레스 가져오기"},
    {"name": "arabic", "text": "استيراد موقع ووردبريس"},
    {"name": "cyrillic", "text": "Импорт сайта из WordPress"},
    {"name": "hundred-character word", "text": "α" * 100},
    {"name": "hundred-and-one-character word", "text": "α" * 101 + " page"},
    {"name": "subword split", "text": "unbelievableness reimportable hyperlinking"},
    {"name": "long text cut by characters", "recipe": {"text": "\U0001F680", "times": 12283, "then": " post page"}},
    {"name": "long text cut by tokens", "recipe": {"text": "[UNK] ", "times": 2047, "then": "a b"}},
    {"name": "many words", "recipe": {"text": "page post menu ", "times": 900, "then": "end"}},
]

# Help-style sections the documents are encoded from, and queries scored against them.
DOCUMENTS: list[dict] = [
    {
        "name": "import-wordpress",
        "text": "Import from WordPress. Export your WordPress site as a WXR file from Tools, then choose WordPress in "
        "Import. Studio brings in pages, posts, categories, tags and media, and shows a review before anything "
        "changes.",
    },
    {
        "name": "publish-netlify",
        "text": "Publish to Netlify. Connect your Netlify account, choose a site name and publish. Each publish uploads "
        "the changed files, and your custom domain keeps working.",
    },
    {
        "name": "menus",
        "text": "Edit the main menu. Add links to pages and posts, drag them to reorder, and nest items to make a "
        "dropdown.",
    },
    {
        "name": "seo",
        "text": "Search engine optimisation: page titles, meta descriptions, the sitemap and social sharing images.",
    },
    {"name": "fonts", "text": "Choose fonts for headings and body text. Fonts are bundled with your site; nothing loads from Google."},
    {"name": "non-latin", "text": "你好世界。Импорт сайта. Café menú."},
    {"name": "empty", "text": ""},
]

QUERIES: list[dict] = [
    {"name": "help question", "text": "Hey, how do I import my old site from WordPress?"},
    {"name": "repeated words", "text": "publish publish netlify"},
    {"name": "punctuation", "text": "menu!!! (dropdown?) -- reorder..."},
    {"name": "wordpress terms", "text": "WXR export wp-admin permalinks"},
    {"name": "related terms only", "text": "webfont"},
    {"name": "unknown only", "text": "\U0001F680\U0001F680 ☃"},
    {"name": "empty", "text": ""},
    {"name": "non-latin", "text": "导入网站 импорт"},
    {"name": "long", "recipe": {"text": "sitemap titles meta ", "times": 1000, "then": "fonts"}},
]

FILES = ("config.json", "model.safetensors", "tokenizer.json")


def text_of(case: dict) -> str:
    if "text" in case:
        return case["text"]
    recipe = case["recipe"]
    return recipe["text"] * recipe["times"] + recipe["then"]


def write(path: Path, text: str) -> None:
    """UTF-8 with LF endings whatever the platform's locale, as the fixtures hold non-Latin text."""
    path.write_text(text + "\n", encoding="utf-8", newline="\n")


def check_assets() -> dict:
    source = json.loads((ASSETS / "source.json").read_text(encoding="utf-8"))
    for name in FILES:
        data = (ASSETS / name).read_bytes()
        expected = source["files"][name]
        if len(data) != expected["bytes"] or hashlib.sha256(data).hexdigest() != expected["sha256"]:
            sys.exit(f"{name} does not match source.json; run scripts/help-search/shimmer-assets.mjs --check")
    return source


def sparse_row(matrix, row: int) -> dict:
    start, end = matrix.indptr[row], matrix.indptr[row + 1]
    return {
        "indices": [int(i) for i in matrix.indices[start:end]],
        # float32 values written as the shortest decimal that reads back as the same float32.
        "values": [float(np.format_float_positional(v, unique=True)) for v in matrix.data[start:end]],
    }


def ranges(code_points: list[int]) -> list[int]:
    """Sorted code points as flat [start, end, start, end, ...] inclusive ranges."""
    out: list[int] = []
    for cp in code_points:
        if out and out[-1] == cp - 1:
            out[-1] = cp
        else:
            out += [cp, cp]
    return out


def all_code_points():
    return (cp for cp in range(0x110000) if not 0xD800 <= cp <= 0xDFFF)


def fnv1a(ids_per_code_point: list[list[int]]) -> int:
    """FNV-1a over each ID's four little-endian bytes, with 0xFFFFFFFF after each code point's IDs."""
    h = 0x811C9DC5
    for ids in ids_per_code_point:
        for value in [*ids, 0xFFFFFFFF]:
            for shift in (0, 8, 16, 24):
                h ^= (value >> shift) & 0xFF
                h = (h * 0x01000193) & 0xFFFFFFFF
    return h


def main() -> None:
    source = check_assets()
    model = SparseStaticModel.from_pretrained(str(ASSETS), force_download=False)
    rust = model.rust_tokenizer
    raw = Tokenizer.from_file(str(ASSETS / "tokenizer.json"))
    raw.no_truncation()
    if rust.backend != "wordpiece":
        sys.exit(f"model2vec-rs tokenizes with {rust.backend}, not its WordPiece path")
    unk = rust.unk_token_id
    max_length = model.max_length

    def pooled(text: str) -> list[int]:
        ids, _ = rust.tokenize([text], max_length)
        return [int(i) for i in ids]

    def raw_ids(text: str) -> list[int]:
        return raw.encode(text, add_special_tokens=False).ids

    # The reference's character classes, from its own normalizer and pre-tokenizer, one code point at a time: what
    # clean text removes and what it turns into a space (before NFD), and what accent stripping removes (after it).
    clean = BertNormalizer(clean_text=True, handle_chinese_chars=False, strip_accents=False, lowercase=False)
    strip = BertNormalizer(clean_text=False, handle_chinese_chars=False, strip_accents=True, lowercase=False)
    pre_tokenizer = BertPreTokenizer()
    removed: list[int] = []
    space: list[int] = []
    marks: list[int] = []
    punctuation: list[int] = []
    blocks: dict[int, list[list[int]]] = {}
    texts = [f"x{chr(cp)}x" for cp in all_code_points()]
    encodings = raw.encode_batch(texts, add_special_tokens=False)
    pooled_all, offsets = rust.tokenize(texts, None)
    for index, cp in enumerate(all_code_points()):
        ch = chr(cp)
        cleaned = clean.normalize_str(ch)
        if cleaned == "":
            removed.append(cp)
        elif cleaned == " ":
            space.append(cp)
        elif cleaned == ch and unicodedata.normalize("NFD", ch) == ch and strip.normalize_str(ch) == "":
            marks.append(cp)
        if len(pre_tokenizer.pre_tokenize_str(f"a{ch}a")) == 3:
            punctuation.append(cp)
        ids = encodings[index].ids
        # Both reference tokenizers agree on every code point, unknown tokens aside.
        rust_ids = [int(i) for i in pooled_all[offsets[index] : offsets[index + 1]]]
        if rust_ids != [i for i in ids if i != unk]:
            sys.exit(f"tokenizers and model2vec-rs disagree on U+{cp:04X}: {ids} and {rust_ids}")
        blocks.setdefault(cp >> 8, []).append(ids)
    # One digest per block of 256 code points; the surrogate blocks have none.
    digests = [f"{fnv1a(blocks[b]):08x}" if b in blocks else "" for b in range(0x1100)]

    versions = {
        "python": platform.python_version(),
        "model2vec": version("model2vec"),
        "model2vec-rs": version("model2vec-rs"),
        "tokenizers": version("tokenizers"),
        "numpy": version("numpy"),
        "scipy": version("scipy"),
    }
    provenance = {
        "repo": source["repo"],
        "revision": source["revision"],
        "generatedBy": "scripts/help-search/shimmer-reference.py",
        "versions": versions,
    }

    mark_set = set(marks)
    sorted_marks = [
        cp
        for cp in all_code_points()
        if clean.normalize_str(chr(cp)) == chr(cp)
        and all(ord(part) in mark_set and unicodedata.combining(part) for part in unicodedata.normalize("NFD", chr(cp)))
    ]
    classes = {
        "source": {**provenance, "from": "tokenizers BertNormalizer and BertPreTokenizer, one code point at a time"},
        "removed": ranges(removed),
        "space": ranges(space),
        "marks": ranges(marks),
        # Code points whose decomposition is only marks with a nonzero canonical combining class, which the tokenizer
        # may drop before NFD: removing them from a run NFD sorts leaves the others in the same order, and saves
        # sorting a long run of them.
        "sortedMarks": ranges(sorted_marks),
        "punctuation": ranges(punctuation),
    }
    write(CLASSES_OUT, json.dumps(classes, separators=(",", ":")))

    def token_case(case: dict) -> dict:
        text = text_of(case)
        return {**case, "rawIds": raw_ids(text) if "text" in case else None, "ids": pooled(text)}

    queries = model.encode_query([text_of(q) for q in QUERIES])
    documents = model.encode_document([text_of(d) for d in DOCUMENTS])
    scores = (queries @ documents.T).toarray()
    reference = {
        "source": provenance,
        "medianTokenLength": rust.median_token_length,
        "maxLength": max_length,
        "unkId": unk,
        "tokens": [token_case(case) for case in TOKEN_CASES],
        "queries": [{**q, "ids": pooled(text_of(q)), "vector": sparse_row(queries, i)} for i, q in enumerate(QUERIES)],
        "documents": [{**d, "vector": sparse_row(documents, i)} for i, d in enumerate(DOCUMENTS)],
        "scores": [[float(np.format_float_positional(np.float32(v), unique=True)) for v in row] for row in scores],
    }
    FIXTURES.mkdir(parents=True, exist_ok=True)
    write(FIXTURES / "reference.json", json.dumps(reference, ensure_ascii=False, indent=1))
    write(
        FIXTURES / "codepoints.json",
        json.dumps({"source": provenance, "context": "x{code point}x", "blockSize": 256, "digests": digests}),
    )
    print(f"Wrote {CLASSES_OUT.relative_to(ROOT)} and {FIXTURES.relative_to(ROOT)}/")


if __name__ == "__main__":
    main()
