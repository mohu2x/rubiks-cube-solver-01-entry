import { MOVES } from './cube.ts';
import type { Cube } from './cube.ts';

export const ALL_MOVES = Array.from({ length: 18 }, (_, move) => move);
export const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
export const SLICE_POSITIONS = 495;
export const SLICE_PERMUTATIONS = 24;
export const FLIPS = 2048;
const TWISTS = 2187;
const PERMUTATIONS = 40320;

export function rankPermutation(values: Uint8Array, start = 0, size = values.length - start) {
  let rank = 0;
  const end = start + size;
  for (let i = start; i < end - 1; i++) {
    let smaller = 0;
    for (let j = i + 1; j < end; j++) smaller += Number(values[j] < values[i]);
    rank = rank * (end - i) + smaller;
  }
  return rank;
}

export function unrankPermutation(rank: number, size: number, out = new Uint8Array(size)) {
  for (let i = size - 1; i >= 0; i--) {
    const radix = size - i;
    const digit = rank % radix;
    rank = Math.floor(rank / radix);
    for (let j = i + 1; j < size; j++) if (out[j] >= digit) out[j]++;
    out[i] = digit;
  }
  return out;
}

export function encodeOrientation(values: Uint8Array, radix: number) {
  let rank = 0;
  for (let i = 0; i < values.length - 1; i++) rank = rank * radix + values[i];
  return rank;
}

export function decodeOrientation(rank: number, radix: number, out: Uint8Array) {
  let sum = 0;
  for (let i = out.length - 2; i >= 0; i--) {
    const digit = rank % radix;
    out[i] = digit;
    sum += digit;
    rank = Math.floor(rank / radix);
  }
  out[out.length - 1] = (radix - sum % radix) % radix;
}

// Reading equal-weight masks in descending numeric order reverses their colex rank.
export const SLICE_MASKS = new Uint16Array(SLICE_POSITIONS);
const SLICE_RANKS = new Uint16Array(1 << 12);
let sliceRank = 0;
for (let mask = (1 << 12) - 1; mask > 0; mask--) {
  let bits = 0;
  for (let remaining = mask; remaining !== 0; remaining &= remaining - 1) bits++;
  if (bits !== 4) continue;
  SLICE_MASKS[sliceRank] = mask;
  SLICE_RANKS[mask] = sliceRank++;
}

export function encodeSlice(ep: Uint8Array) {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) mask |= 1 << i;
  return SLICE_RANKS[mask];
}

export function encodePhase1(cube: Cube) {
  return [encodeOrientation(cube.co, 3), encodeOrientation(cube.eo, 2), encodeSlice(cube.ep)] as const;
}

function orientationTable(size: number, radix: number, corner: boolean) {
  const length = corner ? 8 : 12;
  const state = new Uint8Array(length);
  const next = new Uint8Array(length);
  const table = new Uint16Array(size * ALL_MOVES.length);
  for (let rank = 0; rank < size; rank++) {
    decodeOrientation(rank, radix, state);
    for (const move of ALL_MOVES) {
      const action = MOVES[move];
      const permutation = corner ? action.cp : action.ep;
      const orientation = corner ? action.co : action.eo;
      for (let i = 0; i < length - 1; i++) next[i] = (state[permutation[i]] + orientation[i]) % radix;
      table[rank * ALL_MOVES.length + move] = encodeOrientation(next, radix);
    }
  }
  return table;
}

function slicePositionTable() {
  const table = new Uint16Array(SLICE_POSITIONS * ALL_MOVES.length);
  for (let rank = 0; rank < SLICE_POSITIONS; rank++) {
    for (const move of ALL_MOVES) {
      const source = MOVES[move].ep;
      let mask = 0;
      for (let i = 0; i < 12; i++) mask |= ((SLICE_MASKS[rank] >> source[i]) & 1) << i;
      table[rank * ALL_MOVES.length + move] = SLICE_RANKS[mask];
    }
  }
  return table;
}

function permutationTable(size: number, offset: number, corner: boolean, table: Uint16Array | Uint8Array) {
  const state = new Uint8Array(size);
  const next = new Uint8Array(size);
  const width = PHASE2_MOVES.length;
  for (let rank = 0; rank < table.length / width; rank++) {
    unrankPermutation(rank, size, state);
    for (let col = 0; col < width; col++) {
      const move = MOVES[PHASE2_MOVES[col]];
      const source = corner ? move.cp : move.ep;
      for (let i = 0; i < size; i++) next[i] = state[source[i + offset] - offset];
      table[rank * width + col] = rankPermutation(next);
    }
  }
  return table;
}

export function buildMoveTables() {
  const width = PHASE2_MOVES.length;
  return {
    twist: orientationTable(TWISTS, 3, true),
    flip: orientationTable(FLIPS, 2, false),
    slice: slicePositionTable(),
    cp: permutationTable(8, 0, true, new Uint16Array(PERMUTATIONS * width)),
    ep: permutationTable(8, 0, false, new Uint16Array(PERMUTATIONS * width)),
    sp: permutationTable(4, 8, false, new Uint8Array(SLICE_PERMUTATIONS * width)),
  };
}

function distances(first: Uint16Array | Uint8Array, second: Uint16Array | Uint8Array, width: number, queue: Uint32Array) {
  const stride = second.length / width;
  const distance = new Uint8Array(first.length / width * stride);
  distance.fill(255);
  distance[0] = 0;
  queue[0] = 0;
  let tail = 1;
  for (let head = 0; head < tail; head++) {
    const index = queue[head];
    const a = Math.floor(index / stride) * width;
    const b = (index % stride) * width;
    const nextDistance = distance[index] + 1;
    for (let col = 0; col < width; col++) {
      const next = first[a + col] * stride + second[b + col];
      if (distance[next] !== 255) continue;
      distance[next] = nextDistance;
      queue[tail++] = next;
    }
  }
  if (tail !== distance.length) throw new Error(`Disconnected distance table: ${tail}/${distance.length}`);
  return distance;
}

export type MoveTables = ReturnType<typeof buildMoveTables>;

export const PHASE1_FRONTIER_DEPTH = 7;
const PHASE1_HASH_SHIFT = 6;

function phase1Key(twist: number, flip: number, slice: number) {
  return (twist * FLIPS + flip) * SLICE_POSITIONS + slice;
}

function phase1Bucket(key: number) {
  return Math.imul(key ^ (key >>> 16), 0x9e3779b1) >>> PHASE1_HASH_SHIFT;
}

export function phase1FrontierBound(frontier: Uint8Array, twist: number, flip: number, slice: number) {
  const bucket = phase1Bucket(phase1Key(twist, flip, slice));
  return (frontier[bucket >>> 1] >>> ((bucket & 1) * 4)) & 15;
}

function buildPhase1Frontier({ twist, flip, slice }: MoveTables) {
  const width = ALL_MOVES.length;
  const unseen = PHASE1_FRONTIER_DEPTH + 1;
  const frontier = new Uint8Array(2 ** (31 - PHASE1_HASH_SHIFT)).fill(unseen * 0x11);
  frontier[0] &= 0xf0;

  // Keep exact keys for layers that will be expanded. The final layer
  // only writes lower bounds, so it needs neither a queue nor deduplication.
  const seen = new Uint32Array(1 << 22);
  seen[0] = 1;
  const queue = new Uint32Array(1 << 21);
  let head = 0;
  let tail = 1;
  for (let depth = 1; depth <= PHASE1_FRONTIER_DEPTH; depth++) {
    const layerEnd = tail;
    while (head < layerEnd) {
      const key = queue[head++];
      const orientations = Math.floor(key / SLICE_POSITIONS);
      const t = Math.floor(orientations / FLIPS) * width;
      const f = (orientations % FLIPS) * width;
      const s = (key % SLICE_POSITIONS) * width;
      for (let col = 0; col < width; col++) {
        const next = phase1Key(twist[t + col], flip[f + col], slice[s + col]);
        const bucket = phase1Bucket(next);
        // BFS visits depths in ascending order. A hash collision can only
        // lower the recorded distance and therefore cannot prune a solution.
        const index = bucket >>> 1;
        const shift = (bucket & 1) * 4;
        const previous = frontier[index];
        if (((previous >>> shift) & 15) === unseen) {
          frontier[index] = (previous & ~(15 << shift)) | (depth << shift);
        }
        if (depth === PHASE1_FRONTIER_DEPTH) continue;
        let slot = bucket >>> 4;
        while (seen[slot] !== 0 && seen[slot] !== next + 1) slot = (slot + 1) & (seen.length - 1);
        if (seen[slot] !== 0) continue;
        if (tail === queue.length) throw new Error('Phase 1 frontier exceeds queue capacity');
        seen[slot] = next + 1;
        queue[tail++] = next;
      }
    }
  }
  return frontier;
}

export function buildDistanceTables(moves: MoveTables) {
  const queue = new Uint32Array(TWISTS * FLIPS);
  return {
    twistSlice: distances(moves.twist, moves.slice, ALL_MOVES.length, queue),
    flipSlice: distances(moves.flip, moves.slice, ALL_MOVES.length, queue),
    twistFlip: distances(moves.twist, moves.flip, ALL_MOVES.length, queue),
    phase1Frontier: buildPhase1Frontier(moves),
    cpSp: distances(moves.cp, moves.sp, PHASE2_MOVES.length, queue),
    epSp: distances(moves.ep, moves.sp, PHASE2_MOVES.length, queue),
  };
}

export type DistanceTables = ReturnType<typeof buildDistanceTables>;
export type Tables = MoveTables & DistanceTables;

export function buildTables(): Tables {
  const moves = buildMoveTables();
  return { ...moves, ...buildDistanceTables(moves) };
}
