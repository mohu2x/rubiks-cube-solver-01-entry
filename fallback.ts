import { applyMove, inverseMove, MOVES, MOVE_NAMES, parseFacelets } from './cube.ts';
import type { Cube } from './cube.ts';
import { ALL_MOVES, encodeOrientation, encodePhase1, PHASE2_MOVES, rankPermutation, SLICE_PERMUTATIONS, SLICE_POSITIONS } from './tables.ts';
import type { Tables } from './tables.ts';

const twistMacro = "R U L2 U' R".split(' ').map(move => MOVE_NAMES.indexOf(move));
const twistWords = [...PHASE2_MOVES.map(move => [move]), twistMacro, twistMacro.toReversed().map(inverseMove)];
const edgeCycle = "R U' R U R U R U' R' U' R2".split(' ').map(move => MOVE_NAMES.indexOf(move));

function twistRoute(tables: Tables) {
  // The weighted moves preserve edge orientation and slice membership.
  const size = tables.twist.length / ALL_MOVES.length;
  const distance = new Uint8Array(size).fill(255);
  const towardGoal: number[][] = Array(size);
  const layers: number[][] = [[0]];
  distance[0] = 0;
  for (let depth = 0; depth < layers.length; depth++) {
    for (const start of layers[depth] ?? []) {
      if (distance[start] !== depth) continue;
      for (const word of twistWords) {
        let end = start;
        for (const move of word) end = tables.twist[end * ALL_MOVES.length + move];
        const nextDepth = depth + word.length;
        if (distance[end] <= nextDepth) continue;
        distance[end] = nextDepth;
        towardGoal[end] = word.toReversed().map(inverseMove);
        (layers[nextDepth] ??= []).push(end);
      }
    }
  }
  return towardGoal;
}

function cycleKey(a: number, b: number, c: number) {
  return (a * 8 + b) * 8 + c;
}

function edgeCycles() {
  const solved = parseFacelets(Array.from('URFDLB', face => face.repeat(9)).join(''))!;
  const permutation = edgeCycle.reduce((cube, move) => applyMove(cube, move), solved).ep;
  const a = permutation.findIndex((piece, position) => piece !== position);
  const b = permutation.indexOf(a);
  const c = permutation.indexOf(b);
  const queue = [{ a, b, c, path: [] as number[] }];
  const paths: number[][] = Array(8 ** 3);
  paths[cycleKey(a, b, c)] = edgeCycle;
  for (const node of queue) {
    for (const move of PHASE2_MOVES) {
      const action = MOVES[move].ep;
      const a = action.indexOf(node.a), b = action.indexOf(node.b), c = action.indexOf(node.c);
      const key = cycleKey(a, b, c);
      if (paths[key] !== undefined) continue;
      const path = [...node.path, move];
      paths[key] = [...path.toReversed().map(inverseMove), ...edgeCycle, ...path];
      queue.push({ a, b, c, path });
    }
  }
  return paths;
}

export function constructSolution(cube: Cube, tables: Tables) {
  const solution: number[] = [];
  let state = cube;
  function turn(move: number) {
    solution.push(move);
    state = applyMove(state, move);
  }

  let [, flip, slice] = encodePhase1(state);
  while ((flip | slice) !== 0) {
    const height = tables.flipSlice[flip * SLICE_POSITIONS + slice];
    const move = ALL_MOVES.find(move => tables.flipSlice[
      tables.flip[flip * ALL_MOVES.length + move] * SLICE_POSITIONS + tables.slice[slice * ALL_MOVES.length + move]
    ] === height - 1)!;
    turn(move);
    flip = tables.flip[flip * ALL_MOVES.length + move];
    slice = tables.slice[slice * ALL_MOVES.length + move];
  }

  const towardTwist = twistRoute(tables);
  for (let twist = encodeOrientation(state.co, 3); twist !== 0; twist = encodeOrientation(state.co, 3)) {
    for (const move of towardTwist[twist]) turn(move);
  }

  const width = PHASE2_MOVES.length;
  let cp = rankPermutation(state.cp), sp = rankPermutation(state.ep, 8);
  while ((cp | sp) !== 0) {
    const height = tables.cpSp[cp * SLICE_PERMUTATIONS + sp];
    const col = PHASE2_MOVES.findIndex((_, col) => tables.cpSp[
      tables.cp[cp * width + col] * SLICE_PERMUTATIONS + tables.sp[sp * width + col]
    ] === height - 1);
    turn(PHASE2_MOVES[col]);
    cp = tables.cp[cp * width + col];
    sp = tables.sp[sp * width + col];
  }

  // The remaining edge permutation is even. Every cycle fixes i and
  // uses only currently misplaced edges, so it keeps all earlier fixes.
  const cycles = edgeCycles();
  for (let i = 0; i < 8; i++) {
    if (state.ep[i] === i) continue;
    const from = state.ep.indexOf(i);
    const other = state.ep.findIndex((piece, pos) => pos !== i && pos !== from && piece !== pos);
    for (const move of cycles[cycleKey(from, i, other)]) turn(move);
  }
  return solution;
}
