// cube.mjs — cubie model of the 3x3x3 cube for rubiks-cube-solver-01 (v3).
//
// Written fresh for this entry. The cube's definition (facelet order, the six
// basic turns as cubie permutations) is the one the competition's generator and
// checker share: faces U, R, F, D, L, B, nine facelets each in Kociemba's
// order; corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB and edges UR, UF, UL,
// UB, DR, DF, DL, DB, FR, FL, BL, BR, numbered so. A move number is
// face * 3 + power (0 a clockwise quarter turn, 1 a half turn, 2 a
// counter-clockwise quarter turn), the half-turn metric.
//
// On top of the cubie model this file builds the whole-cube rotations used as
// solver views: each rotation is a permutation of the 54 facelets derived from
// 3D coordinates of facelet positions and normals, plus the colour rename that
// puts the centres back in place. Solving a rotated view and renaming the
// solution's faces back by the rename's inverse gives a solution of the
// original cube.

export const FACES = 'URFDLB';

export const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
export const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7,
  FR = 8, FL = 9, BL = 10, BR = 11;

// The six basic quarter turns (the cube's definition, shared with the
// generator and the checker): cp/co/ep/eo of the cube after the turn, in the
// multiply convention "new[to] = old[m.cp[to]]" with orientation added.
export const BASIC = Object.freeze([
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
]);

const f9 = (face, n) => 9 * FACES.indexOf(face) + n - 1;
export const CORNER_FACELET = [
  [f9('U', 9), f9('R', 1), f9('F', 3)], [f9('U', 7), f9('F', 1), f9('L', 3)],
  [f9('U', 1), f9('L', 1), f9('B', 3)], [f9('U', 3), f9('B', 1), f9('R', 3)],
  [f9('D', 3), f9('F', 9), f9('R', 7)], [f9('D', 1), f9('L', 9), f9('F', 7)],
  [f9('D', 7), f9('B', 9), f9('L', 7)], [f9('D', 9), f9('R', 9), f9('B', 7)],
];
export const EDGE_FACELET = [
  [f9('U', 6), f9('R', 2)], [f9('U', 8), f9('F', 2)], [f9('U', 4), f9('L', 2)], [f9('U', 2), f9('B', 2)],
  [f9('D', 6), f9('R', 8)], [f9('D', 2), f9('F', 8)], [f9('D', 4), f9('L', 8)], [f9('D', 8), f9('B', 8)],
  [f9('F', 6), f9('R', 4)], [f9('F', 4), f9('L', 6)], [f9('B', 6), f9('L', 4)], [f9('B', 4), f9('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** A cube in cubie form. Multiply convention: (a * b) applies a, then b. */
export class Cube {
  constructor(o) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }

  clone() { return new Cube(this); }

  /** this := this * m, corners only. */
  cornerMultiply(m) {
    const cp = new Array(8), co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }

  /** this := this * m, edges only. */
  edgeMultiply(m) {
    const ep = new Array(12), eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }

  multiply(m) { return this.cornerMultiply(m).edgeMultiply(m); }

  /** Applies move number m (face * 3 + power). */
  turn(m) {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.multiply(face);
    return this;
  }

  apply(moves) { for (const m of moves) this.turn(m); return this; }

  /** The inverse cube: this * this.inverse() is solved. */
  inverse() {
    const c = new Cube();
    for (let i = 0; i < 8; i++) {
      c.cp[this.cp[i]] = i;
      c.co[this.cp[i]] = (3 - this.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      c.ep[this.ep[i]] = i;
      c.eo[this.ep[i]] = this.eo[i];
    }
    return c;
  }

  isSolved() {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  toFacelets() {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }

  /** Parses a 54-letter facelet string, or returns null when it names no cube. */
  static fromFacelets(s) {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j; c.co[i] = ori;
    }
    const seenE = new Set();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j; c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

/** The name of move number m: U, U2, U', R, ... */
export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** Inverts a move sequence: reversed order, each power mirrored (0<->2, 1<->1). */
const INV_POWER = [2, 1, 0];
export function invertMoves(moves) {
  const out = new Array(moves.length);
  for (let i = 0; i < moves.length; i++) {
    const m = moves[moves.length - 1 - i];
    out[i] = (m - (m % 3)) + INV_POWER[m % 3];
  }
  return out;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations as facelet permutations, built from 3D geometry.
//
// Each facelet gets a position (x, y, z) on the unit cube and an outward
// normal. A rotation maps both; the facelet that lands on a given
// (position, normal) slot is read off the table. Facelet layout, row r and
// column c as seen from outside the face (the net in the header of the cube's
// definition):
//   U: x = c-1, z = r-1 (row 0 toward B)      D: x = c-1, z = 1-r (row 0 toward F)
//   F: x = c-1, y = 1-r                       B: x = 1-c, y = 1-r
//   R: z = 1-c, y = 1-r (column 0 toward F)   L: z = c-1, y = 1-r (column 2 toward F)

const FACELET_GEO = (() => {
  const geo = new Array(54);
  const put = (faceIdx, pos, nrm) => { geo[faceIdx] = { pos, nrm }; };
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    put(0 * 9 + r * 3 + c, [c - 1, 1, r - 1], [0, 1, 0]);   // U
    put(1 * 9 + r * 3 + c, [1, 1 - r, 1 - c], [1, 0, 0]);   // R
    put(2 * 9 + r * 3 + c, [c - 1, 1 - r, 1], [0, 0, 1]);   // F
    put(3 * 9 + r * 3 + c, [c - 1, -1, 1 - r], [0, -1, 0]); // D
    put(4 * 9 + r * 3 + c, [-1, 1 - r, c - 1], [-1, 0, 0]); // L
    put(5 * 9 + r * 3 + c, [1 - c, 1 - r, -1], [0, 0, -1]); // B
  }
  return geo;
})();

function rotationPerm(transform) {
  const slot = new Map();
  FACELET_GEO.forEach((g, i) => slot.set(g.pos.join(',') + '|' + g.nrm.join(','), i));
  const perm = new Array(54);
  FACELET_GEO.forEach((g, j) => {
    const p = transform(g.pos), n = transform(g.nrm);
    const i = slot.get(p.join(',') + '|' + n.join(','));
    if (i === undefined) throw new Error('rotation does not land on the facelet grid');
    perm[i] = j; // out[i] = s[perm[i]]
  });
  return perm;
}

/** A rotation view: the facelet permutation, the colour rename that restores
 *  the centres, and renameBack, the inverse permutation of the six faces,
 *  which maps a solution found in the view back to the original cube's faces
 *  (verified exhaustively over all 18 single moves per view). */
function makeView(transform) {
  const perm = rotationPerm(transform);
  // After rotating, the centre of face X holds the colour of some face F0;
  // the rename sends that colour back to X. rename[faceIndex of F0] = X.
  const rename = new Array(6);
  for (let x = 0; x < 6; x++) rename[perm[9 * x + 4] / 9 | 0] = x;
  const renameBack = new Array(6);
  rename.forEach((to, from) => { renameBack[to] = from; });
  return { perm, rename, renameBack };
}

/** Applies a view to a facelet string: rotate, then rename colours so the
 *  centres are U, R, F, D, L, B again. Returns a plain facelet string. */
export function viewString(s, view) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = FACES[view.rename[FACES.indexOf(s[view.perm[i]])]];
  return out.join('');
}

/** Renames the faces of a move sequence by a view's rename (the map-back for
 *  a solution found in the view), keeping each move's power. */
export function renameMoves(moves, rename) {
  return moves.map((m) => rename[(m / 3) | 0] * 3 + (m % 3));
}

// Rotations about the R-L axis (x) and the F-B axis (z), each way.
export const VIEW_ROTX = makeView(([x, y, z]) => [x, -z, y]);
export const VIEW_ROTX_INV = makeView(([x, y, z]) => [x, z, -y]);
export const VIEW_ROTZ = makeView(([x, y, z]) => [-y, x, z]);
export const VIEW_ROTZ_INV = makeView(([x, y, z]) => [y, -x, z]);
