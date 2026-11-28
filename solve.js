// A fast drop-in for makefun-diff 1.0.0.
//
// The rule, as makefun-diff's own header states it: split both texts into
// lines, keep the common prefix and then the common suffix, run Myers's
// greedy search over the middle (the deletion wins every tie, no edge
// diagonal is pruned, every run of equal lines is followed as far as it
// goes), then render the patch with 3 lines of context and hunks merged
// across gaps of at most 6 kept lines.
//
// The speed comes from three changes against the reference program:
//   1. lines are interned to small integers once, so every comparison
//      inside the search is one integer equality, not a string equality;
//   2. the search keeps only the furthest-x value per diagonal (the
//      classic V array) in flat Int32Arrays, instead of a heap of linked
//      path objects the collector must chase and rebuild;
//   3. the edit script is rebuilt by walking those V arrays backwards.
//      The walk replays the reference's choices exactly (same guards,
//      same tie-break), so the script it rebuilds is the reference's
//      script, byte for byte.

/** The patch's first word. */
export const FORMAT = 'makefun-diff/1';

/** The kept lines a hunk shows before and after each change run. */
export const CONTEXT = 3;

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** A text's lines, each with its "\n" (the last one without, when the text does not end in one). */
function tokenize(text) {
  const lines = [];
  let start = 0;
  for (;;) {
    const nl = text.indexOf('\n', start);
    if (nl === -1) {
      if (start < text.length) lines.push(text.slice(start));
      break;
    }
    lines.push(text.slice(start, nl + 1));
    start = nl + 1;
  }
  return lines;
}

/**
 * The edit script of A[0..N) into B[0..M) as runs [kind, count], kind
 * 0 kept, 1 deleted, 2 inserted. The search is Myers's greedy search
 * with the reference's rule: from diagonal k at d edits, the move is
 * the deletion from k - 1 when it reaches at least as far into the old
 * text as the insertion from k + 1 (the deletion wins ties), and a move
 * past the end of either text is no candidate at all.
 */
function searchRuns(A, B, N, M) {
  if (N === 0 && M === 0) return [];
  // Vs[d] is the furthest x reached on each diagonal k of d edits,
  // stored at index (k + d) / 2 (k runs from -d to d in steps of 2, so
  // there are d + 1 diagonals); -1 means the diagonal holds no path.
  const Vs = [];
  let x = 0;
  while (x < N && x < M && A[x] === B[x]) x++;
  const v0 = new Int32Array(1);
  v0[0] = x;
  Vs.push(v0);
  if (x === N && x === M) return x > 0 ? [[KEEP, x]] : [];

  let D = 0;
  let kEnd = 0;
  let found = false;
  for (let d = 1; d <= N + M && !found; d++) {
    const prev = Vs[d - 1];
    const cur = new Int32Array(d + 1);
    cur.fill(-1);
    for (let k = -d, j = 0; k <= d; k += 2, j++) {
      // The deletion's source is diagonal k - 1 at index j - 1 of
      // prev, the insertion's diagonal k + 1 at index j of prev.
      const delX = j >= 1 ? prev[j - 1] : -1;
      const insX = j <= d - 1 ? prev[j] : -1;
      const canDel = delX !== -1 && delX < N;
      const canIns = insX !== -1 && insX - k - 1 < M;
      if (!canDel && !canIns) continue;
      let nx;
      if (canDel && (!canIns || delX + 1 >= insX)) nx = delX + 1;
      else nx = insX;
      let ny = nx - k;
      while (nx < N && ny < M && A[nx] === B[ny]) {
        nx++;
        ny++;
      }
      cur[j] = nx;
      if (nx === N && ny === M) {
        D = d;
        kEnd = k;
        found = true;
        break;
      }
    }
    Vs.push(cur);
  }

  // Walk the V arrays backwards from (D, kEnd), replaying the forward
  // choice at each step, and record each step's snake and move.
  const rev = [];
  let k = kEnd;
  x = Vs[D][(kEnd + D) / 2];
  for (let d = D; d >= 1; d--) {
    const prev = Vs[d - 1];
    const j = (k + d) / 2;
    const delX = j >= 1 ? prev[j - 1] : -1;
    const insX = j <= d - 1 ? prev[j] : -1;
    const canDel = delX !== -1 && delX < N;
    const canIns = insX !== -1 && insX - k - 1 < M;
    if (canDel && (!canIns || delX + 1 >= insX)) {
      rev.push(x - (delX + 1), DEL);
      x = delX;
      k = k - 1;
    } else {
      rev.push(x - insX, INS);
      x = insX;
      k = k + 1;
    }
  }

  // Forward order: the d = 0 snake (x is Vs[0][0] now), then for each
  // d from 1 to D, its move and the snake that follows it. Runs of one
  // kind merge, as the reference's path components do.
  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun[0] === kind) lastRun[1] += count;
    else runs.push([kind, count]);
  };
  pushRun(KEEP, x);
  for (let i = rev.length - 2; i >= 0; i -= 2) {
    pushRun(rev[i + 1], 1);
    pushRun(KEEP, rev[i]);
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function writeLine(op, line) {
  return line.endsWith('\n') ? op + line : op + line + '\n%\n';
}

/**
 * The patch of the runs over the full line arrays a (n lines) and
 * b (m lines): the header, then each hunk with its change runs (all
 * deletions before all insertions) and up to CONTEXT kept lines around
 * them. Change runs at most 2 * CONTEXT kept lines apart share a hunk.
 */
function renderPatch(a, b, n, m, runs) {
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const run of runs) {
    const kind = run[0];
    const count = run[1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DEL) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`${FORMAT} old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(writeLine('=', a[at]));
      for (let i = 0; i < c.dels; i++) out.push(writeLine('-', a[c.o + i]));
      for (let i = 0; i < c.ins; i++) out.push(writeLine('+', b[c.p + i]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(writeLine('=', a[at]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input { old, new }, two strings. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const a = tokenize(input.old);
  const b = tokenize(input.new);
  const n = a.length;
  const m = b.length;

  // Intern every distinct line to one integer id, so the search below
  // compares integers and the prefix/suffix walk does too.
  const ids = new Map();
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  let next = 0;
  for (let i = 0; i < n; i++) {
    const line = a[i];
    let id = ids.get(line);
    if (id === undefined) {
      id = next++;
      ids.set(line, id);
    }
    A[i] = id;
  }
  for (let j = 0; j < m; j++) {
    const line = b[j];
    let id = ids.get(line);
    if (id === undefined) {
      id = next++;
      ids.set(line, id);
    }
    B[j] = id;
  }

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  const pushRun = (kind, count) => {
    if (count <= 0) return;
    const lastRun = runs[runs.length - 1];
    if (lastRun !== undefined && lastRun[0] === kind) lastRun[1] += count;
    else runs.push([kind, count]);
  };
  pushRun(KEEP, prefix);
  const mid = searchRuns(
    A.subarray(prefix, n - suffix),
    B.subarray(prefix, m - suffix),
    n - prefix - suffix,
    m - prefix - suffix,
  );
  for (const r of mid) pushRun(r[0], r[1]);
  pushRun(KEEP, suffix);

  return renderPatch(a, b, n, m, runs);
}
