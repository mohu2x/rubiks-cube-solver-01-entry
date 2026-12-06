import { applyMove, cubeBuffer } from './cube.ts';
import type { Cube } from './cube.ts';
import { ALL_MOVES, FLIPS, PHASE1_FRONTIER_DEPTH, PHASE2_MOVES, SLICE_PERMUTATIONS, SLICE_POSITIONS,
  encodePhase1, phase1FrontierBound, rankPermutation } from './tables.ts';
import type { Tables } from './tables.ts';

export const FIRST_CAP = 22;
export const RESCUE_CAP = 30;
export const FIRST_MAX_D1 = 12;
export const IMPROVE_MAX_D1 = 14;
export const MAX_D2 = 18;

const NO_FACE = 6;
const faceOf = ALL_MOVES.map(move => Math.floor(move / 3));
const inPhase2 = ALL_MOVES.map(move => PHASE2_MOVES.includes(move));

function allowed(last: number, face: number) {
  return last === NO_FACE || (face !== last && face !== last - 3);
}

const phase1Choices = Array.from({ length: 7 }, (_, last) => ALL_MOVES.filter(move => allowed(last, faceOf[move])));
const phase2Choices = Array.from({ length: 7 }, (_, last) => PHASE2_MOVES.flatMap((move, col) => allowed(last, faceOf[move]) ? [col] : []));
const phase2Column = ALL_MOVES.map(move => PHASE2_MOVES.indexOf(move));

export function phase1Bound(cube: Cube, tables: Tables) {
  const [twist, flip, slice] = encodePhase1(cube);
  return Math.max(tables.twistSlice[twist * SLICE_POSITIONS + slice], tables.flipSlice[flip * SLICE_POSITIONS + slice],
    tables.twistFlip[twist * FLIPS + flip], phase1FrontierBound(tables.phase1Frontier, twist, flip, slice));
}

type Phase2Position = { length: number; path: number[] };

export type SearchPosition = {
  depth: number;
  path: number[];
  phase2?: Phase2Position;
};

type SearchOptions = {
  cap: number;
  maxD1: number;
  quota: number;
  first?: boolean;
  rescue?: boolean;
  resume?: SearchPosition;
};

export function search(cube: Cube, tables: Tables, options: SearchOptions) {
  const { twist, flip, slice, cp, ep, sp, twistSlice, flipSlice, twistFlip, phase1Frontier, cpSp, epSp } = tables;
  const [rootTwist, rootFlip, rootSlice] = encodePhase1(cube);
  const path = new Int8Array(FIRST_MAX_D1 + MAX_D2 + 1);
  const boundaryStates = Array.from({ length: options.maxD1 }, cubeBuffer);
  const boundaryPath = new Int8Array(options.maxD1);
  let cachedDepth = 0;
  let cap = options.cap;
  let remaining = options.quota;
  let phase1Nodes = 0;
  let phase2Nodes = 0;
  let boundaryWork = 0;
  let moves: number[] | null = null;
  let checkpoint: SearchPosition | undefined;
  let phase1Replay = options.resume?.path;
  let phase2Replay = options.resume?.phase2;
  let d1 = options.resume?.depth ?? distance1(rootTwist, rootFlip, rootSlice);
  let d2 = 0;
  let stop = false;

  function distance1(t: number, f: number, s: number) {
    return Math.max(twistSlice[t * SLICE_POSITIONS + s], flipSlice[f * SLICE_POSITIONS + s],
      twistFlip[t * FLIPS + f], phase1FrontierBound(phase1Frontier, t, f, s));
  }

  function distance2(c: number, e: number, s: number) {
    return Math.max(cpSp[c * SLICE_PERMUTATIONS + s], epSp[e * SLICE_PERMUTATIONS + s]);
  }

  function pause(depth: number, phase2?: Phase2Position) {
    checkpoint = { depth: d1, path: Array.from(path.subarray(0, depth)), phase2 };
    stop = true;
  }

  function phase2(depth: number, left: number, c: number, e: number, s: number, last: number): boolean {
    if (remaining === 0) {
      pause(d1, phase2Replay ?? { length: d2, path: Array.from(path.subarray(d1, depth)) });
      return false;
    }
    remaining--;
    phase2Nodes++;
    if (phase2Replay?.path.length === depth - d1) phase2Replay = undefined;
    if (left === 0) return (c | e | s) === 0;
    if (distance2(c, e, s) > left) return false;
    const choices = phase2Choices[last];
    const start = phase2Replay ? choices.indexOf(phase2Column[phase2Replay.path[depth - d1]]) : 0;
    const cRow = c * 10;
    const eRow = e * 10;
    const sRow = s * 10;
    for (let i = start; i < choices.length; i++) {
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
      pause(depth, phase2Replay);
      return;
    }
    remaining -= charge;
    boundaryWork += charge;
    // Adjacent boundaries tend to share most of their prefix.
    let shared = 0;
    while (shared < cachedDepth && shared < depth && path[shared] === boundaryPath[shared]) shared++;
    let state = shared === 0 ? cube : boundaryStates[shared - 1];
    for (let i = shared; i < depth; i++) {
      boundaryPath[i] = path[i];
      state = applyMove(state, path[i], boundaryStates[i]);
    }
    cachedDepth = depth;
    const limit = Math.min(MAX_D2, cap - depth);
    const c = rankPermutation(state.cp);
    const s = rankPermutation(state.ep, 8);
    if (cpSp[c * SLICE_PERMUTATIONS + s] <= limit) {
      const e = rankPermutation(state.ep, 0, 8);
      for (d2 = phase2Replay?.length ?? distance2(c, e, s); d2 <= limit && !stop; d2++) {
        if (!phase2(depth, d2, c, e, s, options.rescue ? NO_FACE : last)) continue;
        moves = Array.from(path.subarray(0, depth + d2));
        cap = moves.length - 1;
        stop = options.first === true || cap < 0;
        break;
      }
    }
    phase2Replay = undefined;
    if (options.rescue) stop = true;
  }

  function phase1(depth: number, left: number, t: number, f: number, s: number, last: number) {
    if (remaining === 0) {
      if (phase1Replay) {
        checkpoint = options.resume;
        stop = true;
      } else {
        pause(depth);
      }
      return;
    }
    remaining--;
    phase1Nodes++;
    if (phase1Replay?.length === depth) phase1Replay = undefined;
    if (left === 0) {
      if ((t | f | s) === 0 && (depth === 0 || !inPhase2[path[depth - 1]])) tryBoundary(depth, last);
      return;
    }
    if (depth + left > cap
        || twistSlice[t * SLICE_POSITIONS + s] > left
        || flipSlice[f * SLICE_POSITIONS + s] > left
        || twistFlip[t * FLIPS + f] > left
        || (left <= PHASE1_FRONTIER_DEPTH && phase1FrontierBound(phase1Frontier, t, f, s) > left)) return;
    const choices = phase1Choices[last];
    const start = phase1Replay ? choices.indexOf(phase1Replay[depth]) : 0;
    const tRow = t * 18;
    const fRow = f * 18;
    const sRow = s * 18;
    for (let i = start; i < choices.length; i++) {
      const move = choices[i];
      path[depth] = move;
      phase1(depth + 1, left - 1, twist[tRow + move], flip[fRow + move], slice[sRow + move], faceOf[move]);
      if (stop) return;
    }
  }

  for (; d1 <= options.maxD1 && d1 <= cap && !stop; d1++) {
    phase1(0, d1, rootTwist, rootFlip, rootSlice, NO_FACE);
  }
  return { moves, checkpoint, complete: !stop, work: options.quota - remaining, phase1Nodes, phase2Nodes, boundaryWork };
}
