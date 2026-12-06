import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyMove, isSolved, makeViews, MOVE_NAMES, normalizeMoves, parseFacelets, unmapMoves } from './cube.ts';
import type { Cube, View } from './cube.ts';
import { FIRST_CAP, FIRST_MAX_D1, IMPROVE_MAX_D1, phase1Bound, RESCUE_CAP, search } from './search.ts';
import { buildTables } from './tables.ts';
import type { Tables } from './tables.ts';

const FIRST_WORK_PER_CASE = 3_000_000;
const RESCUE_WORK_PER_CASE = 2_000_000;
const RESCUE_VIEW_WORK = 300_000;
const TOTAL_WORK = 150_000_000;
const SLICE_WORK = 250_000;
const TARGET_LENGTH = 14;
const IMPROVEMENT_DEPTHS = [10, 11, 9];
const INPUT = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const diagnostics = process.env.MAKEFUN_DIAGNOSTICS === '1';

type Case = {
  id: string;
  file: string;
  cube: Cube;
  views: View[];
  best: number[] | null;
  bound: number;
  nextView: number;
  complete: boolean[];
  visits: number[];
  extra: number;
};

function report(event: object) {
  if (diagnostics) process.stderr.write(`${JSON.stringify(event)}\n`);
}

function readCases(): Case[] {
  const cases: Case[] = [];
  for (let i = 1; i <= 10; i++) {
    const id = `i${String(i).padStart(3, '0')}`;
    const destination = join(OUTPUT, id);
    const file = join(destination, 'solution.txt');
    mkdirSync(destination, { recursive: true });
    writeFileSync(file, '\n');
    let input: string;
    try {
      input = readFileSync(join(INPUT, id, 'cube.txt'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      report({ event: 'invalid', id });
      continue;
    }
    const cube = parseFacelets(input);
    if (cube === null) {
      report({ event: 'invalid', id });
      continue;
    }
    const views = makeViews(cube);
    cases.push({ id, file, cube, views, best: null, bound: 0, nextView: 0,
      complete: views.map(() => false), visits: views.map(() => 0), extra: 0 });
  }
  return cases;
}

function saveIfShorter(entry: Case, view: View, moves: number[]) {
  const candidate = normalizeMoves(unmapMoves(view, moves));
  if (entry.best !== null && candidate.length >= entry.best.length) return;
  let replay = entry.cube;
  for (const move of candidate) replay = applyMove(replay, move);
  if (!isSolved(replay)) {
    report({ event: 'invalidSolution', id: entry.id });
    return;
  }
  writeFileSync(entry.file, `${candidate.map(move => MOVE_NAMES[move]).join(' ')}\n`);
  entry.best = candidate;
}

function runSchedule(cases: Case[], tables: Tables) {
  let remaining = TOTAL_WORK;

  function attempt(entry: Case, viewIndex: number, stage: string, options: Parameters<typeof search>[2]) {
    if (options.quota > remaining) throw new Error('Schedule exceeds total work budget');
    const view = entry.views[viewIndex];
    report({ event: 'begin', id: entry.id, stage });
    const result = search(view.cube, tables, options);
    remaining -= result.work;
    if (result.moves !== null) saveIfShorter(entry, view, result.moves);
    report({ event: 'end', id: entry.id, stage, view: viewIndex, moves: entry.best?.length ?? null,
      work: result.work, p1: result.phase1Nodes, p2: result.phase2Nodes, boundary: result.boundaryWork });
    return result;
  }

  for (const entry of cases) {
    entry.bound = Math.max(...entry.views.map(view => phase1Bound(view.cube, tables)));
    attempt(entry, 0, 'first', { cap: FIRST_CAP, maxD1: FIRST_MAX_D1, quota: FIRST_WORK_PER_CASE, first: true });
  }

  for (const entry of cases) {
    if (entry.best !== null) continue;
    for (let view = 1; view < entry.views.length && entry.best === null; view++) {
      attempt(entry, view, 'rescue', { cap: FIRST_CAP, maxD1: FIRST_MAX_D1, quota: RESCUE_VIEW_WORK, first: true });
    }
    if (entry.best === null) {
      const quota = RESCUE_WORK_PER_CASE - (entry.views.length - 1) * RESCUE_VIEW_WORK;
      attempt(entry, 0, 'rescue', { cap: RESCUE_CAP, maxD1: FIRST_MAX_D1, quota, first: true, rescue: true });
    }
  }

  const improvementWork = remaining;
  const eligible = (entry: Case) => (entry.best === null || entry.best.length > Math.max(TARGET_LENGTH, entry.bound))
    && entry.complete.some(done => !done);

  function improve(entry: Case, quota: number) {
    while (entry.complete[entry.nextView]) entry.nextView = (entry.nextView + 1) % entry.views.length;
    const view = entry.nextView;
    entry.nextView = (view + 1) % entry.views.length;
    const cap = Math.min(FIRST_CAP, (entry.best?.length ?? FIRST_CAP + 1) - 1);
    // Each visit starts a new search. Vary the root order and dedicate some
    // visits to deeper boundaries so a small quota can reach them directly.
    const visit = entry.visits[view]++;
    const minD1 = visit === 0 ? 0 : IMPROVEMENT_DEPTHS[(visit - 1) % IMPROVEMENT_DEPTHS.length];
    const rootShift = (7 * visit) % 18;
    const result = attempt(entry, view, 'improve', { cap, maxD1: IMPROVE_MAX_D1, quota, minD1, rootShift });
    entry.complete[view] = minD1 === 0 && result.complete;
    return result.work;
  }

  if (cases.length === 0) return;
  const perCase = Math.floor(4 * improvementWork / (5 * cases.length));
  for (const entry of cases) {
    let allowance = perCase;
    while (allowance > 0 && eligible(entry)) allowance -= improve(entry, Math.min(allowance, SLICE_WORK));
  }

  const extraLimit = Math.floor(improvementWork / 5);
  while (remaining > 0) {
    const candidates = cases.filter(entry => eligible(entry) && entry.extra < extraLimit);
    if (candidates.length === 0) break;
    candidates.sort((a, b) => (b.best?.length ?? Infinity) - (a.best?.length ?? Infinity) || a.id.localeCompare(b.id));
    let progress = 0;
    for (const entry of candidates) {
      if (remaining === 0) break;
      const quota = Math.min(SLICE_WORK, remaining, extraLimit - entry.extra);
      const used = improve(entry, quota);
      entry.extra += used;
      progress += used;
    }
    if (progress === 0) break;
  }
  report({ event: 'total', work: TOTAL_WORK - remaining, memory: process.memoryUsage() });
}

const cases = readCases();
report({ event: 'tablesBegin', memory: diagnostics ? process.memoryUsage() : undefined });
const tables = buildTables();
report({ event: 'tablesEnd', memory: diagnostics ? process.memoryUsage() : undefined });
runSchedule(cases, tables);
