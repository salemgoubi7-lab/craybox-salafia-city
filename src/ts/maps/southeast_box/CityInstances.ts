/**
 * Pure per-instance buffer math for the city instanced batches.
 *
 * Kept free of three.js so the packing, compaction, and tint rules can be unit tested directly.
 * Every buffer here is a flat `Float32Array` uploaded verbatim to the GPU, which is why the tint for
 * *every* published slot is rewritten on each flush: an instance that keeps its slot index but is
 * republished would otherwise keep a stale (or zeroed) tint and render pitch black.
 */

export const MATRIX_STRIDE = 16;
export const TINT_STRIDE = 3;

/**
 * Copies the rows flagged in `visible` into `out`, preserving order.
 * Returns the number of rows published.
 */
export function compactRows(source: Float32Array, stride: number, visible: Uint8Array, out: Float32Array): number {
  let published = 0;
  const limit = Math.min(visible.length, Math.floor(source.length / stride));
  for (let i = 0; i < limit; i += 1) {
    if (!visible[i]) continue;
    const src = i * stride;
    const dst = published * stride;
    for (let k = 0; k < stride; k += 1) out[dst + k] = source[src + k];
    published += 1;
  }
  return published;
}

/**
 * Compacts an index list the same way `compactRows` compacts payload rows.
 * `visible[i] !== 0` publishes `source[i]` into `out`, in order.
 */
export function compactVisibleInstances(source: Int32Array, visible: Uint8Array, out: Int32Array): number {
  let published = 0;
  const limit = Math.min(visible.length, source.length, out.length);
  for (let i = 0; i < limit; i += 1) {
    if (!visible[i]) continue;
    out[published] = source[i];
    published += 1;
  }
  return published;
}

/** Writes one per-instance tint. Always writes all three channels, never conditionally. */
export function writeInstanceTint(buffer: Float32Array, slot: number, r: number, g: number, b: number): void {
  const offset = slot * TINT_STRIDE;
  buffer[offset] = r;
  buffer[offset + 1] = g;
  buffer[offset + 2] = b;
}

/** Copies a 16-float matrix row into an instance buffer slot. */
export function writeInstanceMatrix(buffer: Float32Array, slot: number, matrix: ArrayLike<number>): void {
  const offset = slot * MATRIX_STRIDE;
  for (let i = 0; i < MATRIX_STRIDE; i += 1) buffer[offset + i] = matrix[i];
}

/** Grows (if required) and returns a tint buffer that can hold `slots` RGB triples. */
export function ensureTintBuffer(buffer: Float32Array | null, slots: number): Float32Array {
  const needed = Math.max(0, slots) * TINT_STRIDE;
  if (buffer && buffer.length >= needed) return buffer;
  const next = new Float32Array(needed);
  if (buffer) next.set(buffer.subarray(0, Math.min(buffer.length, needed)));
  return next;
}

function hash01(seed: number): number {
  let h = Math.imul(seed ^ 0x9e3779b9, 0x85ebca6b) | 0;
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/**
 * Subtle per-instance multiplier around white. Kept near 1 so the baked textures stay readable; the
 * ±`spread` range is enough to break up the "one building stamped 300 times" look.
 */
export function computeInstanceTint(seed: number, spread: number = 0.12): Rgb {
  const r = hash01(seed ^ 0x1b56c4e9);
  const g = hash01(seed ^ 0x7feb352d);
  const b = hash01(seed ^ 0x2545f491);
  return {
    r: 1 + (r - 0.5) * 2 * spread,
    g: 1 + (g - 0.5) * 2 * spread,
    b: 1 + (b - 0.5) * 2 * spread,
  };
}

/** Zone-specific tint bias. Piers read cooler, desert stock warmer, villas paler. */
export function zoneTintBias(zone: string): Rgb {
  switch (zone) {
    case 'harbour_pier':
      return { r: 0.92, g: 0.96, b: 1.04 };
    case 'desert_cabin':
      return { r: 1.06, g: 1.0, b: 0.9 };
    case 'mountain_cabin':
      return { r: 0.94, g: 0.99, b: 0.94 };
    case 'villa':
      return { r: 1.04, g: 1.02, b: 1.0 };
    case 'downtown_skyscraper':
      return { r: 0.98, g: 0.99, b: 1.03 };
    default:
      return { r: 1, g: 1, b: 1 };
  }
}

/** Multiplies an instance tint by a zone bias and clamps to a sane multiplier range. */
export function applyZoneBias(tint: Rgb, bias: Rgb): Rgb {
  const clamp = (v: number): number => (v < 0.55 ? 0.55 : v > 1.45 ? 1.45 : v);
  return { r: clamp(tint.r * bias.r), g: clamp(tint.g * bias.g), b: clamp(tint.b * bias.b) };
}

/** Depth of every channel is finite and non-zero: the guard that keeps buildings out of black. */
export function isVisibleTint(buffer: Float32Array, slot: number): boolean {
  const offset = slot * TINT_STRIDE;
  if (offset + 2 >= buffer.length) return false;
  const r = buffer[offset];
  const g = buffer[offset + 1];
  const b = buffer[offset + 2];
  return Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b) && r > 0 && g > 0 && b > 0;
}
