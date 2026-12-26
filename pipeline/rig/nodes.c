// Turns the surface of one muscle (or a group that shares a tendon) into a cloud of linked nodes.
//
//   nodes in.bin out.bin
//
// The body is filled with small voxels, nodes are spread through it with a spacing that follows the local
// thickness, and two nodes are linked when their cells touch. Links therefore follow the tissue: two tendons
// that run side by side stay separate. Bones and painted attachment areas arrive as points that carry the
// segment they belong to; a node whose cell touches one of them is fixed there.
#include "rig.h"

typedef struct { float x[3]; int a, b; float w, u, tol; int cl; } Anchor;

static int nx, ny, nz;
static float lo[3], vx;
static uint8_t *occ; // 1: surface, 2: surface of the fleshy part
static inline size_t at(int i, int j, int k) { return ((size_t)k * ny + j) * nx + i; }
typedef struct { const uint8_t *tend; const uint32_t *T; } MarkCtx;
static void mark(const float *p, int tri, void *u) {
  MarkCtx *c = u;
  int i = (p[0] - lo[0]) / vx, j = (p[1] - lo[1]) / vx, k = (p[2] - lo[2]) / vx;
  occ[at(i, j, k)] |= c->tend[c->T[tri * 3]] ? 1 : 3;
}

int main(int argc, char **argv) {
  if (argc < 3) return 1;
  FILE *f = fo(argv[1], "rb");
  vx = rdf(f);
  float hs = rdf(f), hmin = rdf(f), hmax = rdf(f);
  int nv = rdi(f), nt = rdi(f);
  float *P = rdn(f, nv * 12ull); uint32_t *T = rdn(f, nt * 12ull); uint8_t *tend = rdn(f, nv);
  int nA = rdi(f); Anchor *A = rdn(f, nA * sizeof(Anchor));
  fclose(f);
  float hi[3] = {-1e9, -1e9, -1e9}; lo[0] = lo[1] = lo[2] = 1e9;
  for (int i = 0; i < nv; i++) for (int c = 0; c < 3; c++) { float x = P[i * 3 + c]; if (x < lo[c]) lo[c] = x; if (x > hi[c]) hi[c] = x; }
  for (;;) {
    double n = 1;
    for (int c = 0; c < 3; c++) n *= (hi[c] - lo[c]) / vx + 5;
    if (n < 6e7) break;
    vx *= 1.1f;
  }
  for (int c = 0; c < 3; c++) lo[c] -= 2 * vx;
  nx = (hi[0] - lo[0]) / vx + 3; ny = (hi[1] - lo[1]) / vx + 3; nz = (hi[2] - lo[2]) / vx + 3;
  size_t N = (size_t)nx * ny * nz;
  occ = calloc(N, 1);
  MarkCtx mc = {tend, T};
  for (int t = 0; t < nt; t++) sample_tri(P + 3 * T[t * 3], P + 3 * T[t * 3 + 1], P + 3 * T[t * 3 + 2], vx * 0.6f, t, mark, &mc);
  // fill: everything the outside cannot reach
  const long st[6] = {1, -1, nx, -nx, (long)nx * ny, -(long)nx * ny};
  uint32_t *Q = malloc(N * 4); size_t qh = 0, qt = 0;
  uint8_t *out = calloc(N, 1);
  Q[qt++] = 0; out[0] = 1;
  while (qh < qt) {
    uint32_t q = Q[qh++]; int i = q % nx, j = (q / nx) % ny, k = q / ((size_t)nx * ny);
    for (int s = 0; s < 6; s++) {
      if ((s == 0 && i == nx - 1) || (s == 1 && i == 0) || (s == 2 && j == ny - 1) || (s == 3 && j == 0) || (s == 4 && k == nz - 1) || (s == 5 && k == 0)) continue;
      size_t p = q + st[s];
      if (!out[p] && !occ[p]) { out[p] = 1; Q[qt++] = p; }
    }
  }
  // tendon label: surface voxels first, then inward
  uint8_t *lab = calloc(N, 1); // 1 muscle, 2 tendon
  qh = qt = 0;
  for (size_t q = 0; q < N; q++) if (occ[q]) { lab[q] = occ[q] & 2 ? 1 : 2; Q[qt++] = q; }
  size_t nsurf = qt;
  while (qh < qt) { uint32_t q = Q[qh++]; for (int s = 0; s < 6; s++) { size_t p = q + st[s]; if (!out[p] && !lab[p]) { lab[p] = lab[q]; Q[qt++] = p; } } }
  size_t nvox = qt; // Q lists the voxels of the body
  uint32_t *vox = malloc(nvox * 4); memcpy(vox, Q, nvox * 4);
  for (size_t q = 0; q < N; q++) out[q] = !lab[q];
  float *d2 = edt3(out, nx, ny, nz);
  // local thickness: the biggest ball inside the body that covers a voxel
  float *thk = calloc(N, 4);
  {
    int mr = 0;
    // squared distances are whole numbers; the small offset keeps the root of a square from falling just below it
    #define IR(q) ((int)(sqrtf(d2[q]) + 0.01f))
    for (size_t i = 0; i < nvox; i++) { int r = IR(vox[i]); if (r > mr) mr = r; }
    size_t *cnt = calloc(mr + 3, sizeof(size_t)); uint32_t *ord = malloc(nvox * 4);
    for (size_t i = 0; i < nvox; i++) cnt[mr - IR(vox[i]) + 1]++;
    for (int r = 0; r <= mr; r++) cnt[r + 1] += cnt[r];
    for (size_t i = 0; i < nvox; i++) ord[cnt[mr - IR(vox[i])]++] = vox[i];
    for (size_t q = 0; q < nvox; q++) {
      uint32_t p = ord[q]; float r = sqrtf(d2[p]);
      if (thk[p] >= 2 * r * 0.93f) continue;
      int i = p % nx, j = (p / nx) % ny, k = p / ((size_t)nx * ny), R = (int)r; float r2 = r * r;
      for (int c = -R; c <= R; c++) for (int b = -R; b <= R; b++) for (int a = -R; a <= R; a++) {
        if (a * a + b * b + c * c > r2) continue;
        int x = i + a, y = j + b, z = k + c;
        if (x < 0 || y < 0 || z < 0 || x >= nx || y >= ny || z >= nz) continue;
        size_t s = at(x, y, z); if (lab[s] && thk[s] < 2 * r) thk[s] = 2 * r;
      }
    }
    free(cnt); free(ord);
  }
  // spacing wanted at each voxel
  float *hh = malloc(N * 4);
  for (size_t i = 0; i < nvox; i++) { uint32_t q = vox[i]; hh[q] = clampf(hs * thk[q] * vx, hmin, hmax); }
  // 26 neighbours
  long nb[26]; float nd[26]; int ni[26][3]; int nn = 0;
  for (int c = -1; c <= 1; c++) for (int b = -1; b <= 1; b++) for (int a = -1; a <= 1; a++) if (a || b || c) { nb[nn] = ((long)c * ny + b) * nx + a; nd[nn] = sqrtf(a * a + b * b + c * c) * vx; ni[nn][0] = a; ni[nn][1] = b; ni[nn][2] = c; nn++; }
  // spread nodes
  float *D = malloc(N * 4); int32_t *own = malloc(N * 4);
  for (size_t q = 0; q < N; q++) { D[q] = 1e9; own[q] = -1; }
  uint32_t *perm = malloc(nvox * 4); memcpy(perm, vox, nvox * 4);
  for (size_t i = nvox - 1; i > 0; i--) { size_t j = rnd() % (i + 1); uint32_t t = perm[i]; perm[i] = perm[j]; perm[j] = t; }
  uint32_t *seed = NULL; int ns = 0, cs = 0; Heap H = {0};
  for (size_t i = 0; i < nvox; i++) {
    uint32_t q = perm[i]; if (D[q] < 0.86f) continue;
    if (ns == cs) { cs = cs ? cs * 2 : 256; seed = realloc(seed, cs * 4); }
    seed[ns++] = q;
    H.n = 0; D[q] = 0; hpush(&H, 0, q, 0);
    while (H.n) { HItem t = hpop(&H); if (t.d > D[t.v]) continue; for (int s = 0; s < 26; s++) { size_t p = t.v + nb[s]; if (!lab[p]) continue; float e = t.d + nd[s] / (0.5f * (hh[t.v] + hh[p])); if (e < 0.86f && e < D[p]) { D[p] = e; hpush(&H, e, p, 0); } } }
  }
  f3 *X = malloc(ns * sizeof(f3)); double *acc = malloc(ns * 5 * 8); float *best = malloc(ns * 4);
  for (int it = 0; it < 7; it++) {
    for (size_t i = 0; i < nvox; i++) { D[vox[i]] = 1e9; own[vox[i]] = -1; }
    H.n = 0;
    for (int s = 0; s < ns; s++) { D[seed[s]] = 0; own[seed[s]] = s; hpush(&H, 0, seed[s], s); }
    while (H.n) { HItem t = hpop(&H); if (t.d > D[t.v]) continue; for (int s = 0; s < 26; s++) { size_t p = t.v + nb[s]; if (!lab[p]) continue; float e = t.d + nd[s] / (0.5f * (hh[t.v] + hh[p])); if (e < D[p]) { D[p] = e; own[p] = t.o; hpush(&H, e, p, t.o); } } }
    memset(acc, 0, ns * 5 * 8);
    for (size_t i = 0; i < nvox; i++) { uint32_t q = vox[i]; int o = own[q]; if (o < 0) continue; double w = 1 / (hh[q] * hh[q] * hh[q]); acc[o * 5] += w * (q % nx); acc[o * 5 + 1] += w * ((q / nx) % ny); acc[o * 5 + 2] += w * (q / ((size_t)nx * ny)); acc[o * 5 + 3] += w; acc[o * 5 + 4] += 1; }
    for (int s = 0; s < ns; s++) { best[s] = 1e9; for (int c = 0; c < 3; c++) X[s][c] = acc[s * 5 + c] / acc[s * 5 + 3]; }
    if (it < 6) for (size_t i = 0; i < nvox; i++) { uint32_t q = vox[i]; int o = own[q]; if (o < 0) continue; float a = (q % nx) - X[o][0], b = ((q / nx) % ny) - X[o][1], c = (q / ((size_t)nx * ny)) - X[o][2], e = a * a + b * b + c * c; if (e < best[o]) { best[o] = e; seed[o] = q; } }
  }
  // links between touching cells
  typedef struct { int a, b; float w; } Ed; Ed *E = NULL; size_t ne = 0, ce = 0;
  {
    size_t hc = 1; while (hc < (size_t)ns * 64) hc <<= 1;
    int64_t *key = malloc(hc * 8); float *val = calloc(hc, 4); for (size_t i = 0; i < hc; i++) key[i] = -1;
    for (size_t i = 0; i < nvox; i++) { uint32_t q = vox[i]; int a = own[q]; for (int s = 0; s < 6; s += 2) { size_t p = q + st[s]; if (!lab[p]) continue; int b = own[p]; if (b == a || a < 0 || b < 0) continue; int x = a < b ? a : b, y = a < b ? b : a; int64_t kk = (int64_t)x * ns + y; size_t h = (kk * 11400714819323198485ull) & (hc - 1); while (key[h] != -1 && key[h] != kk) h = (h + 1) & (hc - 1); key[h] = kk; val[h] += 1; } }
    for (size_t i = 0; i < hc; i++) if (key[i] >= 0) { if (ne == ce) { ce = ce ? ce * 2 : 1024; E = realloc(E, ce * sizeof(Ed)); } E[ne++] = (Ed){(int)(key[i] / ns), (int)(key[i] % ns), val[i] * vx * vx}; }
    free(key); free(val);
  }
  for (int s = 0; s < ns; s++) for (int c = 0; c < 3; c++) X[s][c] = lo[c] + (X[s][c] + 0.5f) * vx;
  // per node: volume, tendon share, half thickness, shape of its surroundings, outward normal
  float *vol = calloc(ns, 4), *tf = calloc(ns, 4), *half = calloc(ns, 4), *off = calloc(ns, 4), *two = calloc(ns, 4); f3 *Nn = calloc(ns, sizeof(f3)), *Nx = calloc(ns, sizeof(f3)); float *flat = calloc(ns, 4), *bd = calloc(ns, 4);
  double *cov = calloc(ns * 6, 8);
  for (size_t i = 0; i < nvox; i++) {
    uint32_t q = vox[i]; int o = own[q]; if (o < 0) continue;
    int a[3] = {q % nx, (q / nx) % ny, q / ((size_t)nx * ny)}; float p[3];
    for (int c = 0; c < 3; c++) p[c] = lo[c] + (a[c] + 0.5f) * vx - X[o][c];
    vol[o] += 1; tf[o] += lab[q] == 2; half[o] += thk[q] * 0.5f * vx;
    cov[o * 6] += p[0] * p[0]; cov[o * 6 + 1] += p[0] * p[1]; cov[o * 6 + 2] += p[0] * p[2]; cov[o * 6 + 3] += p[1] * p[1]; cov[o * 6 + 4] += p[1] * p[2]; cov[o * 6 + 5] += p[2] * p[2];
    for (int s = 0; s < 6; s++) if (!lab[q + st[s]]) { Nn[o][s / 2] += s & 1 ? -1 : 1; bd[o] += 1; }
  }
  // the thin direction: surroundings of a node (its cell and the cells next to it)
  double *cv2 = malloc(ns * 6 * 8);
  for (int s = 0; s < ns; s++) for (int c = 0; c < 6; c++) cv2[s * 6 + c] = cov[s * 6 + c];
  for (size_t e = 0; e < ne; e++) for (int s = 0; s < 2; s++) {
    int a = s ? E[e].b : E[e].a, b = s ? E[e].a : E[e].b; float d[3]; sub3(X[b], X[a], d); double v = vol[b];
    const double *c = cov + b * 6; double *o = cv2 + a * 6;
    o[0] += c[0] + v * d[0] * d[0]; o[1] += c[1] + v * d[0] * d[1]; o[2] += c[2] + v * d[0] * d[2]; o[3] += c[3] + v * d[1] * d[1]; o[4] += c[4] + v * d[1] * d[2]; o[5] += c[5] + v * d[2] * d[2];
  }
  for (int s = 0; s < ns; s++) {
    double w[3]; float V[9]; eig3(cv2 + s * 6, w, V);
    memcpy(Nx[s], V + 6, 12); flat[s] = w[1] > 0 ? sqrt(fmax(0, w[2]) / w[1]) : 1;
    tf[s] /= vol[s]; half[s] /= vol[s];
    float l = norm3(Nn[s]); two[s] = bd[s] > 0 ? 1 - l / bd[s] : 0; // 0: one open side, towards 1: open on both sides
    int i = (X[s][0] - lo[0]) / vx, j = (X[s][1] - lo[1]) / vx, k = (X[s][2] - lo[2]) / vx; off[s] = sqrtf(d2[at(i, j, k)]) * vx;
    vol[s] *= vx * vx * vx;
  }
  // anchors: nearest anchor point to any voxel of the cell
  int *an = malloc(ns * 4); float *ad = malloc(ns * 4); for (int s = 0; s < ns; s++) { an[s] = -1; ad[s] = 1e9; }
  if (nA) {
    float g = 0.004f; for (int i = 0; i < nA; i++) if (A[i].tol > g) g = A[i].tol;
    int gx = nx * vx / g + 3, gy = ny * vx / g + 3, gz = nz * vx / g + 3; int *head = malloc((size_t)gx * gy * gz * 4), *next = malloc(nA * 4);
    memset(head, 255, (size_t)gx * gy * gz * 4);
    for (int i = 0; i < nA; i++) { int a = floorf((A[i].x[0] - lo[0]) / g) + 1, b = floorf((A[i].x[1] - lo[1]) / g) + 1, c = floorf((A[i].x[2] - lo[2]) / g) + 1; if (a < 0 || b < 0 || c < 0 || a >= gx || b >= gy || c >= gz) { next[i] = -2; continue; } size_t h = ((size_t)c * gy + b) * gx + a; next[i] = head[h]; head[h] = i; }
    for (size_t i = 0; i < nvox; i++) {
      uint32_t q = vox[i]; int o = own[q]; if (o < 0) continue;
      if (d2[q] > 4.5f) continue; // only the skin of the muscle can touch a bone
      float p[3] = {lo[0] + (q % nx + 0.5f) * vx, lo[1] + ((q / nx) % ny + 0.5f) * vx, lo[2] + (q / ((size_t)nx * ny) + 0.5f) * vx};
      int a = (p[0] - lo[0]) / g + 1, b = (p[1] - lo[1]) / g + 1, c = (p[2] - lo[2]) / g + 1;
      for (int z = c - 1; z <= c + 1; z++) for (int y = b - 1; y <= b + 1; y++) for (int x = a - 1; x <= a + 1; x++) { if (x < 0 || y < 0 || z < 0 || x >= gx || y >= gy || z >= gz) continue; for (int t = head[((size_t)z * gy + y) * gx + x]; t >= 0; t = next[t]) { float e = dist3(p, A[t].x); if (e < A[t].tol && e / A[t].tol < ad[o]) { ad[o] = e / A[t].tol; an[o] = t; } } }
    }
    free(head); free(next);
  }
  // pieces that hang loose are tied to the nearest neighbour so that nothing can fly away
  int *comp = malloc(ns * 4); for (int s = 0; s < ns; s++) comp[s] = s;
  #define FIND(z) ({ int _a = (z); while (comp[_a] != _a) _a = comp[_a] = comp[comp[_a]]; _a; })
  for (size_t e = 0; e < ne; e++) { int a = FIND(E[e].a), b = FIND(E[e].b); if (a != b) comp[a] = b; }
  int ties = 0;
  for (;;) {
    int bi = -1, bj = -1; float bd2 = 1e9; int root = -1;
    for (int s = 0; s < ns && root < 0; s++) { int r = FIND(s); int has = 0; for (int t = 0; t < ns; t++) if (FIND(t) == r && an[t] >= 0) { has = 1; break; } if (!has) root = r; }
    if (root < 0) break;
    for (int a = 0; a < ns; a++) if (FIND(a) == root) for (int b = 0; b < ns; b++) if (FIND(b) != root) { float e = dist3(X[a], X[b]); if (e < bd2) { bd2 = e; bi = a; bj = b; } }
    if (bi < 0) break;
    if (ne == ce) { ce *= 2; E = realloc(E, ce * sizeof(Ed)); }
    E[ne++] = (Ed){bi, bj, 9e-6f}; comp[FIND(bi)] = FIND(bj); ties++;
  }
  // skin nodes: a thinner selection that the app uses, about two links apart
  int *deg = calloc(ns + 1, 4); for (size_t e = 0; e < ne; e++) { deg[E[e].a + 1]++; deg[E[e].b + 1]++; }
  for (int s = 0; s < ns; s++) deg[s + 1] += deg[s];
  int *adj = malloc(ne * 8); float *al = malloc(ne * 8); int *fill = calloc(ns, 4); float *hl = calloc(ns, 4);
  for (size_t e = 0; e < ne; e++) { int a = E[e].a, b = E[e].b; float l = dist3(X[a], X[b]); adj[deg[a] + fill[a]] = b; al[deg[a] + fill[a]++] = l; adj[deg[b] + fill[b]] = a; al[deg[b] + fill[b]++] = l; }
  for (int s = 0; s < ns; s++) { for (int k = deg[s]; k < deg[s + 1]; k++) hl[s] += al[k]; hl[s] /= fmaxf(1, deg[s + 1] - deg[s]); }
  float *sd = malloc(ns * 4); int *so = malloc(ns * 4), *sk = malloc(ns * 4); int K = 0;
  for (int s = 0; s < ns; s++) { sd[s] = 1e9; so[s] = -1; }
  float gap = argc > 3 ? atof(argv[3]) : 1.8f, fine = argc > 4 ? atof(argv[4]) : 1; // tendons that bend round small joints need more of them
  // begin at the ends (fixed nodes) so that the attachments are represented exactly
  for (int pick = 0;;) {
    H.n = 0; sd[pick] = 0; so[pick] = K; sk[K] = pick; hpush(&H, 0, pick, K); K++;
    while (H.n) { HItem t = hpop(&H); if (t.d > sd[t.v]) continue; for (int k = deg[t.v]; k < deg[t.v + 1]; k++) { int b = adj[k]; float e = t.d + (tf[t.v] > 0.5f && tf[b] > 0.5f ? fine : 1) * al[k] / (0.5f * (hl[t.v] + hl[b]) + 1e-9f); if (e < sd[b] - 1e-6f) { sd[b] = e; so[b] = t.o; hpush(&H, e, b, t.o); } } }
    float m = 0; for (int s = 0; s < ns; s++) if (sd[s] > m) { m = sd[s]; pick = s; }
    if (m < gap || K >= ns) break;
  }
  uint8_t *sa = calloc((size_t)K * K, 1); int nsa = 0;
  for (size_t e = 0; e < ne; e++) { int a = so[E[e].a], b = so[E[e].b]; if (a >= 0 && b >= 0 && a != b && !sa[(size_t)a * K + b]) { sa[(size_t)a * K + b] = sa[(size_t)b * K + a] = 1; nsa++; } }
  int na = 0; for (int s = 0; s < ns; s++) na += an[s] >= 0;
  FILE *g = fo(argv[2], "wb");
  wri(g, ns); wri(g, ne);
  for (int s = 0; s < ns; s++) {
    wr(g, X[s], 12); wrf(g, vol[s]); wrf(g, tf[s]); wrf(g, half[s]); wrf(g, off[s]); wrf(g, two[s]); wrf(g, flat[s]); wr(g, Nn[s], 12); wr(g, Nx[s], 12); wrf(g, bd[s] > 0);
    if (an[s] >= 0) { Anchor *t = A + an[s]; wri(g, t->a); wri(g, t->b); wrf(g, t->w); wrf(g, t->u); wri(g, t->cl); } else { wri(g, -1); wri(g, -1); wrf(g, 0); wrf(g, -1); wri(g, -1); }
  }
  for (size_t e = 0; e < ne; e++) { wri(g, E[e].a); wri(g, E[e].b); wrf(g, E[e].w); }
  wri(g, K); wri(g, nsa);
  for (int k = 0; k < K; k++) wri(g, sk[k]);
  for (int a = 0; a < K; a++) for (int b = a + 1; b < K; b++) if (sa[(size_t)a * K + b]) { wri(g, a); wri(g, b); }
  fclose(g);
  printf("nodes %d skin %d links %zu fixed %d ties %d voxels %zu (%.2f mm)\n", ns, K, ne, na, ties, nvox, vx * 1000);
  return 0;
}
