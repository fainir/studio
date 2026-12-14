/**
 * A strict reader for the safetensors container (https://github.com/huggingface/safetensors#format), which holds
 * Shimmer's model and the runtime tables compiled from it (#5773): an 8-byte little-endian header length, a JSON
 * header of tensors and string metadata, then the tensors' little-endian bytes. Plain TypeScript, so the query scorer
 * reads its data the same way on every platform. The writer is build-side, in scripts/help-search/shimmer-encoder.ts.
 */
import { ShimmerDataError } from './errors';

export type SafetensorsDtype = 'F32' | 'I32' | 'U32' | 'I64';

const DTYPE_BYTES: Record<SafetensorsDtype, number> = { F32: 4, I32: 4, U32: 4, I64: 8 };
/** The largest header this reader accepts, as the reference implementation caps it. */
const MAX_HEADER_BYTES = 100_000_000;

export interface SafetensorsTensor {
  readonly dtype: SafetensorsDtype;
  readonly shape: readonly number[];
  /** The tensor's bytes, a view into the file. */
  readonly bytes: Uint8Array;
}

export interface SafetensorsFile {
  readonly metadata: Readonly<Record<string, string>>;
  readonly tensors: ReadonlyMap<string, SafetensorsTensor>;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Read a safetensors file. Refuses a header that is too long, not JSON or not the format's shape, a dtype other than
 * F32, I32, U32 and I64, a byte range that does not fit its shape, and ranges that overlap, leave a gap or do not cover
 * the whole data section. `name` is used in error messages.
 */
export function readSafetensors(bytes: Uint8Array, name: string): SafetensorsFile {
  const fail = (message: string): never => {
    throw new ShimmerDataError(`${name}: ${message}`);
  };
  if (!(bytes instanceof Uint8Array)) fail('is not bytes');
  if (bytes.byteLength < 8) fail('is too short to be a safetensors file');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getBigUint64(0, true);
  if (headerLength > BigInt(Math.min(MAX_HEADER_BYTES, bytes.byteLength - 8))) fail('has a header longer than the file');
  const headerEnd = 8 + Number(headerLength);
  let header: unknown;
  try {
    header = JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(8, headerEnd)));
  } catch (error) {
    fail(`has a header that is not JSON (${(error as Error).message})`);
  }
  if (!isRecord(header)) return fail('has a header that is not an object');

  let metadata: Record<string, string> = {};
  const ranges: { name: string; start: number; end: number }[] = [];
  const tensors = new Map<string, SafetensorsTensor>();
  const dataLength = bytes.byteLength - headerEnd;
  for (const [key, entry] of Object.entries(header)) {
    if (key === '__metadata__') {
      if (!isRecord(entry) || Object.values(entry).some((v) => typeof v !== 'string')) fail('has metadata that is not strings');
      metadata = entry as Record<string, string>;
      continue;
    }
    if (!isRecord(entry)) return fail(`tensor ${key} is not an object`);
    const { dtype, shape, data_offsets: offsets } = entry;
    if (typeof dtype !== 'string' || !Object.hasOwn(DTYPE_BYTES, dtype))
      fail(`tensor ${key} has unsupported dtype ${JSON.stringify(dtype)}`);
    if (!Array.isArray(shape) || shape.some((d) => !Number.isSafeInteger(d) || d < 0)) fail(`tensor ${key} has an invalid shape`);
    if (!Array.isArray(offsets) || offsets.length !== 2 || offsets.some((o) => !Number.isSafeInteger(o) || o < 0)) {
      fail(`tensor ${key} has invalid data offsets`);
    }
    const [start, end] = offsets as [number, number];
    if (start > end || end > dataLength) fail(`tensor ${key} lies outside the file`);
    // In 64 bits, as the reference reader counts: a product that overflows is refused even when a later zero would
    // hide it.
    let elements = 1n;
    for (const d of shape as number[]) {
      elements *= BigInt(d);
      if (elements >= 2n ** 64n) fail(`tensor ${key} has a shape whose size overflows`);
    }
    if (BigInt(end - start) !== elements * BigInt(DTYPE_BYTES[dtype as SafetensorsDtype]))
      fail(`tensor ${key} has ${end - start} bytes for shape [${shape}]`);
    ranges.push({ name: key, start, end });
    tensors.set(key, {
      dtype: dtype as SafetensorsDtype,
      shape: shape as number[],
      bytes: bytes.subarray(headerEnd + start, headerEnd + end)
    });
  }
  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  let at = 0;
  for (const range of ranges) {
    if (range.start !== at) fail(`tensor ${range.name} ${range.start < at ? 'overlaps another' : 'leaves a gap before it'}`);
    at = range.end;
  }
  if (at !== dataLength) fail(`has ${dataLength - at} bytes after its last tensor`);
  return { metadata, tensors };
}

/** The named tensor, checked for dtype and rank. */
export function tensorOf(
  file: SafetensorsFile,
  key: string,
  dtypes: readonly SafetensorsDtype[],
  rank: number,
  name: string
): SafetensorsTensor {
  const tensor = file.tensors.get(key);
  if (!tensor) throw new ShimmerDataError(`${name}: has no ${key} tensor`);
  if (!dtypes.includes(tensor.dtype)) throw new ShimmerDataError(`${name}: ${key} is ${tensor.dtype}, not ${dtypes.join(' or ')}`);
  if (tensor.shape.length !== rank) throw new ShimmerDataError(`${name}: ${key} has rank ${tensor.shape.length}, not ${rank}`);
  return tensor;
}

/** A tensor's values as a new, aligned typed array, read little-endian whatever the platform's byte order. */
export function float32Values(tensor: SafetensorsTensor): Float32Array {
  const view = new DataView(tensor.bytes.buffer, tensor.bytes.byteOffset, tensor.bytes.byteLength);
  const out = new Float32Array(tensor.bytes.byteLength / 4);
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true);
  return out;
}

/** A U32 or I32 tensor's values as unsigned integers; a negative I32 is refused. */
export function uint32Values(tensor: SafetensorsTensor, name: string): Uint32Array {
  const view = new DataView(tensor.bytes.buffer, tensor.bytes.byteOffset, tensor.bytes.byteLength);
  const out = new Uint32Array(tensor.bytes.byteLength / 4);
  for (let i = 0; i < out.length; i++) {
    const value = tensor.dtype === 'I32' ? view.getInt32(i * 4, true) : view.getUint32(i * 4, true);
    if (value < 0) throw new ShimmerDataError(`${name}: has a negative index`);
    out[i] = value;
  }
  return out;
}
