/**
 * Compiles Studio Help's semantic data for a build (#5804): the English sections the keyword index covers, encoded with
 * the pinned Shimmer model (scripts/help-search/shimmer-encoder.ts) into the three files a search needs
 * (src/shared/help-docs/semantic.ts). Only builds run this. The model is read from the checkout and checked against its
 * reviewed hashes every time, nothing is kept between builds, and nothing is downloaded.
 */
import { HELP_BASE_LOCALE, resolveHelpSections, type HelpCorpus } from '../src/shared/help-docs/corpus';
import type { HelpSemanticEntry } from '../src/shared/help-docs/package';
import {
  HELP_PARTS_DIGEST_KEY,
  HELP_SECTIONS_DIGEST_KEY,
  HELP_SEMANTIC_FILES,
  type HelpSemanticManifest,
  type HelpSemanticPart
} from '../src/shared/help-docs/semantic';
import { readSafetensors } from '../src/shared/help-search/shimmer/safetensors';
import { sha256Hex } from '../src/shared/sha256';
import {
  buildQueryData,
  compilePostings,
  loadPinnedShimmerModel,
  POOL_EXPONENT,
  SHIMMER_ASSETS,
  type ShimmerSection
} from './help-search/shimmer-encoder';

/**
 * How `helpSemanticSections` writes a section's words. Change it whenever what it writes changes: it is part of the
 * digest the postings are held to.
 */
const HELP_SEMANTIC_NORMALIZATION = 'help-sections-1';

/** One space between words and canonical composition, so how a paragraph is wrapped or typed never changes its vector. */
const normalize = (text: string) => text.normalize('NFC').replace(/\s+/gu, ' ').trim();

/**
 * Every English section's reference and words, in catalogue order. As in the keyword index (`compileHelp`), an
 * article's title and aliases name the whole article, so they go on its first section, its landing place; every other
 * section has its heading and text.
 */
export function helpSemanticSections(corpus: HelpCorpus): ShimmerSection[] {
  const articles = corpus.locales.get(HELP_BASE_LOCALE);
  const landed = new Set<string>();
  return resolveHelpSections(corpus, HELP_BASE_LOCALE).map((section) => {
    const landing = !landed.has(section.article);
    landed.add(section.article);
    const words = [
      ...(landing ? [section.articleTitle, ...(articles?.get(section.article)?.aliases ?? [])] : []),
      // An opening's heading is the article's title, which the landing section already has.
      ...(section.id === null ? [] : [section.heading]),
      section.text
    ];
    return { ref: section.ref, text: normalize(words.join('\n')) };
  });
}

/** The digest of the sections encoded, and of how their words were written. */
export const helpSectionsDigest = (sections: readonly ShimmerSection[]): string =>
  sha256Hex(JSON.stringify([HELP_SEMANTIC_NORMALIZATION, sections.map((s) => [s.ref, s.text])]));

interface HelpSemanticBuild {
  entry: HelpSemanticEntry;
  assets: Record<HelpSemanticPart, Uint8Array>;
}

/**
 * Encodes `corpus`, whose compiled files have the digest `partsSha256` (`helpPartsDigest`), with the pinned model in `modelDir`. Throws `ShimmerDataError` when a pinned file isn't the reviewed one.
 */
export function compileHelpSemantic(corpus: HelpCorpus, partsSha256: string, modelDir = SHIMMER_ASSETS): HelpSemanticBuild {
  const model = loadPinnedShimmerModel(modelDir);
  const sections = helpSemanticSections(corpus);
  const sectionsSha256 = helpSectionsDigest(sections);
  const assets: Record<HelpSemanticPart, Uint8Array> = {
    tokenizer: new TextEncoder().encode(model.tokenizerText),
    query: buildQueryData(model),
    postings: compilePostings(model, sections, {
      [HELP_SECTIONS_DIGEST_KEY]: sectionsSha256,
      [HELP_PARTS_DIGEST_KEY]: partsSha256
    })
  };
  const files = Object.fromEntries(
    (Object.keys(HELP_SEMANTIC_FILES) as HelpSemanticPart[]).map((part) => [
      part,
      { file: HELP_SEMANTIC_FILES[part], sha256: sha256Hex(assets[part]), bytes: assets[part].byteLength }
    ])
  ) as HelpSemanticManifest['files'];
  const { k1, normCoefficient, lengthExponent, maxLength } = model;
  const semantic: HelpSemanticManifest = {
    locale: 'en',
    normalization: HELP_SEMANTIC_NORMALIZATION,
    model: { repo: model.repo, revision: model.revision, sha256: model.modelSha256 },
    vocabulary: model.tokenizer.vocabSize,
    sections: sections.length,
    postings: readSafetensors(assets.postings, HELP_SEMANTIC_FILES.postings).tensors.get('weights')!.shape[0],
    parameters: { k1, normCoefficient, lengthExponent, poolExponent: POOL_EXPONENT, maxLength },
    files
  };
  return { entry: { sectionsSha256, semantic }, assets };
}
