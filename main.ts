// Nonogram solver.
// Stage 1: exact line solving (DP over block placements) propagated to a
// fixed point; this finishes small puzzles outright and fixes cells the
// later stages honour.
// Stage 2 (puzzles left wide open by propagation): cell-by-cell DFS with
// seeded propagation, branching on the unknown cell in the row with the
// fewest unknowns, under a deterministic node cap scaled to the grid size.
// Stage 3: row-by-row depth-first search. Each column is a run-length
// automaton; a backward DP per column (canFinish) gives exact feasibility
// of every column state at every row, so a candidate row is generated cell
// by cell and pruned the moment any column can no longer complete its clue.
// Deterministic: every stage is bounded by work counts only, never by the
// clock. Any puzzle no stage finishes is still answered with a well-formed
// grid (the propagated partial grid, unknowns written empty), so the entry
// always passes the format gate.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const UNK = 0;
const FIL = 1;
const EMP = 2;

// Work budgets (row patterns tried). Bounded work per pattern keeps the
// whole set's runtime bounded regardless of the machine it runs on.
const PATTERNS_PER_PUZZLE = 400000;
const PATTERNS_GLOBAL = 1500000;
const BIG_ROW_PATTERNS = 12000;

// ---- line solving -----------------------------------------------------------
// Scratch held per puzzle: P/S are (maxK+1) x (maxN+1) feasibility tables.
interface Ctx {
  P: Uint8Array;
  S: Uint8Array;
  prefE: Int32Array;
  canF: Uint8Array;
  line: Int8Array;
  prev: Int8Array;
}

// Solve one line exactly: cells (length n, UNK/FIL/EMP) against clue blocks.
// Mutates cells with every value forced by some consistent placement.
// Returns -1 on contradiction, else the number of newly determined cells.
function lineSolve(cells: Int8Array, n: number, clue: number[], ctx: Ctx): number {
  const { P, S, prefE, canF } = ctx;
  const k = clue.length;
  const W1 = n + 1;
  prefE[0] = 0;
  for (let i = 0; i < n; i++) prefE[i + 1] = prefE[i] + (cells[i] === EMP ? 1 : 0);
  const noEmp = (s: number, e: number): boolean => prefE[e] - prefE[s] === 0;
  const notF = (i: number): boolean => cells[i] !== FIL;

  // P[j*W1+i]: the first j blocks fit in the first i cells.
  P.fill(0, 0, (k + 1) * W1);
  P[0] = 1;
  for (let i = 1; i <= n; i++) P[i] = P[i - 1] && notF(i - 1) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const b = clue[j - 1]!;
    const rj = j * W1;
    const rm = (j - 1) * W1;
    for (let i = 0; i <= n; i++) {
      let v = 0;
      if (i > 0 && notF(i - 1) && P[rj + i - 1]) v = 1;
      else if (i >= b) {
        const s = i - b;
        if (noEmp(s, i) && (s === 0 ? P[rm] : notF(s - 1) && P[rm + s - 1])) v = 1;
      }
      P[rj + i] = v;
    }
  }
  if (!P[k * W1 + n]) return -1;

  // S[j*W1+i]: blocks j..k-1 fit in cells i..n-1.
  S.fill(0, 0, (k + 1) * W1);
  S[k * W1 + n] = 1;
  for (let i = n - 1; i >= 0; i--) S[k * W1 + i] = notF(i) && S[k * W1 + i + 1] ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const b = clue[j]!;
    const rj = j * W1;
    const rp = (j + 1) * W1;
    for (let i = n; i >= 0; i--) {
      let v = 0;
      if (i < n && notF(i) && S[rj + i + 1]) v = 1;
      else if (i + b <= n) {
        const e = i + b;
        if (noEmp(i, e) && (e === n ? S[rp + n] : notF(e) && S[rp + e + 1])) v = 1;
      }
      S[rj + i] = v;
    }
  }

  // Cells covered by at least one globally feasible block placement.
  canF.fill(0, 0, n);
  for (let j = 0; j < k; j++) {
    const b = clue[j]!;
    const rj = j * W1;
    const rp = (j + 1) * W1;
    for (let s = 0; s + b <= n; s++) {
      const e = s + b;
      if (!noEmp(s, e)) continue;
      if (!(s === 0 ? P[rj] : notF(s - 1) && P[rj + s - 1])) continue;
      if (!(e === n ? S[rp + n] : notF(e) && S[rp + e + 1])) continue;
      for (let i = s; i < e; i++) canF[i] = 1;
    }
  }

  let changed = 0;
  for (let i = 0; i < n; i++) {
    let canE = false;
    if (notF(i)) {
      for (let j = 0; j <= k; j++) {
        if (P[j * W1 + i] && S[j * W1 + i + 1]) {
          canE = true;
          break;
        }
      }
    }
    const f = canF[i] === 1;
    if (!f && !canE) return -1;
    if (cells[i] === FIL && !f) return -1;
    if (cells[i] === EMP && !canE) return -1;
    if (cells[i] === UNK) {
      if (!canE) {
        cells[i] = FIL;
        changed++;
      } else if (!f) {
        cells[i] = EMP;
        changed++;
      }
    }
  }
  return changed;
}

// ---- puzzle -----------------------------------------------------------------
interface Puzzle {
  W: number;
  H: number;
  rows: number[][];
  cols: number[][];
}

function readPuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [W, H] = lines[0]!.split(' ').map(Number) as [number, number];
  const clue = (l: string): number[] => {
    const t = l.trim();
    return t === '' || t === '0' ? [] : t.split(' ').map(Number);
  };
  return {
    W,
    H,
    rows: lines.slice(1, 1 + H).map(clue),
    cols: lines.slice(1 + H, 1 + H + W).map(clue),
  };
}

class Solver {
  p: Puzzle;
  ctx: Ctx;
  budget: { n: number; out: boolean };
  global: { n: number; out: boolean };
  fillFirst: boolean;
  // Column feasibility: cf[x] is a flat table indexed ((j*(maxB+1))+r)*(H+1)+y.
  cf: Uint8Array[] = [];
  maxB = 0;
  fixed: Int8Array; // root-propagated grid the search must honour
  answer: Int8Array | null = null;
  levelPatterns: Int32Array = new Int32Array(128);
  maxDepth = 0;
  trail: Int32Array;
  rootUnk = -1;

  constructor(p: Puzzle, budget: { n: number; out: boolean }, global: { n: number; out: boolean }) {
    this.p = p;
    this.budget = budget;
    this.global = global;
    const maxN = Math.max(p.W, p.H);
    let maxK = 0;
    let filled2 = 0; // every filled cell counted twice: once by row, once by column
    for (const c of [...p.rows, ...p.cols]) {
      if (c.length > maxK) maxK = c.length;
      for (const b of c) filled2 += b;
    }
    this.fillFirst = filled2 >= p.W * p.H; // planted density >= 1/2
    const size = (maxK + 1) * (maxN + 1);
    this.ctx = {
      P: new Uint8Array(size),
      S: new Uint8Array(size),
      prefE: new Int32Array(maxN + 1),
      canF: new Uint8Array(maxN),
      line: new Int8Array(maxN),
      prev: new Int8Array(maxN),
    };
    this.fixed = new Int8Array(p.W * p.H);
    this.trail = new Int32Array(3 * p.W);
    for (const c of p.cols) for (const b of c) if (b > this.maxB) this.maxB = b;
    this.buildColumnFeasibility();
  }

  // cf[x][j][r][y]: a column x in state (j blocks done, open run r) before
  // row y can still be completed exactly by row H.
  buildColumnFeasibility(): void {
    const { W, H, cols } = this.p;
    const B1 = this.maxB + 1;
    const H1 = H + 1;
    for (let x = 0; x < W; x++) {
      const clue = cols[x]!;
      const k = clue.length;
      const t = new Uint8Array((k + 1) * B1 * H1);
      const at = (j: number, r: number, y: number): number => (j * B1 + r) * H1 + y;
      for (let j = 0; j <= k; j++) {
        for (let r = 0; r <= this.maxB; r++) {
          t[at(j, r, H)] = (r === 0 && j === k) || (r > 0 && j === k - 1 && r === clue[j]) ? 1 : 0;
        }
      }
      for (let y = H - 1; y >= 0; y--) {
        for (let j = 0; j <= k; j++) {
          for (let r = 0; r <= this.maxB; r++) {
            if (j < k && r > clue[j]!) continue; // unreachable state
            if (j === k && r > 0) continue;
            let ok = 0;
            // next cell FIL
            if (j < k && r < clue[j]! && t[at(j, r + 1, y + 1)]) ok = 1;
            // next cell EMP
            if (!ok) {
              if (r === 0 && t[at(j, 0, y + 1)]) ok = 1;
              else if (r > 0 && r === clue[j]! && t[at(j + 1, 0, y + 1)]) ok = 1;
            }
            t[at(j, r, y)] = ok;
          }
        }
      }
      this.cf.push(t);
    }
  }

  cfAt(x: number, j: number, r: number, y: number): number {
    return this.cf[x]![(j * (this.maxB + 1) + r) * (this.p.H + 1) + y]!;
  }

  // Propagate line solutions from the seeded lines to a fixed point.
  // Returns false on contradiction.
  propagate(g: Int8Array, seeds: number[]): boolean {
    const { W, H, rows, cols } = this.p;
    const { line, prev } = this.ctx;
    const inQ = new Uint8Array(H + W);
    const q: number[] = [];
    for (const s of seeds) {
      if (!inQ[s]) {
        inQ[s] = 1;
        q.push(s);
      }
    }
    let head = 0;
    while (head < q.length) {
      const li = q[head++]!;
      inQ[li] = 0;
      const isRow = li < H;
      const idx = isRow ? li : li - H;
      const n = isRow ? W : H;
      const clue = isRow ? rows[idx]! : cols[idx]!;
      for (let t = 0; t < n; t++) line[t] = isRow ? g[idx * W + t]! : g[t * W + idx]!;
      prev.set(line.subarray(0, n));
      const ch = lineSolve(line, n, clue, this.ctx);
      if (ch < 0) return false;
      if (ch === 0) continue;
      for (let t = 0; t < n; t++) {
        if (line[t] === prev[t]) continue;
        if (isRow) {
          g[idx * W + t] = line[t]!;
          const cl = H + t;
          if (!inQ[cl]) {
            inQ[cl] = 1;
            q.push(cl);
          }
        } else {
          g[t * W + idx] = line[t]!;
          if (!inQ[t]) {
            inQ[t] = 1;
            q.push(t);
          }
        }
      }
    }
    return true;
  }

  // Depth-first search over rows. frontierJ/frontierR: column states before
  // row y. On success this.answer holds the completed grid.
  searchRow(y: number, fJ: Int16Array, fR: Int16Array, out: Int8Array): boolean {
    const { W, H, rows, cols } = this.p;
    if (y === H) {
      this.answer = out.slice();
      return true;
    }
    const clue = rows[y]!;
    const k = clue.length;
    const gJ = fJ.slice();
    const gR = fR.slice();
    // The pattern buffer must be local to this call, exactly like the undo
    // trail below: a deeper row's generation writes into the buffer while
    // this row is suspended in it, and if this row later emits another
    // pattern, a shared buffer would copy a mix of the deeper row's partial
    // pattern and this row's stale cells into the answer. (Found in review:
    // the shared buffer silently corrupted the recorded grid of puzzles the
    // search had in fact solved, e.g. set F i003 row 23.)
    const pat = new Uint8Array(W);
    const fixedRow = y * W;
    // The undo trail must be local to this call: a deeper row's generation
    // would overwrite a shared trail while this row is suspended in it.
    const trail = new Int32Array(3 * W);
    let trailN = 0;
    const self = this;

    // Generate row y's pattern cell by cell; (t, r) is the row automaton
    // state. Returns true when the whole puzzle is solved below.
    function gen(x: number, t: number, r: number): boolean {
      if (--self.rowSteps < 0) {
        self.budget.out = true;
        return false;
      }
      if (x === W) {
        if (!((t === k && r === 0) || (t === k - 1 && r === clue[t]))) return false;
        if (self.budget.n <= 0 || self.global.n <= 0) {
          self.budget.out = self.budget.n <= 0;
          self.global.out = self.global.n <= 0;
          return false;
        }
        self.budget.n--;
        self.global.n--;
        self.levelPatterns[y]!++;
        if (y + 1 > self.maxDepth) self.maxDepth = y + 1;
        for (let i = 0; i < W; i++) out[y * W + i] = pat[i] === 1 ? FIL : EMP;
        return self.searchRow(y + 1, gJ, gR, out);
      }
      const fixedCell = self.fixed[fixedRow + x]!;
      const order = fixedCell === FIL ? [1] : fixedCell === EMP ? [0] : self.fillFirst ? [1, 0] : [0, 1];
      for (const v of order) {
        // row automaton transition
        let nt = t;
        let nr = 0;
        if (v === 1) {
          if (t >= k || r >= clue[t]!) continue;
          nt = t;
          nr = r + 1;
        } else {
          if (r === 0) {
            nt = t;
            nr = 0;
          } else if (r === clue[t]!) {
            nt = t + 1;
            nr = 0;
          } else continue;
        }
        // column automaton transition + feasibility
        const cj = gJ[x]!;
        const cr = gR[x]!;
        const cc = cols[x]!;
        const ck = cc.length;
        let nj = cj;
        let nr2 = 0;
        if (v === 1) {
          if (cj >= ck || cr >= cc[cj]!) continue;
          nj = cj;
          nr2 = cr + 1;
        } else {
          if (cr === 0) {
            nj = cj;
            nr2 = 0;
          } else if (cr === cc[cj]!) {
            nj = cj + 1;
            nr2 = 0;
          } else continue;
        }
        if (!self.cfAt(x, nj, nr2, y + 1)) continue;
        trail[trailN * 3] = x;
        trail[trailN * 3 + 1] = cj;
        trail[trailN * 3 + 2] = cr;
        trailN++;
        gJ[x] = nj;
        gR[x] = nr2;
        pat[x] = v;
        if (gen(x + 1, nt, nr)) return true;
        trailN--;
        gJ[x] = trail[trailN * 3 + 1]!;
        gR[x] = trail[trailN * 3 + 2]!;
        if (self.budget.out || self.global.out) return false;
      }
      return false;
    }
    return gen(0, 0, 0);
  }


  // Cell DFS with seeded propagation (stage for large puzzles). Branches on
  // the unknown cell in the row with the fewest unknowns. Deterministic node
  // cap, never the clock.
  cellBudget = { n: 0 };
  cellUsed = 0;
  // Generation-step budget for the row DFS: counting emitted patterns alone
  // does not bound the work, since the generator can thrash inside one row.
  rowSteps = 6000000;
  cellSolve(cap: number): Int8Array | null {
    const { W, H } = this.p;
    this.cellBudget.n = cap;
    const g0 = this.fixed;
    const self = this;
    function dfs(g: Int8Array): Int8Array | null {
      // find branching cell: unknown cell in the row with fewest unknowns
      let bestI = -1, bestScore = Infinity;
      for (let y = 0; y < H; y++) {
        let rowUnk = 0;
        for (let x = 0; x < W; x++) if (g[y * W + x] === UNK) rowUnk++;
        if (rowUnk === 0) continue;
        if (rowUnk < bestScore) {
          for (let x = 0; x < W; x++) if (g[y * W + x] === UNK) { bestI = y * W + x; break; }
          bestScore = rowUnk;
          if (rowUnk === 1) break;
        }
      }
      if (bestI < 0) return g;
      if (self.cellBudget.n <= 0) return null;
      self.cellBudget.n--;
      const y = Math.floor(bestI / W), x = bestI % W;
      const order = self.fillFirst ? [FIL, EMP] : [EMP, FIL];
      for (const v of order) {
        const g2 = g.slice();
        g2[bestI] = v;
        if (self.propagate(g2, [y, H + x])) {
          const r = dfs(g2);
          if (r) return r;
          if (self.cellBudget.n <= 0) return null;
        }
      }
      return null;
    }
    return dfs(g0.slice());
  }

  solve(): Int8Array {
    const { W, H } = this.p;
    const g = new Int8Array(W * H);
    const seeds: number[] = [];
    for (let i = 0; i < H + W; i++) seeds.push(i);
    if (!this.propagate(g, seeds)) return g; // cannot happen for a drawn puzzle
    let u = 0;
    for (const v of g) if (v === UNK) u++;
    this.rootUnk = u;
    this.fixed = g;
    if (u === 0) return g;
    if (u > 200) {
      const cap = Math.max(400, Math.min(3000, Math.floor(2400000 / (W * H))));
      const solved = this.cellSolve(cap);
      this.cellUsed = cap - this.cellBudget.n;
      if (solved) return solved;
      // Row DFS has never cracked a big puzzle; give it only a small budget
      // (emissions and generation steps alike).
      if (this.budget.n > BIG_ROW_PATTERNS) this.budget.n = BIG_ROW_PATTERNS;
      this.rowSteps = 2000000;
    }
    const out = g.slice();
    const fJ = new Int16Array(W);
    const fR = new Int16Array(W);
    // Honour root-fixed cells in the initial column frontier by replaying
    // the fixed cells above each row is not possible row-by-row; instead the
    // frontier starts empty and gen() checks fixed cells directly. But the
    // frontier must reflect fixed cells of rows already passed: they are
    // exactly the pattern cells chosen (gen forces pattern == fixed), so
    // starting from (0,0) and applying chosen cells is exact.
    if (this.searchRow(0, fJ, fR, out)) return this.answer!;
    // Fallback: the propagated partial grid (unknowns written '.').
    return g;
  }
}

// ---- main -------------------------------------------------------------------
// Per-instance isolation: a malformed instance (missing/short puzzle.txt,
// out-of-range header) must never take down the whole run. On any failure we
// still answer with a well-formed all-empty grid when the dimensions are
// known and sane, so the instance counts as answered (0 points) instead of
// leaving every later instance unanswered too. Valid inputs never reach the
// fallback: the generator's format is fixed and readPuzzle handles it above.
const globalBudget = { n: PATTERNS_GLOBAL, out: false };
for (const id of readdirSync(I).sort()) {
  let W = 0;
  let H = 0;
  let grid: Int8Array | null = null;
  try {
    const text = readFileSync(join(I, id, 'puzzle.txt'), 'utf8');
    const head = text.trim().split('\n')[0]!.split(' ').map(Number);
    if (head.length >= 2) {
      W = head[0]!;
      H = head[1]!;
    }
    const p = readPuzzle(text);
    if (
      p.W >= 1 && p.W <= 200 && p.H >= 1 && p.H <= 200 &&
      p.rows.length === p.H && p.cols.length === p.W
    ) {
      W = p.W;
      H = p.H;
      const per = { n: PATTERNS_PER_PUZZLE, out: false };
      const solver = new Solver(p, per, globalBudget);
      grid = solver.solve();
    }
  } catch {
    grid = null; // fall through to the well-formed fallback below
  }
  if (!grid) {
    if (!(W >= 1 && W <= 200 && H >= 1 && H <= 200)) continue; // no sane size known
    grid = new Int8Array(W * H); // UNK everywhere, written as '.'
  }
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += grid[y * W + x] === FIL ? '#' : '.';
    lines.push(s);
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), lines.join('\n') + '\n');
}
