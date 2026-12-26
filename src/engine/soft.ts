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

/** Nodes made ready for binding: neighbours, and which links are worth testing where. */
export interface NodeIndex {
  /** links that can be nearest to a point of this small cell */
  near(x: number, y: number, z: number): Uint16Array;
  /** squared distance to a link */
  dist(e: number, x: number, y: number, z: number): number;
  /** both ends of a link and everything next to them */
  cand: Uint16Array[];
  pos: Float32Array;
}

export function indexNodes(set: NodeSet): NodeIndex {
  const N = set.pos.length / 3, X = set.pos, L = set.link, links = L.length / 2;
  const nb: number[][] = Array.from({ length: N }, () => []);
  let mean = 0;
  for (let e = 0; e < links; e++) {
    const a = L[e * 2], b = L[e * 2 + 1];
    nb[a].push(b);
    nb[b].push(a);
    mean += Math.hypot(X[a * 3] - X[b * 3], X[a * 3 + 1] - X[b * 3 + 1], X[a * 3 + 2] - X[b * 3 + 2]);
  }
  mean = links ? mean / links : 0.01;
  // a node without neighbours counts as a link to itself
  const ends: number[] = Array.from(L);
  for (let i = 0; i < N; i++) if (!nb[i].length) ends.push(i, i);
  const n = ends.length / 2;
  const cand: Uint16Array[] = [];
  for (let e = 0; e < n; e++) cand.push(Uint16Array.from(new Set([ends[e * 2], ends[e * 2 + 1], ...nb[ends[e * 2]], ...nb[ends[e * 2 + 1]]])));
  const dist = (e: number, x: number, y: number, z: number) => {
    const a = ends[e * 2] * 3, b = ends[e * 2 + 1] * 3;
    const ax = X[a], ay = X[a + 1], az = X[a + 2], bx = X[b] - ax, by = X[b + 1] - ay, bz = X[b + 2] - az;
    const px = x - ax, py = y - ay, pz = z - az;
    let t = (px * bx + py * by + pz * bz) / (bx * bx + by * by + bz * bz || 1);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - bx * t, dy = py - by * t, dz = pz - bz * t;
    return dx * dx + dy * dy + dz * dz;
  };
  // Two sizes of cells. A link is kept for a cell when it is the nearest one for at least one point in it.
  const all = Uint16Array.from({ length: n }, (_, i) => i);
  const level = (g: number, from: (x: number, y: number, z: number) => Uint16Array) => {
    const cells = new Map<string, Uint16Array>(), diag = g * Math.sqrt(3);
    return (px: number, py: number, pz: number) => {
      const i = Math.floor(px / g), j = Math.floor(py / g), k = Math.floor(pz / g), key = `${i},${j},${k}`;
      let c = cells.get(key);
      if (!c) {
        const x = (i + 0.5) * g, y = (j + 0.5) * g, z = (k + 0.5) * g, src = from(x, y, z);
        const d = new Float64Array(src.length);
        let m = Infinity;
        for (let q = 0; q < src.length; q++) {
          d[q] = Math.sqrt(dist(src[q], x, y, z));
          if (d[q] < m) m = d[q];
        }
        c = src.filter((_, q) => d[q] <= m + diag);
        cells.set(key, c);
      }
      return c;
    };
  };
  const g = Math.max(0.003, mean * 0.6);
  // the small cells lie inside the large ones, so nothing is lost on the way down
  const wide = n > 200 ? level(g * 6, () => all) : () => all;
  return { near: level(g, wide), dist, cand, pos: X };
}

/** For vertices at `p` (world rest positions, three per vertex) find nodes and weights. */
export function bindVertices(p: ArrayLike<number>, set: NodeSet | NodeIndex): Binding {
  const n = p.length / 3, idx = new Uint16Array(n * M), w = new Uint8Array(n * M);
  if (n === 0 || set.pos.length === 0) return { idx, w };
  const { near, dist, cand, pos: X } = 'near' in set ? set : indexNodes(set);
  const bi = new Int32Array(M + 1), bd = new Float64Array(M + 1), f = new Float64Array(M);
  for (let v = 0; v < n; v++) {
    const x = p[v * 3], y = p[v * 3 + 1], z = p[v * 3 + 2];
    const c = near(x, y, z);
    let e = c[0], m = Infinity;
    for (let q = 0; q < c.length; q++) {
      const d = dist(c[q], x, y, z);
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
