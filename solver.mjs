// solver.mjs — a two-phase (Kociemba) Rubik's cube solver, written from
// scratch for rubiks-cube-solver-01 v3.
//
// Phase 1 searches the cube into the subgroup G1 = <U, D, R2, F2, L2, B2>
// (corner and edge orientation zero, the four middle-slice edges in the
// slice), guided by slice+twist and slice+flip pruning tables. Phase 2
// finishes inside G1 with only the ten G1 moves, guided by corner, edge and
// slice-permutation pruning tables, two of them combined with the slice
// permutation. The search is an improving search: once a solution exists it
// keeps looking for a shorter one until the node budget is spent, so a
// cube's answer improves the longer it runs — with node counts, never the
// clock, as the budget, which keeps every run byte-identical.
//
// Coordinates (all standard for the two-phase algorithm):
//   twist 2187, flip 2048, slice position 495 (their product with the slice
//   is the phase-1 state), FRtoBR 11880 for move tables; phase 2 uses a
//   20160-value corner coordinate and a 20160-value merged UD-edge
//   coordinate (URtoDF), each paired with the permutation parity that the
//   coordinate drops: the Lehmer code's last-but-one digit is fixed by the
//   other digits and the parity, so (coordinate, parity) names one
//   permutation of eight pieces, and the pair is what the tables index.

import {
  Cube, invertMoves, renameMoves, viewString,
  VIEW_ROTX, VIEW_ROTZ,
} from './cube.mjs';

// ---------------------------------------------------------------------------
// Small combinatorics.

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    CNK[n].push(k < 0 || k > n ? 0 : k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k]);
  }
}

// ---------------------------------------------------------------------------
// Coordinates read off a cubie state (plain cp/co/ep/eo arrays).

export function getTwist(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}

export function getFlip(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}

/** Combination rank (0..494) of the positions of the slice edges (8..11). */
export function getSlicePos(ep) {
  let a = 0, k = 0;
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) { a += CNK[p][k + 1]; k++; }
  return a;
}

/** Full FRtoBR coordinate 0..11879: slice position * 24 + slice permutation. */
export function getFRtoBR(ep) {
  const pos = [];
  for (let p = 0; p < 12; p++) if (ep[p] >= 8) pos.push(p);
  let sp = 0;
  for (let i = 0; i < 4; i++) sp += CNK[pos[i]][i + 1];
  const seq = pos.map((p) => ep[p] - 8);
  let perm = 0;
  for (let i = 0; i < 4; i++) {
    let smaller = 0;
    for (let j = i + 1; j < 4; j++) if (seq[j] < seq[i]) smaller++;
    perm = perm * (4 - i) + smaller;
  }
  return sp * 24 + perm;
}

/** Permutation parity (0 even, 1 odd) of a sequence. */
export function permParity(seq) {
  let p = 0;
  for (let i = 0; i < seq.length; i++) for (let j = i + 1; j < seq.length; j++) if (seq[j] < seq[i]) p ^= 1;
  return p;
}

/** The 20160 coordinate of a permutation of 0..7: the Lehmer digits L0..L5
 *  (radices 8,7,6,5,4,3); L6 is dropped, L7 is always 0. Together with the
 *  permutation's parity (which fixes L6) this names the permutation. */
export function getCoord8(seq) {
  const L = new Array(8);
  for (let i = 0; i < 8; i++) {
    let s = 0;
    for (let j = i + 1; j < 8; j++) if (seq[j] < seq[i]) s++;
    L[i] = s;
  }
  return ((((L[0] * 7 + L[1]) * 6 + L[2]) * 5 + L[3]) * 4 + L[4]) * 3 + L[5];
}

/** Inverse of getCoord8: the permutation of 0..7 with this coordinate and
 *  this parity, written into out[0..7]. */
export function setCoord8(coord, parity, out) {
  const L = new Array(8).fill(0);
  let x = coord;
  L[5] = x % 3; x = (x / 3) | 0;
  L[4] = x % 4; x = (x / 4) | 0;
  L[3] = x % 5; x = (x / 5) | 0;
  L[2] = x % 6; x = (x / 6) | 0;
  L[1] = x % 7; x = (x / 7) | 0;
  L[0] = x % 8;
  let sum = L[0] + L[1] + L[2] + L[3] + L[4] + L[5];
  L[6] = ((parity - sum) % 2 + 2) % 2;
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) { out[i] = avail[L[i]]; avail.splice(L[i], 1); }
}

/** The 1320 coordinate of three named edges: the ordered positions of edges
 *  e0, e1, e2 among the twelve edge positions (12 * 11 * 10). Used for
 *  URtoUL (edges UR, UF, UL) and UBtoDF (edges UB, DR, DF), the two halves
 *  of the merged phase-2 edge coordinate. */
export function getEdge3(ep, e0, e1, e2) {
  const a = ep.indexOf(e0);
  const pb = ep.indexOf(e1);
  const b = pb - (a < pb ? 1 : 0);
  const pc = ep.indexOf(e2);
  const c = pc - (a < pc ? 1 : 0) - (pb < pc ? 1 : 0);
  return a * 110 + b * 10 + c;
}

export const getURtoUL = (ep) => getEdge3(ep, 0, 1, 2);
export const getUBtoDF = (ep) => getEdge3(ep, 3, 4, 5);

/** Places edges e0, e1, e2 at the positions the coordinate names and fills
 *  the other positions with the remaining edges in order (a representative
 *  for move-table building; the coordinate's transitions depend only on the
 *  three tracked edges). */
function setEdge3State(st, coord, e0, e1, e2) {
  const a = (coord / 110) | 0;
  const b = ((coord % 110) / 10) | 0;
  const c = coord % 10;
  const ep = new Array(12).fill(-1);
  ep[a] = e0;
  let seen = -1;
  for (let p = 0; p < 12; p++) { if (ep[p] < 0) { seen++; if (seen === b) { ep[p] = e1; break; } } }
  seen = -1;
  for (let p = 0; p < 12; p++) { if (ep[p] < 0) { seen++; if (seen === c) { ep[p] = e2; break; } } }
  const rest = [];
  for (let e = 0; e < 12; e++) if (e !== e0 && e !== e1 && e !== e2) rest.push(e);
  let k = 0;
  for (let p = 0; p < 12; p++) if (ep[p] < 0) ep[p] = rest[k++];
  st.ep = ep;
}

// ---------------------------------------------------------------------------
// Coordinate setters (build a representative cubie state for table building).

function blankState() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function setTwistState(st, twist) {
  let x = twist, sum = 0;
  for (let i = 6; i >= 0; i--) { st.co[i] = x % 3; sum += st.co[i]; x = (x / 3) | 0; }
  st.co[7] = (3 - (sum % 3)) % 3;
}

function setFlipState(st, flip) {
  let x = flip, sum = 0;
  for (let i = 10; i >= 0; i--) { st.eo[i] = x % 2; sum += st.eo[i]; x = (x / 2) | 0; }
  st.eo[11] = sum % 2;
}

function setFRtoBRState(st, coord) {
  const sp = (coord / 24) | 0;
  let perm = coord % 24;
  // Unrank the combination of slice positions (combinadic, largest first).
  const pos = new Array(4);
  let rem = sp;
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (CNK[p + 1][k] <= rem) p++;
    pos[k - 1] = p;
    rem -= CNK[p][k];
  }
  // Unrank the permutation of the slice edges.
  const digits = new Array(4);
  for (let i = 3; i >= 0; i--) { digits[i] = perm % (4 - i); perm = ((perm - digits[i]) / (4 - i)) | 0; }
  const avail = [8, 9, 10, 11];
  const order = new Array(4);
  for (let i = 0; i < 4; i++) { order[i] = avail[digits[i]]; avail.splice(digits[i], 1); }
  const ep = new Array(12).fill(-1);
  for (let i = 0; i < 4; i++) ep[pos[i]] = order[i];
  let next = 0;
  for (let p = 0; p < 12; p++) if (ep[p] < 0) ep[p] = next++;
  st.ep = ep;
}

// The 18 moves as cubie states (built once from the cube definition).
const MOVE_STATE = [];
for (let m = 0; m < 18; m++) {
  const c = new Cube().turn(m);
  MOVE_STATE.push({ cp: c.cp, co: c.co, ep: c.ep, eo: c.eo });
}

function applyMoveState(st, m) {
  const mv = MOVE_STATE[m];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = mv.cp[to]; cp[to] = st.cp[f]; co[to] = (st.co[f] + mv.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = mv.ep[to]; ep[to] = st.ep[f]; eo[to] = (st.eo[f] + mv.eo[to]) % 2; }
  st.cp = cp; st.co = co; st.ep = ep; st.eo = eo;
}

// ---------------------------------------------------------------------------
// Tables.

export const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_FRTOBR = 11880, N_COORD8 = 20160;
/** The ten phase-2 moves: U, U2, U', D, D2, D', R2, F2, L2, B2. */
export const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const SLICE_GOAL = 494; // combination {8, 9, 10, 11}

let twistMove, flipMove, frToBrMove, slicePosMove;
let cParMove, eParMove, slicePermMove;
let cMove18, urToULMove, ubToDFMove;
let prunCornersAll, prunUL, prunUB, prunFR;
let prunSliceTwist, prunSliceFlip, prunC, prunE, prunS, prunCS, prunES;
export let tableStats = null;

function bfs(size, start, step) {
  const dist = new Int8Array(size).fill(-1);
  dist[start] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = start;
  let max = 0, unreached = 0;
  while (head < tail) {
    const cur = queue[head++];
    const d = dist[cur] + 1;
    for (let mi = 0; mi < step.count; mi++) {
      const nx = step.next(cur, mi);
      if (dist[nx] === -1) { dist[nx] = d; if (d > max) max = d; queue[tail++] = nx; }
    }
  }
  for (let i = 0; i < size; i++) if (dist[i] === -1) unreached++;
  return { dist, max, unreached };
}

export function initTables() {
  if (tableStats) return tableStats;
  const st = blankState();

  twistMove = new Uint16Array(N_TWIST * 18);
  for (let t = 0; t < N_TWIST; t++) {
    for (let m = 0; m < 18; m++) {
      const s = blankState(); setTwistState(s, t); applyMoveState(s, m);
      twistMove[t * 18 + m] = getTwist(s.co);
    }
  }
  flipMove = new Uint16Array(N_FLIP * 18);
  for (let t = 0; t < N_FLIP; t++) {
    for (let m = 0; m < 18; m++) {
      const s = blankState(); setFlipState(s, t); applyMoveState(s, m);
      flipMove[t * 18 + m] = getFlip(s.eo);
    }
  }
  frToBrMove = new Uint16Array(N_FRTOBR * 18);
  for (let t = 0; t < N_FRTOBR; t++) {
    for (let m = 0; m < 18; m++) {
      const s = blankState(); setFRtoBRState(s, t); applyMoveState(s, m);
      frToBrMove[t * 18 + m] = getFRtoBR(s.ep);
    }
  }
  slicePosMove = new Uint16Array(N_SLICE * 18);
  for (let sp = 0; sp < N_SLICE; sp++) {
    for (let m = 0; m < 18; m++) slicePosMove[sp * 18 + m] = (frToBrMove[(sp * 24) * 18 + m] / 24) | 0;
  }

  // Phase-2 coordinate move tables, indexed by (coord * 2 + parity).
  const tmp = new Array(8);
  cParMove = new Int32Array(N_COORD8 * 2 * 10);
  for (let cs = 0; cs < N_COORD8 * 2; cs++) {
    setCoord8((cs / 2) | 0, cs % 2, tmp);
    for (let mi = 0; mi < 10; mi++) {
      const s = blankState(); s.cp = tmp.slice(); applyMoveState(s, P2MOVES[mi]);
      cParMove[cs * 10 + mi] = getCoord8(s.cp) * 2 + permParity(s.cp);
    }
  }
  eParMove = new Int32Array(N_COORD8 * 2 * 10);
  for (let cs = 0; cs < N_COORD8 * 2; cs++) {
    setCoord8((cs / 2) | 0, cs % 2, tmp);
    for (let mi = 0; mi < 10; mi++) {
      const s = blankState();
      for (let i = 0; i < 8; i++) s.ep[i] = tmp[i];
      applyMoveState(s, P2MOVES[mi]);
      const seq = s.ep.slice(0, 8);
      eParMove[cs * 10 + mi] = getCoord8(seq) * 2 + permParity(seq);
    }
  }
  slicePermMove = new Uint8Array(24 * 10);
  for (let p = 0; p < 24; p++) {
    for (let mi = 0; mi < 10; mi++) {
      slicePermMove[p * 10 + mi] = frToBrMove[(SLICE_GOAL * 24 + p) * 18 + P2MOVES[mi]] % 24;
    }
  }

  // Phase-1 tracking tables (all 18 moves): the corner coordinate with its
  // parity, and the two edge-3 coordinates. With twist, flip and FRtoBR
  // these carry the whole cube through phase 1 without touching a cubie.
  cMove18 = new Int32Array(N_COORD8 * 2 * 18);
  for (let cs = 0; cs < N_COORD8 * 2; cs++) {
    setCoord8((cs / 2) | 0, cs % 2, tmp);
    for (let m = 0; m < 18; m++) {
      const s = blankState(); s.cp = tmp.slice(); applyMoveState(s, m);
      cMove18[cs * 18 + m] = getCoord8(s.cp) * 2 + permParity(s.cp);
    }
  }
  urToULMove = new Uint16Array(1320 * 18);
  ubToDFMove = new Uint16Array(1320 * 18);
  for (let t = 0; t < 1320; t++) {
    for (let m = 0; m < 18; m++) {
      const s1 = blankState(); setEdge3State(s1, t, 0, 1, 2); applyMoveState(s1, m);
      urToULMove[t * 18 + m] = getURtoUL(s1.ep);
      const s2 = blankState(); setEdge3State(s2, t, 3, 4, 5); applyMoveState(s2, m);
      ubToDFMove[t * 18 + m] = getUBtoDF(s2.ep);
    }
  }

  // Whole-cube lower bounds for phase 1: BFS distances to the solved
  // coordinate under all 18 moves, for the corner coordinate, each edge-3
  // coordinate and FRtoBR. Each is a lower bound on the total moves still
  // needed, so phase 1 can prune against the total length, not only
  // against its own distance into G1 (which never exceeds 9 and leaves
  // deep phase-1 trees almost unpruned at generous length limits).
  const pca = bfs(N_COORD8 * 2, 0, { count: 18, next: (cur, m) => cMove18[cur * 18 + m] });
  prunCornersAll = pca.dist;
  const pul = bfs(1320, 0, { count: 18, next: (cur, m) => urToULMove[cur * 18 + m] });
  prunUL = pul.dist;
  const pub = bfs(1320, 363, { count: 18, next: (cur, m) => ubToDFMove[cur * 18 + m] });
  prunUB = pub.dist;
  const pfr = bfs(N_FRTOBR, SLICE_GOAL * 24, { count: 18, next: (cur, m) => frToBrMove[cur * 18 + m] });
  prunFR = pfr.dist;

  // Pruning tables.
  const st1 = bfs(N_SLICE * N_TWIST, SLICE_GOAL * N_TWIST + 0, {
    count: 18,
    next: (cur, m) => slicePosMove[(((cur / N_TWIST) | 0)) * 18 + m] * N_TWIST + twistMove[(cur % N_TWIST) * 18 + m],
  });
  prunSliceTwist = st1.dist;
  const sf1 = bfs(N_SLICE * N_FLIP, SLICE_GOAL * N_FLIP + 0, {
    count: 18,
    next: (cur, m) => slicePosMove[(((cur / N_FLIP) | 0)) * 18 + m] * N_FLIP + flipMove[(cur % N_FLIP) * 18 + m],
  });
  prunSliceFlip = sf1.dist;
  const pc = bfs(N_COORD8 * 2, 0, { count: 10, next: (cur, mi) => cParMove[cur * 10 + mi] });
  prunC = pc.dist;
  const pe = bfs(N_COORD8 * 2, 0, { count: 10, next: (cur, mi) => eParMove[cur * 10 + mi] });
  prunE = pe.dist;
  const ps = bfs(24, 0, { count: 10, next: (cur, mi) => slicePermMove[cur * 10 + mi] });
  prunS = ps.dist;
  const pcs = bfs(N_COORD8 * 2 * 24, 0, {
    count: 10,
    next: (cur, mi) => cParMove[(((cur / 24) | 0)) * 10 + mi] * 24 + slicePermMove[(cur % 24) * 10 + mi],
  });
  prunCS = pcs.dist;
  const pes = bfs(N_COORD8 * 2 * 24, 0, {
    count: 10,
    next: (cur, mi) => eParMove[(((cur / 24) | 0)) * 10 + mi] * 24 + slicePermMove[(cur % 24) * 10 + mi],
  });
  prunES = pes.dist;

  tableStats = {
    cornersAll: { max: pca.max, unreached: pca.unreached },
    urToUL: { max: pul.max, unreached: pul.unreached },
    ubToDF: { max: pub.max, unreached: pub.unreached },
    frToBRAll: { max: pfr.max, unreached: pfr.unreached },
    sliceTwist: { max: st1.max, unreached: st1.unreached },
    sliceFlip: { max: sf1.max, unreached: sf1.unreached },
    corners: { max: pc.max, unreached: pc.unreached },
    edges: { max: pe.max, unreached: pe.unreached },
    slicePerm: { max: ps.max, unreached: ps.unreached },
    cornersSlice: { max: pcs.max, unreached: pcs.unreached },
    edgesSlice: { max: pes.max, unreached: pes.unreached },
  };
  return tableStats;
}

/** Table access for the verification harness (not used by the search). */
export function debugTables() {
  initTables();
  return {
    twistMove, flipMove, frToBrMove, slicePosMove, cParMove, eParMove, slicePermMove,
    cMove18, urToULMove, ubToDFMove, mergeEdgeState,
    blankState, setTwistState, setFlipState, setFRtoBRState, applyMoveState,
  };
}

// ---------------------------------------------------------------------------
// The search. One context object carries the node budget; every budget in
// this file is a node count, never a clock reading, so runs are identical.

class BudgetOut extends Error {}

function newCtx(cap) {
  return { nodes: 0, cap, path1: [], path2: [], sol2Len: 0, p2nodes: 0, g1calls: 0 };
}

/** Parity of the permutation with this Lehmer rank over 4 pieces. */
function rank4Parity(r) {
  const d0 = (r / 6) | 0, rem = r % 6, d1 = (rem / 2) | 0, d2 = rem % 2;
  return (d0 + d1 + d2) % 2;
}

/** Merges URtoUL and UBtoDF into the phase-2 edge state at a phase-1 goal.
 *  The two coordinates name six of the eight UD edges; DL and DB take the
 *  two remaining UD slots in one of two orders, and the right order is the
 *  one whose UD-permutation parity, combined with the slice permutation's
 *  parity, equals the corner parity (the cube's parity invariant). */
function mergeEdgeState(urToUL, ubToDF, slicePerm, cornerParity) {
  const at = new Array(8).fill(-1);
  const place = (coord, e0, e1, e2) => {
    // Decode the coordinate on its own: e0 at slot a, e1 at the b-th slot
    // free of e0, e2 at the c-th slot free of both (getEdge3's compression).
    const a = (coord / 110) | 0, b = ((coord % 110) / 10) | 0, c = coord % 10;
    const taken = new Array(12).fill(false);
    taken[a] = true; at[a] = e0;
    let seen = -1;
    for (let p = 0; p < 12; p++) if (!taken[p]) { seen++; if (seen === b) { taken[p] = true; at[p] = e1; break; } }
    seen = -1;
    for (let p = 0; p < 12; p++) if (!taken[p]) { seen++; if (seen === c) { taken[p] = true; at[p] = e2; break; } }
  };
  place(urToUL, 0, 1, 2);
  place(ubToDF, 3, 4, 5);
  const free = [];
  for (let p = 0; p < 8; p++) if (at[p] < 0) free.push(p);
  const spPar = rank4Parity(slicePerm);
  for (const [x, y] of [[6, 7], [7, 6]]) {
    at[free[0]] = x; at[free[1]] = y;
    const par = permParity(at);
    if ((par ^ spPar) === cornerParity) return getCoord8(at) * 2 + par;
  }
  throw new Error('mergeEdgeState: no consistent order (bug)');
}

function phase2DFS(ctx, cs, es, sp, depth, limit, lastFace) {
  ctx.p2nodes++;
  if (++ctx.nodes > ctx.cap) throw new BudgetOut();
  const h = Math.max(
    prunC[cs], prunE[es],
    prunCS[cs * 24 + sp], prunES[es * 24 + sp],
    prunS[sp],
  );
  if (depth + h > limit) return false;
  if (h === 0) { ctx.sol2Len = depth; return true; }
  for (let mi = 0; mi < 10; mi++) {
    const mv = P2MOVES[mi];
    const face = (mv / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    ctx.path2[depth] = mv;
    if (phase2DFS(ctx, cParMove[cs * 10 + mi], eParMove[es * 10 + mi], slicePermMove[sp * 10 + mi], depth + 1, limit, face)) return true;
  }
  return false;
}

function phase1DFS(ctx, depth, tw, fl, fr, cs, ul, ub, lastFace, d1, totalLimit) {
  if (++ctx.nodes > ctx.cap) throw new BudgetOut();
  const sp = (fr / 24) | 0;
  // Prune against the phase-1 depth limit with the phase-1 distance, and
  // against the total limit with the whole-cube lower bounds.
  const h1 = Math.max(prunSliceTwist[sp * N_TWIST + tw], prunSliceFlip[sp * N_FLIP + fl]);
  if (depth + h1 > d1) return null;
  const hT = Math.max(prunCornersAll[cs], prunUL[ul], prunUB[ub], prunFR[fr]);
  if (depth + hT > totalLimit) return null;
  if (tw === 0 && fl === 0 && sp === SLICE_GOAL) {
    const sperm = fr % 24;
    const es = mergeEdgeState(ul, ub, sperm, cs % 2);
    ctx.g1calls++;
    ctx.path2.length = 0;
    if (phase2DFS(ctx, cs, es, sperm, 0, totalLimit - depth, -1)) {
      return ctx.path1.slice(0, depth).concat(ctx.path2.slice(0, ctx.sol2Len));
    }
  }
  if (depth >= d1) return null;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === lastFace || face === lastFace - 3) continue;
    ctx.path1[depth] = m;
    const r = phase1DFS(
      ctx, depth + 1,
      twistMove[tw * 18 + m], flipMove[fl * 18 + m], frToBrMove[fr * 18 + m],
      cMove18[cs * 18 + m], urToULMove[ul * 18 + m], ubToDFMove[ub * 18 + m],
      face, d1, totalLimit,
    );
    if (r) return r;
  }
  return null;
}

/** One phase-1-depth pass: explore phase-1 paths of length at most d1,
 *  running the phase-2 search at each G1 node with totalLimit - depth
 *  moves left. The d1 sweep lives in solveView so each phase-1 tree is
 *  explored once per total limit, not once per (target, d1) pair. */
function searchD1(ctx, cube, d1, totalLimit) {
  ctx.path1.length = 0;
  return phase1DFS(
    ctx, 0,
    getTwist(cube.co), getFlip(cube.eo), getFRtoBR(cube.ep),
    getCoord8(cube.cp) * 2 + permParity(cube.cp),
    getURtoUL(cube.ep), getUBtoDF(cube.ep),
    -1, d1, totalLimit,
  );
}

function phase1LowerBound(cube) {
  const tw = getTwist(cube.co), fl = getFlip(cube.eo), sp = getSlicePos(cube.ep);
  return Math.max(prunSliceTwist[sp * N_TWIST + tw], prunSliceFlip[sp * N_FLIP + fl]);
}

/** Improving search on one cubie: finds a solution of at most maxLen moves,
 *  then keeps shortening it until the node cap is spent or the target drops
 *  under the phase-1 lower bound. Returns { moves, nodes }: moves is null
 *  when no solution was found within the cap; nodes is always the number of
 *  search nodes the call spent, so callers can budget across views. */
export function solveView(cube, { cap, maxLen }) {
  initTables();
  const ctx = newCtx(cap);
  const tw0 = getTwist(cube.co), fl0 = getFlip(cube.eo), sp0 = getSlicePos(cube.ep);
  const cs0 = getCoord8(cube.cp) * 2 + permParity(cube.cp);
  const lb = Math.max(
    prunSliceTwist[sp0 * N_TWIST + tw0], prunSliceFlip[sp0 * N_FLIP + fl0],
    prunCornersAll[cs0], prunUL[getURtoUL(cube.ep)], prunUB[getUBtoDF(cube.ep)], prunFR[getFRtoBR(cube.ep)],
  );
  const d1lb = phase1LowerBound(cube);
  let best = null;
  try {
    // First solution: sweep the phase-1 depth limit upward; at each G1
    // node phase 2 runs with the rest of maxLen. The first hit wins.
    for (let d1 = d1lb; d1 <= maxLen && !best; d1++) {
      best = searchD1(ctx, cube, d1, maxLen);
    }
    // Then improve: sweep again with the total limit one under the
    // incumbent; a full sweep without a hit proves the incumbent optimal
    // for this view (within the explored phase-1 depths).
    while (best && best.length - 1 >= lb) {
      let sol = null;
      for (let d1 = d1lb; d1 <= best.length - 1 && !sol; d1++) {
        sol = searchD1(ctx, cube, d1, best.length - 1);
      }
      if (!sol) break;
      best = sol;
    }
  } catch (e) {
    if (!(e instanceof BudgetOut)) throw e;
  }
  return { moves: best, nodes: ctx.nodes, p2nodes: ctx.p2nodes, g1calls: ctx.g1calls };
}

// ---------------------------------------------------------------------------
// The six views of a cube: the plain cube and its inverse, and the same pair
// seen through the x and z whole-cube rotations (a different face pair on
// the phase-1 axis). Each view carries the map that turns a solution of the
// view back into a solution of the original cube.

export function getViews(cube) {
  const inv = cube.inverse();
  const rot = (view, base) => Cube.fromFacelets(viewString(base.toFacelets(), view));
  return [
    { name: 'plain', cube, mapBack: (mv) => mv },
    { name: 'inverse', cube: inv, mapBack: (mv) => invertMoves(mv) },
    { name: 'rotX', cube: rot(VIEW_ROTX, cube), mapBack: (mv) => renameMoves(mv, VIEW_ROTX.renameBack) },
    { name: 'rotXinv', cube: rot(VIEW_ROTX, inv), mapBack: (mv) => invertMoves(renameMoves(mv, VIEW_ROTX.renameBack)) },
    { name: 'rotZ', cube: rot(VIEW_ROTZ, cube), mapBack: (mv) => renameMoves(mv, VIEW_ROTZ.renameBack) },
    { name: 'rotZinv', cube: rot(VIEW_ROTZ, inv), mapBack: (mv) => invertMoves(renameMoves(mv, VIEW_ROTZ.renameBack)) },
  ];
}
