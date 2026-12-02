// main.ts — entry point for rubiks-cube-solver-01 (program/v1): reads every
// instance under $MAKEFUN_INPUT_DIR (default /input), solves its cube, and
// writes the move string to $MAKEFUN_OUTPUT_DIR/<id>/solution.txt.
//
// The solving runs in three passes over the set, all budgeted in search
// nodes, never in seconds, so two executions write the same bytes:
//   1. main pass — each cube is solved from its six views (the plain cube,
//      its inverse, and the pair seen through the x and z rotations) with a
//      bounded improving search; the shortest solution wins.
//   2. rescue — a cube the main pass left unanswered is retried with a
//      longer length limit, so every instance is answered.
//   3. deep pass — the worst cubes (longest solutions first) get the large
//      budgets: rotated views first, the idle caps off, the incumbent
//      length as the seed each view starts from.
// Budgets: deep pass at most 60M nodes a view, 110M a cube, 200M the set.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Cube, moveName } from './cube.mjs';
import { initTables, solveView, getViews } from './solver.mjs';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const MAIN_MAXLEN = 24;
const MAIN_VIEW_NODES = 2_000_000;
const RESCUE_MAXLEN = 26;
const RESCUE_VIEW_NODES = 40_000_000;
const DEEP_PER_VIEW = 60_000_000;
const DEEP_PER_CUBE = 110_000_000;
const DEEP_PER_SET = 200_000_000;
const DEEP_ORDER = ['rotX', 'rotXinv', 'rotZ', 'rotZinv', 'plain', 'inverse'];

initTables();

const ids = readdirSync(I).sort();
const cubes = ids.map((id) => ({
  id,
  cube: Cube.fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim()),
}));

const best = new Map();
const writeOne = (id) => {
  const moves = best.get(id) ?? [];
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
};
const improve = (id, view, cap, maxLen) => {
  const r = solveView(view.cube, { cap, maxLen });
  if (r.moves) {
    const mv = view.mapBack(r.moves);
    const cur = best.get(id);
    if (!cur || mv.length < cur.length) best.set(id, mv);
  }
  return r.nodes;
};

// 1. Main pass.
for (const { id, cube } of cubes) {
  if (cube === null) { best.set(id, []); continue; }
  for (const view of getViews(cube)) improve(id, view, MAIN_VIEW_NODES, MAIN_MAXLEN);
}

// 2. Rescue: no instance goes unanswered.
for (const { id, cube } of cubes) {
  if (cube === null || best.has(id)) continue;
  for (const view of getViews(cube)) {
    improve(id, view, RESCUE_VIEW_NODES, RESCUE_MAXLEN);
    if (best.has(id)) break;
  }
  if (!best.has(id)) best.set(id, []);
}

// Every instance is answered now; write before the deep pass so the files
// exist even if the deep pass is cut short, then rewrite on improvement.
for (const { id } of cubes) writeOne(id);

// 3. Deep pass over the worst cubes, view-major: every worst cube gets
// its turn in the first rotated view before any cube spends a second
// view's budget, so one stubborn cube cannot starve the others.
let deepLeft = DEEP_PER_SET;
const worstFirst = cubes
  .filter(({ id, cube }) => cube !== null && best.get(id).length > 0)
  .sort((a, b) => best.get(b.id).length - best.get(a.id).length);
const deepSpent = new Map(worstFirst.map(({ id }) => [id, 0]));
const deepViews = new Map(worstFirst.map(({ id, cube }) => [id, getViews(cube)]));
for (const name of DEEP_ORDER) {
  if (deepLeft <= 0) break;
  for (const { id } of worstFirst) {
    if (deepLeft <= 0) break;
    const spent = deepSpent.get(id);
    if (spent >= DEEP_PER_CUBE) continue;
    const target = best.get(id).length - 1;
    if (target < 0) continue;
    const cap = Math.min(DEEP_PER_VIEW, DEEP_PER_CUBE - spent, deepLeft);
    const view = deepViews.get(id).find((v) => v.name === name);
    const before = best.get(id).length;
    const used = improve(id, view, cap, target);
    deepSpent.set(id, spent + used);
    deepLeft -= used;
    if (best.get(id).length < before) writeOne(id);
  }
}
