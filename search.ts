import { applyMove, cubeBuffer } from './cube.ts';
import type { Cube } from './cube.ts';
import { ALL_MOVES, FLIPS, PHASE2_MOVES, SLICE_PERMUTATIONS, SLICE_POSITIONS, encodePhase1, rankPermutation } from './tables.ts';
import type { Tables } from './tables.ts';

export const FIRST_CAP = 22;
export const RESCUE_CAP = 30;
export const FIRST_MAX_D1 = 12;
export const IMPROVE_MAX_D1 = 13;
export const MAX_D2 = 18;

const NO_FACE = 6;
const faceOf = ALL_MOVES.map(move => Math.floor(move / 3));
const inPhase2 = ALL_MOVES.map(move => PHASE2_MOVES.includes(move));

function allowed(last: number, face: number) {
  return last === NO_FACE || (face !== last && face !== last - 3);
}

const phase1Choices = Array.from({ length: 7 }, (_, last) => ALL_MOVES.filter(move => allowed(last, faceOf[move])));
const phase2Choices = Array.from({ length: 7 }, (_, last) => PHASE2_MOVES.flatMap((move, col) => allowed(last, faceOf[move]) ? [col] : []));

export function phase1Bound(cube: Cube, tables: Tables) {
  const [twist, flip, slice] = encodePhase1(cube);
  return Math.max(tables.twistSlice[twist * SLICE_POSITIONS + slice], tables.flipSlice[flip * SLICE_POSITIONS + slice],
    tables.twistFlip[twist * FLIPS + flip]);
}

type SearchOptions = {
  cap: number;
  maxD1: number;
  quota: number;
  first?: boolean;
  rescue?: boolean;
  minD1?: number;
  rootShift?: number;
};

export function search(cube: Cube, tables: Tables, options: SearchOptions) {
  const { twist, flip, slice, cp, ep, sp, twistSlice, flipSlice, twistFlip, cpSp, epSp } = tables;
  const [rootTwist, rootFlip, rootSlice] = encodePhase1(cube);
  const path = new Int8Array(FIRST_MAX_D1 + MAX_D2 + 1);
  const buffers = [cubeBuffer(), cubeBuffer()];
  const shift = options.rootShift ?? 0;
  const rootChoices = ALL_MOVES.slice(shift).concat(ALL_MOVES.slice(0, shift));
  let cap = options.cap;
  let remaining = options.quota;
  let phase1Nodes = 0;
  let phase2Nodes = 0;
  let boundaryWork = 0;
  let moves: number[] | null = null;
  let exhausted = false;
  let stop = false;

  function distance1(t: number, f: number, s: number) {
    return Math.max(twistSlice[t * SLICE_POSITIONS + s], flipSlice[f * SLICE_POSITIONS + s], twistFlip[t * FLIPS + f]);
  }

  function distance2(c: number, e: number, s: number) {
    return Math.max(cpSp[c * SLICE_PERMUTATIONS + s], epSp[e * SLICE_PERMUTATIONS + s]);
  }

  function phase2(depth: number, left: number, c: number, e: number, s: number, last: number): boolean {
    if (remaining === 0) {
      exhausted = stop = true;
      return false;
    }
    remaining--;
    phase2Nodes++;
    if (left === 0) return (c | e | s) === 0;
    if (distance2(c, e, s) > left) return false;
    const choices = phase2Choices[last];
    const cRow = c * 10;
    const eRow = e * 10;
    const sRow = s * 10;
    for (let i = 0; i < choices.length; i++) {
      const col = choices[i];
      const move = PHASE2_MOVES[col];
      path[depth] = move;
      if (phase2(depth + 1, left - 1, cp[cRow + col], ep[eRow + col], sp[sRow + col], faceOf[move])) return true;
      if (stop) return false;
    }
    return false;
  }

  function tryBoundary(depth: number, last: number) {
    const charge = 8 + 2 * depth;
    if (remaining < charge) {
      exhausted = stop = true;
      return;
    }
    remaining -= charge;
    boundaryWork += charge;
    let state = cube;
    for (let i = 0; i < depth; i++) state = applyMove(state, path[i], buffers[i & 1]);
    const limit = Math.min(MAX_D2, cap - depth);
    const c = rankPermutation(state.cp);
    const s = rankPermutation(state.ep, 8);
    if (cpSp[c * SLICE_PERMUTATIONS + s] <= limit) {
      const e = rankPermutation(state.ep, 0, 8);
      for (let length = distance2(c, e, s); length <= limit && !stop; length++) {
        if (!phase2(depth, length, c, e, s, options.rescue ? NO_FACE : last)) continue;
        moves = Array.from(path.subarray(0, depth + length));
        cap = moves.length - 1;
        stop = options.first === true || cap < 0;
        break;
      }
    }
    if (options.rescue) stop = true;
  }

  function phase1(depth: number, left: number, t: number, f: number, s: number, last: number) {
    if (remaining === 0) {
      exhausted = stop = true;
      return;
    }
    remaining--;
    phase1Nodes++;
    if (left === 0) {
      if ((t | f | s) === 0 && (depth === 0 || !inPhase2[path[depth - 1]])) tryBoundary(depth, last);
      return;
    }
    if (depth + left > cap
        || twistSlice[t * SLICE_POSITIONS + s] > left
        || flipSlice[f * SLICE_POSITIONS + s] > left
        || twistFlip[t * FLIPS + f] > left) return;
    const choices = last === NO_FACE ? rootChoices : phase1Choices[last];
    const tRow = t * 18;
    const fRow = f * 18;
    const sRow = s * 18;
    for (let i = 0; i < choices.length; i++) {
      const move = choices[i];
      path[depth] = move;
      phase1(depth + 1, left - 1, twist[tRow + move], flip[fRow + move], slice[sRow + move], faceOf[move]);
      if (stop) return;
    }
  }

  const firstDepth = Math.max(distance1(rootTwist, rootFlip, rootSlice), options.minD1 ?? 0);
  for (let d1 = firstDepth; d1 <= options.maxD1 && d1 <= cap && !stop; d1++) {
    phase1(0, d1, rootTwist, rootFlip, rootSlice, NO_FACE);
  }
  return { moves, exhausted, complete: !exhausted && !stop, work: options.quota - remaining, phase1Nodes, phase2Nodes, boundaryWork };
}
