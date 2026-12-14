/** Shimmer data that is malformed, non-finite, or from another model, tokenizer or format version (#5773). */
export class ShimmerDataError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ShimmerDataError';
  }
}
