// Rubik's Cube solver for make.fun rubiks-cube-solver-01-run-20261129.
// Own implementation of Kociemba's two-phase algorithm, written from the
// algorithm's public description. Move tables are derived here from cube
// geometry (face cycles + orientation tracking). Nothing is copied from the
// kit's house baseline. All cutoffs are node counts, never the wall clock,
// so two runs write byte-identical output.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---- cubie model -----------------------------------------------------------
// Corners 0..7: URF UFL ULB UBR DFR DLF DBL DRB
// Edges   0..11: UR UF UL UB DR DF DL DB FR FL BL BR
// A move table is destination-indexed: newCp[i] = cp[src[i]],
// newCo[i] = (co[src[i]] + dCo[i]) % 3 (edges: mod 2).
// The six clockwise face turns: a clockwise turn seen from outside the face
// cycles its four corners and four edges, and twists/flips the ones whose
// U/D (or F/B) sticker leaves the U/D (F/B) face.
const BASE = [
  // U: corners URF->UFL->ULB->UBR, edges UR->UF->UL->UB, no twist/flip
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // R: corners URF->UBR->DRB->DFR, edges UR->BR->DR->FR; twist +2/+1/+2/+1 at URF/UBR/DRB/DFR
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // F: corners URF->DFR->DLF->UFL, edges UF->FR->DF->FL; the 4 moved edges flip
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  // D: clockwise seen from below (F at the top of the view): corners DFR->DRB->DBL->DLF, edges DF->DR->DB->DL, no twist/flip
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // L: corners UFL->DLF->DBL->ULB, edges UL->FL->DL->BL; twist +1/+2/+1/+2 at UFL/DLF/DBL/ULB
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  // B: corners UBR->ULB->DBL->DRB, edges UB->BL->DB->BR; the 4 moved edges flip
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
const MOVE_NAMES = ['U', 'U2', "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
const FACE_OF = [0, 0, 0, 1, 1, 1, 2, 2, 2, 3, 3, 3, 4, 4, 4, 5, 5, 5];
const OPP = [3, 4, 5, 0, 1, 2]; // opposite face of U R F D L B

function applyTables(st, t) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[i] = st.cp[t.cp[i]]; co[i] = (st.co[t.cp[i]] + t.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[i] = st.ep[t.ep[i]]; eo[i] = (st.eo[t.ep[i]] + t.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
const SOLVED = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
// The 18 moves: move 3f+0 = clockwise, +1 = half, +2 = counter-clockwise.
const MOVES = [];
for (let f = 0; f < 6; f++) {
  MOVES[3 * f] = BASE[f];
  MOVES[3 * f + 1] = applyTables(applyTables(SOLVED, BASE[f]), BASE[f]);
  MOVES[3 * f + 2] = applyTables(applyTables(applyTables(SOLVED, BASE[f]), BASE[f]), BASE[f]);
}
function applyMove(st, m) { return applyTables(st, MOVES[m]); }

// ---- facelets --------------------------------------------------------------
// Facelet indices (0-based) into the 54-char Kociemba string, faces U R F D L B.
const CF = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const CC = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EF = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const EC = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function parseFacelets(s) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    const cols = [s[CF[i][0]], s[CF[i][1]], s[CF[i][2]]];
    const key = [...cols].sort().join('');
    let j = -1;
    for (let k = 0; k < 8; k++) if ([...CC[k]].sort().join('') === key) { j = k; break; }
    if (j < 0) throw new Error('bad corner at ' + i);
    cp[i] = j;
    co[i] = cols.indexOf(CC[j][0]); // index of the U/D-colour sticker in this position's list
  }
  for (let i = 0; i < 12; i++) {
    const cols = [s[EF[i][0]], s[EF[i][1]]];
    const key = [...cols].sort().join('');
    let j = -1;
    for (let k = 0; k < 12; k++) if ([...EC[k]].sort().join('') === key) { j = k; break; }
    if (j < 0) throw new Error('bad edge at ' + i);
    ep[i] = j;
    eo[i] = cols[0] === EC[j][0] ? 0 : 1;
  }
  return { cp, co, ep, eo };
}

// ---- coordinates -----------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function permToIndex(p) {
  let idx = 0; const n = p.length;
  for (let i = 0; i < n; i++) { let c = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++; idx += c * FACT[n - 1 - i]; }
  return idx;
}
function indexToPerm(idx, n, out) {
  const avail = []; for (let i = 0; i < n; i++) avail.push(i);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const c = (idx / f) | 0; out[i] = avail.splice(c, 1)[0]; idx -= c * f; }
}
function Cnk(n, k) { if (k < 0 || k > n) return 0; let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return r | 0; }
function sliceToIndex(pos) { return Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4); }
function indexToSlice(idx, out) {
  let rem = idx;
  for (let k = 4; k >= 1; k--) { let d = k - 1; while (Cnk(d + 1, k) <= rem) d++; out[k - 1] = d; rem -= Cnk(d, k); }
}
function twistOf(co) { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; }
function flipOf(eo) { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; }
function sliceOf(ep) { const pos = []; for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i); return sliceToIndex(pos); }
function cornerPermOf(cp) { return permToIndex(cp); }
function edgePermOf(ep) { return permToIndex(ep.slice(0, 8)); }
function slicePermOf(ep) { return permToIndex(ep.slice(8).map((x) => x - 8)); }
const SOLVED_SLICE = sliceOf(SOLVED.ep); // 494

// ---- move tables (generated at runtime from the base moves) ----------------
function buildCoordMoveTables() {
  // twistMove[2187][18], flipMove[2048][18]
  const twistMove = new Int32Array(2187 * 18), flipMove = new Int32Array(2048 * 18);
  const co = new Array(8), eo = new Array(12);
  for (let t = 0; t < 2187; t++) {
    let x = t; for (let i = 0; i < 7; i++) { co[i] = x % 3; x = (x / 3) | 0; }
    co[7] = (3 - (co.slice(0, 7).reduce((a, b) => a + b, 0) % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = (co[mv.cp[i]] + mv.co[i]) % 3;
      twistMove[t * 18 + m] = twistOf(nc);
    }
  }
  for (let f = 0; f < 2048; f++) {
    let x = f; for (let i = 0; i < 11; i++) { eo[i] = x % 2; x = (x / 2) | 0; }
    eo[11] = eo.slice(0, 11).reduce((a, b) => a + b, 0) % 2;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const ne = new Array(12);
      for (let i = 0; i < 12; i++) ne[i] = (eo[mv.ep[i]] + mv.eo[i]) % 2;
      flipMove[f * 18 + m] = flipOf(ne);
    }
  }
  // sliceMove[495][18]: new set = { i : src[i] in old set }
  const sliceMove = new Int32Array(495 * 18);
  const pos = [0, 0, 0, 0];
  for (let s = 0; s < 495; s++) {
    indexToSlice(s, pos);
    const set = new Array(12).fill(false); for (const p of pos) set[p] = true;
    for (let m = 0; m < 18; m++) {
      const mv = MOVES[m]; const np = [];
      for (let i = 0; i < 12; i++) if (set[mv.ep[i]]) np.push(i);
      sliceMove[s * 18 + m] = sliceToIndex(np);
    }
  }
  // phase-2 tables, G1 moves only: U U2 U' D D2 D' R2 L2 F2 B2
  const G1 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
  const cornerMove = new Int32Array(40320 * 10), edgeMove = new Int32Array(40320 * 10), slicePermMove = new Int32Array(24 * 10);
  const cp = new Array(8), ep8 = new Array(8), sp = new Array(4);
  for (let p = 0; p < 40320; p++) {
    indexToPerm(p, 8, cp);
    for (let g = 0; g < 10; g++) {
      const mv = MOVES[G1[g]]; const nc = new Array(8);
      for (let i = 0; i < 8; i++) nc[i] = cp[mv.cp[i]];
      cornerMove[p * 10 + g] = permToIndex(nc);
    }
    indexToPerm(p, 8, ep8);
    for (let g = 0; g < 10; g++) {
      const mv = MOVES[G1[g]]; const ne = new Array(8);
      for (let i = 0; i < 8; i++) ne[i] = ep8[mv.ep[i]];
      edgeMove[p * 10 + g] = permToIndex(ne);
    }
  }
  for (let p = 0; p < 24; p++) {
    indexToPerm(p, 4, sp);
    for (let g = 0; g < 10; g++) {
      const mv = MOVES[G1[g]]; const ne = new Array(4);
      for (let i = 0; i < 4; i++) ne[i] = sp[mv.ep[8 + i] - 8];
      slicePermMove[p * 10 + g] = permToIndex(ne);
    }
  }
  return { twistMove, flipMove, sliceMove, cornerMove, edgeMove, slicePermMove, G1 };
}

// ---- pruning tables (BFS) --------------------------------------------------
function bfsPair(sizeA, sizeB, startA, startB, moveA, moveB, nMoves) {
  const size = sizeA * sizeB;
  const prun = new Int8Array(size).fill(-1);
  const start = startA * sizeB + startB;
  prun[start] = 0;
  const queue = new Int32Array(size);
  let qh = 0, qt = 0; queue[qt++] = start;
  let depth = 0;
  while (qh < qt) {
    const end = qt;
    depth++;
    for (; qh < end; qh++) {
      const s = queue[qh]; const a = (s / sizeB) | 0, b = s % sizeB;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveA[a * nMoves + m] * sizeB + moveB[b * nMoves + m];
        if (prun[ns] < 0) { prun[ns] = depth; queue[qt++] = ns; }
      }
    }
  }
  return prun;
}
function buildTables() {
  const mt = buildCoordMoveTables();
  // phase 1: (slice,twist) and (slice,flip), 18 moves
  const stPrun = bfsPair(495, 2187, SOLVED_SLICE, 0, mt.sliceMove, mt.twistMove, 18);
  const sfPrun = bfsPair(495, 2048, SOLVED_SLICE, 0, mt.sliceMove, mt.flipMove, 18);
  // phase 2: (slicePerm,cornerPerm) and (slicePerm,edgePerm), 10 G1 moves
  const scPrun = bfsPair(24, 40320, 0, 0, mt.slicePermMove, mt.cornerMove, 10);
  const sePrun = bfsPair(24, 40320, 0, 0, mt.slicePermMove, mt.edgeMove, 10);
  return { ...mt, stPrun, sfPrun, scPrun, sePrun };
}

// ---- two-phase search ------------------------------------------------------
// Phase-1 depth iterated outward (d1 = lb..12). At each d1, the G1 states at
// exactly that depth are enumerated, sorted by their phase-2 lower bound,
// and phase 2 is tried with increasing total budgets.
// First success wins. All cutoffs are node counts, never the wall clock.
const D1_MAX = 12;
const PHASE2_TRIES = 300;

class Solver {
  constructor(T) {
    this.T = T;
    this.nodes = 0;
    this.budget = 60000000;
    this.aborted = false;
    this.root = SOLVED;
    this.path2 = [];
  }
  static okNext(m, lastFace) {
    const f = FACE_OF[m];
    if (f === lastFace) return false;
    if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) return false;
    return true;
  }
  solveCube(st) {
    this.root = st;
    this.nodes = 0;
    this.aborted = false;
    const T = this.T;
    const tw0 = twistOf(st.co), fl0 = flipOf(st.eo), sl0 = sliceOf(st.ep);
    const lb1 = Math.max(T.stPrun[sl0 * 2187 + tw0], T.sfPrun[sl0 * 2048 + fl0]);
    const allStates = [];
    // Phase A: enumerate phase-1 depth outward. After each new depth, try the
    // shortest totals (17, 18, 19) on just the new states; return at once if
    // one is found. Most states are skipped by the lower-bound check, so the
    // extra totals cost almost nothing.
    for (let d1 = Math.max(lb1, 0); d1 <= D1_MAX; d1++) {
      const states = this.enumAt(d1, tw0, fl0, sl0);
      if (this.aborted) return null;
      states.sort((a, b) => a.p2 - b.p2);
      for (const s of states) s.d1 = d1;
      allStates.push(...states);
      const tries = Math.min(states.length, PHASE2_TRIES);
      for (const maxTotal of [17, 18, 19]) {
        const rem = maxTotal - d1;
        if (rem < 0) continue;
        for (let i = 0; i < tries; i++) {
          const s = states[i];
          if (d1 + s.p2 > maxTotal) continue;
          this.path2 = [];
          if (this.phase2(0, s.cp, s.ep, s.sp, rem, -1)) {
            return [...s.path, ...this.path2];
          }
          if (this.aborted) return null;
        }
      }
    }
    // Phase B: no <=19 solution. Try longer totals on all states, shortest
    // total first, states ordered by (phase-1 depth + phase-2 lower bound).
    allStates.sort((a, b) => (a.d1 + a.p2) - (b.d1 + b.p2));
    const pool = allStates.slice(0, 600);
    for (const maxTotal of [20, 22, 24, 26]) {
      for (const s of pool) {
        if (s.d1 + s.p2 > maxTotal) continue;
        this.path2 = [];
        if (this.phase2(0, s.cp, s.ep, s.sp, maxTotal - s.d1, -1)) {
          return [...s.path, ...this.path2];
        }
        if (this.aborted) return null;
      }
    }
    return null;
  }
  // Enumerate G1 states at phase-1 depth exactly d1 (coordinate moves).
  enumAt(d1, tw0, fl0, sl0) {
    const out = [];
    const T = this.T;
    const dfs = (depth, tw, fl, sl, lastFace, path) => {
      if (++this.nodes > this.budget) { this.aborted = true; return; }
      if (tw === 0 && fl === 0 && sl === 494) {
        // G1 reached. Collect only if exactly at d1; shallower ones were
        // already enumerated in earlier d1 iterations, so do not go deeper.
        if (depth === d1) {
          let s = this.root;
          for (const m of path) s = applyMove(s, m);
          const cp = cornerPermOf(s.cp), ep = edgePermOf(s.ep), sp = slicePermOf(s.ep);
          const p2 = Math.max(T.scPrun[sp * 40320 + cp], T.sePrun[sp * 40320 + ep]);
          out.push({ path: [...path], cp, ep, sp, p2 });
        }
        return;
      }
      if (depth === d1) return;
      const rem = d1 - depth;
      const p = Math.max(T.stPrun[sl * 2187 + tw], T.sfPrun[sl * 2048 + fl]);
      if (p > rem) return;
      for (let m = 0; m < 18; m++) {
        const f = FACE_OF[m];
        if (f === lastFace) continue;
        if (lastFace >= 0 && OPP[f] === lastFace && f < lastFace) continue;
        path.push(m);
        dfs(depth + 1, T.twistMove[tw * 18 + m], T.flipMove[fl * 18 + m], T.sliceMove[sl * 18 + m], f, path);
        path.pop();
        if (this.aborted) return;
      }
    };
    dfs(0, tw0, fl0, sl0, -1, []);
    return out;
  }
  phase2(depth, cp, ep, sp, rem, lastFace) {
    if (++this.nodes > this.budget) { this.aborted = true; return false; }
    if (cp === 0 && ep === 0 && sp === 0) return true;
    if (depth === rem) return false;
    const T = this.T;
    const p = Math.max(T.scPrun[sp * 40320 + cp], T.sePrun[sp * 40320 + ep]);
    if (p > rem - depth) return false;
    for (let g = 0; g < 10; g++) {
      const m = T.G1[g];
      if (!Solver.okNext(m, lastFace)) continue;
      const ncp = T.cornerMove[cp * 10 + g];
      const nep = T.edgeMove[ep * 10 + g];
      const nsp = T.slicePermMove[sp * 10 + g];
      this.path2.push(m);
      if (this.phase2(depth + 1, ncp, nep, nsp, rem, FACE_OF[m])) return true;
      this.path2.pop();
      if (this.aborted) return false;
    }
    return false;
  }
}

// ---- main ------------------------------------------------------------------
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const T = buildTables();
const solver = new Solver(T);
for (const id of readdirSync(I).sort()) {
  const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const st = parseFacelets(s);
  let moves = solver.solveCube(st);
  if (!moves) {
    // Desperate retry with a doubled node budget; still deterministic.
    solver.budget = 120000000;
    moves = solver.solveCube(st);
    solver.budget = 60000000;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves ? moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n' : '\n');
}
