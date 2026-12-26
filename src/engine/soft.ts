// Ties the surface of a soft structure to the nodes of the baked muscle simulation.
//
// A node carries an affine motion (rest to posed). A vertex follows the four nodes nearest to it along the
// tissue: first the closest link between two neighbouring nodes is found, then the best four of those two
// nodes and their neighbours. Going through the links keeps a tendon from picking up the one beside it.
// No dependency on three.js, so the same code runs in the page, in tests and in the bake checks.

export interface NodeSet {
  /** rest positions, three per node (world space, metres) */
  pos: Float32Array;
  /** pairs of neighbouring nodes */
  link: Uint16Array;
}

export interface Binding {
  /** four node numbers per vertex */
  idx: Uint16Array;
  /** four weights per vertex, 255 in total */
  w: Uint8Array;
}

const M = 4;

/** For vertices at `p` (world rest positions, three per vertex) find nodes and weights. */
export function bindVertices(p: ArrayLike<number>, set: NodeSet): Binding {
  const n = p.length / 3, N = set.pos.length / 3, X = set.pos;
  const idx = new Uint16Array(n * M), w = new Uint8Array(n * M);
  if (N === 0 || n === 0) return { idx, w };
  const links = set.link.length / 2;
  const nb: number[][] = Array.from({ length: N }, () => []);
  let mean = 0;
  for (let e = 0; e < links; e++) {
    const a = set.link[e * 2], b = set.link[e * 2 + 1];
    nb[a].push(b);
    nb[b].push(a);
    mean += Math.hypot(X[a * 3] - X[b * 3], X[a * 3 + 1] - X[b * 3 + 1], X[a * 3 + 2] - X[b * 3 + 2]);
  }
  mean = links ? mean / links : 0.01;
  // candidate nodes of a link: both ends and everything next to them
  const cand: Uint16Array[] = [];
  for (let e = 0; e < Math.max(1, links); e++) {
    const s = new Set<number>();
    if (links) {
      for (const q of [set.link[e * 2], set.link[e * 2 + 1]]) {
        s.add(q);
        for (const r of nb[q]) s.add(r);
      }
    } else for (let i = 0; i < N; i++) s.add(i);
    cand.push(Uint16Array.from(s));
  }
  const seg2 = (e: number, x: number, y: number, z: number) => {
    if (!links) return 0;
    const a = set.link[e * 2] * 3, b = set.link[e * 2 + 1] * 3;
    const ax = X[a], ay = X[a + 1], az = X[a + 2], bx = X[b] - ax, by = X[b + 1] - ay, bz = X[b + 2] - az;
    const px = x - ax, py = y - ay, pz = z - az;
    let t = (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz || 1);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t;
    return dx * dx + dy * dy + dz * dz;
  };
  // links worth testing per cell of a grid: no vertex of the cell can have its nearest link elsewhere
  const g = Math.max(0.003, mean * 0.6), diag = g * Math.sqrt(3);
  const cells = new Map<string, Uint16Array>();
  const cell = (i: number, j: number, k: number) => {
    const key = `${i},${j},${k}`;
    let c = cells.get(key);
    if (!c) {
      const x = (i + 0.5) * g, y = (j + 0.5) * g, z = (k + 0.5) * g;
      const d = new Float64Array(Math.max(1, links));
      let m = Infinity;
      for (let e = 0; e < d.length; e++) {
        d[e] = Math.sqrt(seg2(e, x, y, z));
        if (d[e] < m) m = d[e];
      }
      const l: number[] = [];
      for (let e = 0; e < d.length; e++) if (d[e] <= m + diag) l.push(e);
      c = Uint16Array.from(l);
      cells.set(key, c);
    }
    return c;
  };
  const bi = new Int32Array(M + 1), bd = new Float64Array(M + 1), f = new Float64Array(M);
  for (let v = 0; v < n; v++) {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    const c = cell(Math.floor(x / g), Math.floor(y / g), Math.floor(z / g));
    let e = c[0], m = Infinity;
    for (let q = 0; q < c.length; q++) {
      const d = seg2(c[q], x, y, z);
      if (d < m) {
        m = d;
        e = c[q];
      }
    }
    // the five nearest candidates; the fifth sets the distance at which influence ends
    let cnt = 0;
    for (const a of cand[e]) {
      const d = Math.hypot(X[a * 3] - x, X[a * 3 + 1] - y, X[a * 3 + 2] - z);
      let k = cnt < M + 1 ? cnt++ : d < bd[M] ? M : -1;
      if (k < 0) continue;
      while (k > 0 && bd[k - 1] > d) {
        bd[k] = bd[k - 1];
        bi[k] = bi[k - 1];
        k--;
      }
      bd[k] = d;
      bi[k] = a;
    }
    const used = Math.min(M, cnt);
    const reach = cnt > M ? bd[M] : bd[used - 1] * 1.6 + 1e-6;
    let s = 0;
    for (let k = 0; k < used; k++) {
      const q = Math.max(0, 1 - bd[k] / reach);
      f[k] = q * q + 1e-6;
      s += f[k];
    }
    let left = 255;
    for (let k = used - 1; k > 0; k--) {
      const q = Math.round((f[k] / s) * 255);
      idx[v * M + k] = bi[k];
      w[v * M + k] = q;
      left -= q;
    }
    idx[v * M] = bi[0];
    w[v * M] = Math.max(0, left);
  }
  return { idx, w };
}

/** Moves points (and normals) with their nodes. `mat` holds twelve numbers per node, rest to posed, row order. */
export function skinPoints(p: ArrayLike<number>, nrm: ArrayLike<number> | null, b: Binding, mat: ArrayLike<number>, out: Float32Array, outN: Float32Array | null) {
  const n = p.length / 3, m = new Float64Array(12);
  for (let v = 0; v < n; v++) {
    m.fill(0);
    for (let k = 0; k < M; k++) {
      const w = b.w[v * M + k] / 255;
      if (!w) continue;
      const o = b.idx[v * M + k] * 12;
      for (let q = 0; q < 12; q++) m[q] += w * mat[o + q];
    }
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    out[v * 3] = m[0] * x + m[1] * y + m[2] * z + m[3];
    out[v * 3 + 1] = m[4] * x + m[5] * y + m[6] * z + m[7];
    out[v * 3 + 2] = m[8] * x + m[9] * y + m[10] * z + m[11];
    if (nrm && outN) {
      // normals turn with the cofactor matrix
      const a = m[5] * m[10] - m[6] * m[9], c = m[6] * m[8] - m[4] * m[10], d = m[4] * m[9] - m[5] * m[8];
      const e = m[2] * m[9] - m[1] * m[10], f = m[0] * m[10] - m[2] * m[8], g = m[1] * m[8] - m[0] * m[9];
      const h = m[1] * m[6] - m[2] * m[5], i = m[2] * m[4] - m[0] * m[6], j = m[0] * m[5] - m[1] * m[4];
      const nx = nrm[v * 3], ny = nrm[v * 3 + 1], nz = nrm[v * 3 + 2];
      const X = a * nx + c * ny + d * nz, Y = e * nx + f * ny + g * nz, Z = h * nx + i * ny + j * nz, l = Math.hypot(X, Y, Z) || 1;
      outN[v * 3] = X / l;
      outN[v * 3 + 1] = Y / l;
      outN[v * 3 + 2] = Z / l;
    }
  }
}
