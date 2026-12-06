import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyMove, inverseCube, inverseMove, isSolved, makeViews, MOVE_NAMES, normalizeMoves, parseFacelets, unmapMoves } from './cube.ts';
import type { Cube, View } from './cube.ts';
import { constructSolution } from './fallback.ts';
import { FIRST_CAP, FIRST_MAX_D1, IMPROVE_MAX_D1, phase1Bound, RESCUE_CAP, search } from './search.ts';
import type { SearchPosition } from './search.ts';
import { ALL_MOVES, buildTables, PHASE2_MOVES } from './tables.ts';
import type { Tables } from './tables.ts';

const FIRST_WORK_PER_CASE = 3_000_000;
const RESCUE_WORK_PER_CASE = 2_000_000;
const RESCUE_VIEW_WORK = 300_000;
const TOTAL_WORK = 300_000_000;
const MAX_WORK_PER_CASE = 40_000_000;
const SLICE_WORK = 500_000;
const SUFFIX_WORK = 250_000;
const SUFFIX_MOVES = ALL_MOVES.filter(move => !PHASE2_MOVES.includes(move));
const TARGET_LENGTH = 14;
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
  checkpoints: (SearchPosition | undefined)[];
  suffixes: Suffix[];
  nextSuffix: number;
  work: number;
};

type Suffix = { cube: Cube; move: number; view: number; bound: number; complete: boolean; checkpoint?: SearchPosition };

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
      complete: views.map(() => false), checkpoints: views.map(() => undefined), suffixes: [], nextSuffix: 0, work: 0 });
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

  function attempt(entry: Case, viewIndex: number, stage: string, options: Parameters<typeof search>[2], suffix?: Suffix) {
    if (options.quota > remaining || entry.work + options.quota > MAX_WORK_PER_CASE) {
      throw new Error('Schedule exceeds search work budget');
    }
    const view = entry.views[viewIndex];
    report({ event: 'begin', id: entry.id, stage });
    const result = search(suffix?.cube ?? view.cube, tables, options);
    remaining -= result.work;
    entry.work += result.work;
    if (result.moves !== null) saveIfShorter(entry, view, suffix ? [...result.moves, suffix.move] : result.moves);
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
    if (entry.best === null) saveIfShorter(entry, entry.views[0], constructSolution(entry.cube, tables));
  }

  const improvementWork = remaining;
  const mayImprove = (entry: Case) => (entry.best === null || entry.best.length > Math.max(TARGET_LENGTH, entry.bound))
    && entry.work < MAX_WORK_PER_CASE;
  const hasOrdinarySearch = (entry: Case) => entry.complete.some(done => !done);
  const hasSuffixSearch = (entry: Case) => entry.suffixes.some(suffix => !suffix.complete);

  function improve(entry: Case, quota: number) {
    while (entry.complete[entry.nextView]) entry.nextView = (entry.nextView + 1) % entry.views.length;
    const view = entry.nextView;
    entry.nextView = (view + 1) % entry.views.length;
    const cap = Math.min(FIRST_CAP, (entry.best?.length ?? FIRST_CAP + 1) - 1);
    const result = attempt(entry, view, 'improve', { cap, maxD1: IMPROVE_MAX_D1, quota, resume: entry.checkpoints[view] });
    entry.checkpoints[view] = result.checkpoint;
    entry.complete[view] = result.complete;
    return result.work;
  }

  function prepareSuffixes(entry: Case) {
    entry.suffixes = entry.views.flatMap((_, view) => SUFFIX_MOVES.map(move => {
      // Solve P*C, then append P. Apply P inverse to C inverse to form P*C.
      const cube = inverseCube(applyMove(entry.views[view ^ 1].cube, inverseMove(move)));
      return { view, move, cube, bound: phase1Bound(cube, tables), complete: false };
    }));
    entry.suffixes.sort((a, b) => a.bound - b.bound);
  }

  function improveSuffix(entry: Case, quota: number) {
    while (entry.suffixes[entry.nextSuffix].complete) entry.nextSuffix = (entry.nextSuffix + 1) % entry.suffixes.length;
    const suffix = entry.suffixes[entry.nextSuffix];
    entry.nextSuffix = (entry.nextSuffix + 1) % entry.suffixes.length;
    const cap = Math.min(FIRST_CAP, (entry.best?.length ?? FIRST_CAP + 1) - 1) - 1;
    const result = attempt(entry, suffix.view, 'suffix', { cap, maxD1: IMPROVE_MAX_D1, quota, resume: suffix.checkpoint }, suffix);
    suffix.checkpoint = result.checkpoint;
    suffix.complete = result.complete;
    return result.work;
  }

  if (cases.length === 0) return;
  const perCase = Math.floor(4 * improvementWork / (5 * cases.length));
  for (const entry of cases) {
    let allowance = Math.min(perCase, MAX_WORK_PER_CASE - entry.work);
    for (let view = 0; view < entry.views.length && allowance > 0 && mayImprove(entry) && hasOrdinarySearch(entry); view++) {
      allowance -= improve(entry, Math.min(allowance, SLICE_WORK));
    }
    if (allowance > 0 && mayImprove(entry)) {
      prepareSuffixes(entry);
      for (let view = 0; view < entry.suffixes.length && allowance > 0 && mayImprove(entry) && hasSuffixSearch(entry); view++) {
        allowance -= improveSuffix(entry, Math.min(allowance, SUFFIX_WORK));
      }
    }
    while (allowance > 0 && mayImprove(entry) && hasOrdinarySearch(entry)) {
      allowance -= improve(entry, Math.min(allowance, SLICE_WORK));
    }
  }

  function allocateExtra(suffix: boolean, reserve: number) {
    const pending = suffix ? hasSuffixSearch : hasOrdinarySearch;
    const run = suffix ? improveSuffix : improve;
    const slice = suffix ? SUFFIX_WORK : SLICE_WORK;
    while (remaining > reserve) {
      const candidates = cases.filter(entry => mayImprove(entry) && pending(entry));
      if (candidates.length === 0) break;
      candidates.sort((a, b) => (b.best?.length ?? Infinity) - (a.best?.length ?? Infinity) || a.work - b.work);
      const entry = candidates[0];
      run(entry, Math.min(slice, remaining - reserve, MAX_WORK_PER_CASE - entry.work));
    }
  }
  allocateExtra(true, Math.max(0, remaining - Math.floor(improvementWork / 10)));
  allocateExtra(false, 0);
  allocateExtra(true, 0);
  report({ event: 'total', work: TOTAL_WORK - remaining, memory: process.memoryUsage() });
}

const cases = readCases();
report({ event: 'tablesBegin', memory: diagnostics ? process.memoryUsage() : undefined });
const tables = buildTables();
report({ event: 'tablesEnd', memory: diagnostics ? process.memoryUsage() : undefined });
runSchedule(cases, tables);
