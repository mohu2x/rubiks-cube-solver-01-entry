export const FACES = 'URFDLB';
export const MOVE_NAMES = Array.from(FACES).flatMap(face => [face, `${face}2`, `${face}'`]);

type Vector = readonly [number, number, number];
type Sticker = { position: Vector; normal: Vector; face: number };

const NORMALS: Vector[] = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const RIGHT: Vector[] = [[1, 0, 0], [0, 0, -1], [1, 0, 0], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];
const DOWN_U: Vector = [0, 0, 1];
const DOWN_D: Vector = [0, 0, -1];
const DOWN_SIDE: Vector = [0, -1, 0];

function dot(a: Vector, b: Vector) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function cross(a: Vector, b: Vector): Vector {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

function clockwise(v: Vector, normal: Vector): Vector {
  const axis = dot(v, normal);
  const tangent = cross(v, normal);
  return [axis * normal[0] + tangent[0], axis * normal[1] + tangent[1], axis * normal[2] + tangent[2]];
}

function axisCycle([x, y, z]: Vector): Vector {
  return [z, x, y];
}

const stickers: Sticker[] = NORMALS.flatMap((normal, face) => {
  const right = RIGHT[face];
  const down = face === 0 ? DOWN_U : face === 3 ? DOWN_D : DOWN_SIDE;
  return Array.from({ length: 9 }, (_, sticker) => {
    const row = Math.floor(sticker / 3) - 1;
    const col = sticker % 3 - 1;
    const position: Vector = [
      normal[0] + row * down[0] + col * right[0],
      normal[1] + row * down[1] + col * right[1],
      normal[2] + row * down[2] + col * right[2],
    ];
    return { position, normal, face };
  });
});

function stickerKey(position: Vector, normal: Vector) {
  return `${position}/${normal}`;
}

const stickerIndices = new Map(stickers.map(({ position, normal }, i) => [stickerKey(position, normal), i]));
const positions = new Map<string, number[]>();
for (const [i, sticker] of stickers.entries()) {
  const key = String(sticker.position);
  const group = positions.get(key) ?? [];
  group.push(i);
  positions.set(key, group);
}

function orientationPriority(index: number) {
  const [, y, z] = stickers[index].normal;
  return y !== 0 ? 0 : z !== 0 ? 1 : 2;
}

const corners: number[][] = [];
const edges: number[][] = [];
for (const group of positions.values()) {
  group.sort((a, b) => orientationPriority(a) - orientationPriority(b));
  if (group.length === 3) {
    const [a, b, c] = group.map(i => stickers[i].normal);
    if (dot(cross(a, b), c) > 0) [group[1], group[2]] = [group[2], group[1]];
    corners.push(group);
  } else if (group.length === 2) {
    edges.push(group);
  }
}
edges.sort((a, b) => orientationPriority(a[0]) - orientationPriority(b[0]));

const solvedFacelets = Array.from(FACES, face => face.repeat(9)).join('');

function pieceColors(slots: number[][]) {
  return slots.map(slot => slot.map(i => solvedFacelets[i]).join(''));
}

const cornerColors = pieceColors(corners);
const edgeColors = pieceColors(edges);

export type Cube = { cp: Uint8Array; co: Uint8Array; ep: Uint8Array; eo: Uint8Array };

export function cubeBuffer(): Cube {
  return { cp: new Uint8Array(8), co: new Uint8Array(8), ep: new Uint8Array(12), eo: new Uint8Array(12) };
}

function decodePieces(facelets: string, slots: number[][], colors: string[], permutation: Uint8Array, orientation: Uint8Array) {
  let seen = 0;
  let sum = 0;
  const size = slots[0].length;
  for (let pos = 0; pos < slots.length; pos++) {
    const observed = slots[pos].map(i => facelets[i]).join('');
    const doubled = observed + observed;
    let piece = -1;
    let turn = 0;
    for (let offset = 0; offset < size && piece < 0; offset++) {
      piece = colors.indexOf(doubled.slice(offset, offset + size));
      turn = offset;
    }
    if (piece < 0 || (seen & (1 << piece)) !== 0) return false;
    seen |= 1 << piece;
    sum += turn;
    permutation[pos] = piece;
    orientation[pos] = turn;
  }
  return sum % size === 0;
}

function parity(permutation: Uint8Array) {
  let parityBit = 0;
  for (let i = 0; i < permutation.length; i++) {
    for (let j = 0; j < i; j++) parityBit ^= Number(permutation[j] > permutation[i]);
  }
  return parityBit;
}

export function parseFacelets(input: string): Cube | null {
  const facelets = input.trim();
  if (!/^[URFDLB]{54}$/.test(facelets)) return null;
  for (let i = 0; i < 6; i++) if (facelets[9 * i + 4] !== FACES[i]) return null;
  const cube = cubeBuffer();
  if (!decodePieces(facelets, corners, cornerColors, cube.cp, cube.co)) return null;
  if (!decodePieces(facelets, edges, edgeColors, cube.ep, cube.eo)) return null;
  return parity(cube.cp) === parity(cube.ep) ? cube : null;
}

export function toFacelets(cube: Cube) {
  const facelets = Array.from(solvedFacelets);
  function paint(slots: number[][], colors: string[], perm: Uint8Array, ori: Uint8Array) {
    for (const [pos, slot] of slots.entries()) {
      const color = colors[perm[pos]];
      for (let i = 0; i < slot.length; i++) facelets[slot[(i + ori[pos]) % slot.length]] = color[i];
    }
  }
  paint(corners, cornerColors, cube.cp, cube.co);
  paint(edges, edgeColors, cube.ep, cube.eo);
  return facelets.join('');
}

function quarterTurn(normal: Vector) {
  const turned = Array.from(solvedFacelets);
  for (const [i, sticker] of stickers.entries()) {
    if (dot(sticker.position, normal) !== 1) continue;
    const position = clockwise(sticker.position, normal);
    const direction = clockwise(sticker.normal, normal);
    turned[stickerIndices.get(stickerKey(position, direction))!] = solvedFacelets[i];
  }
  const cube = parseFacelets(turned.join(''));
  if (cube === null) throw new Error('Invalid geometric turn');
  return cube;
}

// The destination buffer must be distinct from the source.
function compose(state: Cube, turn: Cube, out: Cube) {
  for (let i = 0; i < 8; i++) {
    const from = turn.cp[i];
    out.cp[i] = state.cp[from];
    out.co[i] = (state.co[from] + turn.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    const from = turn.ep[i];
    out.ep[i] = state.ep[from];
    out.eo[i] = state.eo[from] ^ turn.eo[i];
  }
  return out;
}

export const MOVES = NORMALS.flatMap(normal => {
  const once = quarterTurn(normal);
  const twice = compose(once, once, cubeBuffer());
  return [once, twice, compose(twice, once, cubeBuffer())];
});

export function applyMove(cube: Cube, move: number, out = cubeBuffer()) {
  return compose(cube, MOVES[move], out);
}

export function isSolved(cube: Cube) {
  return cube.cp.every((piece, i) => piece === i && cube.co[i] === 0)
    && cube.ep.every((piece, i) => piece === i && cube.eo[i] === 0);
}

export function inverseMove(move: number) {
  return move + 2 - 2 * (move % 3);
}

export function inverseCube(cube: Cube): Cube {
  const inverse = cubeBuffer();
  for (let i = 0; i < 8; i++) {
    inverse.cp[cube.cp[i]] = i;
    inverse.co[cube.cp[i]] = (3 - cube.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inverse.ep[cube.ep[i]] = i;
    inverse.eo[cube.ep[i]] = cube.eo[i];
  }
  return inverse;
}

const rotatedFace = NORMALS.map(normal => NORMALS.findIndex(other => dot(axisCycle(normal), other) === 1));
const rotatedSticker = stickers.map(({ position, normal }) => stickerIndices.get(stickerKey(axisCycle(position), axisCycle(normal)))!);

export type View = { cube: Cube; inverse: boolean; originalFace: number[] };

export function makeViews(cube: Cube): View[] {
  const views: View[] = [];
  let current = cube;
  let originalFace = Array.from({ length: 6 }, (_, i) => i);
  for (let axis = 0; axis < 3; axis++) {
    views.push({ cube: current, inverse: false, originalFace }, { cube: inverseCube(current), inverse: true, originalFace });
    if (axis === 2) break;
    const before = toFacelets(current);
    const after = new Array<string>(54);
    const nextOriginalFace = new Array<number>(6);
    for (let i = 0; i < 54; i++) after[rotatedSticker[i]] = FACES[rotatedFace[FACES.indexOf(before[i])]];
    for (let face = 0; face < 6; face++) nextOriginalFace[rotatedFace[face]] = originalFace[face];
    const rotated = parseFacelets(after.join(''));
    if (rotated === null) throw new Error('Invalid rotated cube');
    current = rotated;
    originalFace = nextOriginalFace;
  }
  return views;
}

export function unmapMoves(view: View, moves: readonly number[]) {
  const mapped = moves.map(move => 3 * view.originalFace[Math.floor(move / 3)] + move % 3);
  return view.inverse ? mapped.reverse().map(inverseMove) : mapped;
}

export function normalizeMoves(moves: readonly number[]) {
  const blocks: { axis: number; turns: number[] }[] = [];
  for (const move of moves) {
    const face = Math.floor(move / 3);
    const axis = face % 3;
    let block = blocks.at(-1);
    if (block?.axis !== axis) {
      block = { axis, turns: [0, 0] };
      blocks.push(block);
    }
    const side = Math.floor(face / 3);
    block.turns[side] = (block.turns[side] + move % 3 + 1) % 4;
    if (block.turns[0] === 0 && block.turns[1] === 0) blocks.pop();
  }
  const normalized: number[] = [];
  for (const { axis, turns } of blocks) {
    for (let side = 0; side < 2; side++) {
      if (turns[side] !== 0) normalized.push(3 * (axis + 3 * side) + turns[side] - 1);
    }
  }
  return normalized;
}
