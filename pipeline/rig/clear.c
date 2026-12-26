// Last pass over a solved movement: makes sure that nothing that lies under a muscle comes out through it.
//
//   clear job.txt skin.bin [-m] [-l] up.trk up.sol up.fix [down.trk down.sol down.fix]
//
// The solver keeps muscles apart at their nodes, which lie one to two centimetres apart. What the eye sees is
// the skin between them. Here the surfaces themselves are compared, moved exactly as the app moves them. At
// rest every surface point of a deep muscle or bone looks outwards along its normal: where it meets the far
// side of a more superficial muscle it is covered by it. While moving it has to stay covered. Where it does
// not, the superficial muscle is lifted by the few missing millimetres. All stored positions of a movement are
// dealt with together, so that a lift grows and fades along the way and never jumps from one to the next.
// With -m nothing is changed, the result is only measured; -l says that the movement is a closed cycle.
// Muscles are taken from deep to superficial, in the order of the job file.
#include "rig.h"

#define MG 1.0f     // wanted cover, mm
#define DEEP 14.f   // how far something may have come through and still be recognised, mm
#define THIN 7.f    // the same for the narrow muscles and tendons of forearm, hand, leg and foot
#define LIFT(s) ((s)->thin ? 4.f : 18.f) // furthest a muscle is moved, mm
#define FARR 36.f   // thickest cover looked for at rest, mm

typedef struct { int nx, ny, nz; float g, lo[3]; int *head, *next; } Hash;
typedef struct {
  char name[80];
  int ns, K, nl, rigid, live, bone, thin;
  float step;
  f3 *x, *n, *X; int *fixed, *idx, *link; float *w;
  f3 **px, **pn; float **m; f3 **U, *lo, *hi; // surface, node motions, lifts and extent at every position
  uint8_t *still; // positions at which it is not to be changed
  int *nb; // eight neighbours on the surface per point
  float l0[3], h0[3];
} S;
static uint8_t (*apart)[256]; // muscles that do not cover each other, from the job file
typedef struct { int a, b, cnt; int8_t *f; float *gap, *w; } Pair; // f: 1 covered at rest, 2 next to covered, -1 lies over it

static S *g; static int nc, nseg, ng;
static Pair *P; static int np;

static void hbuild(Hash *h, const f3 *p, int n, float cell) {
  float hi[3] = {-1e9, -1e9, -1e9}; h->g = cell; h->lo[0] = h->lo[1] = h->lo[2] = 1e9;
  for (int i = 0; i < n; i++) for (int c = 0; c < 3; c++) { if (p[i][c] < h->lo[c]) h->lo[c] = p[i][c]; if (p[i][c] > hi[c]) hi[c] = p[i][c]; }
  h->nx = (int)((hi[0] - h->lo[0]) / cell) + 2; h->ny = (int)((hi[1] - h->lo[1]) / cell) + 2; h->nz = (int)((hi[2] - h->lo[2]) / cell) + 2;
  size_t N = (size_t)h->nx * h->ny * h->nz; h->head = malloc(N * 4 + 4); memset(h->head, 255, N * 4); h->next = malloc(n * 4 + 4);
  for (int i = 0; i < n; i++) { size_t q = ((size_t)(int)((p[i][2] - h->lo[2]) / cell) * h->ny + (int)((p[i][1] - h->lo[1]) / cell)) * h->nx + (int)((p[i][0] - h->lo[0]) / cell); h->next[i] = h->head[q]; h->head[q] = i; }
}
static void hfree(Hash *h) { free(h->head); free(h->next); h->head = h->next = NULL; }

// Where is the outer side of b seen from a point p that faces along n? Returns the sample, *t the cover (negative: p sticks out).
// `slant` is the least cosine between the two directions.
static int cover(const S *b, const f3 *bx, const f3 *bn, const Hash *h, const float *p, const float *n, float slant, float t0, float t1, float *t) {
  float c[3], r = 0.5f * (t1 - t0) + 2, m = 0.5f * (t0 + t1), lat = 1.15f * b->step + 0.4f; int A[3], B[3], best = -1; float bv = 1e9;
  for (int k = 0; k < 3; k++) {
    c[k] = p[k] + n[k] * m; float e = fabsf(n[k]) * r + lat; int nk = k == 0 ? h->nx : k == 1 ? h->ny : h->nz;
    A[k] = (int)floorf((c[k] - e - h->lo[k]) / h->g); B[k] = (int)floorf((c[k] + e - h->lo[k]) / h->g); if (A[k] < 0) A[k] = 0; if (B[k] >= nk) B[k] = nk - 1; if (A[k] > B[k]) return -1;
  }
  for (int z = A[2]; z <= B[2]; z++) for (int y = A[1]; y <= B[1]; y++) for (int x = A[0]; x <= B[0]; x++) for (int i = h->head[((size_t)z * h->ny + y) * h->nx + x]; i >= 0; i = h->next[i]) {
    float fa = dot3(bn[i], n); if (fa < slant) continue;
    float d[3]; sub3(bx[i], p, d); float al = dot3(d, bn[i]) / fa; // way along n to the plane of this sample
    if (al < t0 || al > t1) continue;
    float s = dot3(d, n), e[3] = {d[0] - s * n[0], d[1] - s * n[1], d[2] - s * n[2]}, l = len3(e); if (l > lat) continue;
    float v = fabsf(al) + 1.5f * l; if (v < bv) { bv = v; best = i; *t = al * fa; }
  }
  return best;
}

static void neighbours(S *a) {
  if (!a->ns) return;
  Hash h; float r = 2.1f * a->step; hbuild(&h, a->x, a->ns, r); a->nb = malloc(a->ns * 32 + 32);
  for (int i = 0; i < a->ns; i++) {
    int id[8], m = 0; float dd[8]; int c[3]; for (int k = 0; k < 3; k++) c[k] = (a->x[i][k] - h.lo[k]) / r;
    for (int z = c[2] - 1; z <= c[2] + 1; z++) for (int y = c[1] - 1; y <= c[1] + 1; y++) for (int x = c[0] - 1; x <= c[0] + 1; x++) {
      if (x < 0 || y < 0 || z < 0 || x >= h.nx || y >= h.ny || z >= h.nz) continue;
      for (int j = h.head[((size_t)z * h.ny + y) * h.nx + x]; j >= 0; j = h.next[j]) { if (j == i || dot3(a->n[i], a->n[j]) < 0.3f) continue; float d = dist3(a->x[i], a->x[j]); if (d > r) continue; int q = m < 8 ? m++ : dd[7] > d ? 7 : -1; if (q < 0) continue; while (q > 0 && dd[q - 1] > d) { dd[q] = dd[q - 1]; id[q] = id[q - 1]; q--; } dd[q] = d; id[q] = j; }
    }
    for (int k = 0; k < 8; k++) a->nb[i * 8 + k] = k < m ? id[k] : -1;
  }
  hfree(&h);
}

// from a sample of b along its surface to the one nearest to a point; only where b faces the same way as the point
static int nearest(const S *b, int s, const float *p, const float *n) {
  float d = dist3(p, b->x[s]);
  for (int go = 1, c = 0; go && c < 80; c++) { go = 0; for (int e = 0; e < 8; e++) { int k = b->nb[s * 8 + e]; if (k < 0 || dot3(b->n[k], n) < 0.35f) continue; float l = dist3(p, b->x[k]); if (l < d - 1e-4f) { d = l; s = k; go = 1; } } }
  return s;
}

// who covers whom at rest
static void relations(void) {
  P = malloc((size_t)ng * nc * sizeof(Pair));
  for (int b = 0; b < nc; b++) {
    S *B = g + b; Hash h; hbuild(&h, B->x, B->ns, fmaxf(3, 1.5f * B->step));
    for (int a = 0; a < ng; a++) {
      S *A = g + a; if ((a < nc && (a >= b || apart[b][a])) || !A->ns) continue; int far = 0; for (int k = 0; k < 3; k++) if (A->l0[k] > B->h0[k] + 25 || B->l0[k] > A->h0[k] + 25) far = 1; if (far) continue;
      Pair q = {a, b, 0, calloc(A->ns, 1), calloc(A->ns, 4), calloc(A->ns, 4)}; int up = 0, *qu = malloc(A->ns * 4), *from = malloc(A->ns * 4), *hit = malloc(A->ns * 4), qn = 0; uint8_t *hop = calloc(A->ns, 1);
      for (int i = 0; i < A->ns; i++) {
        int out = 0; for (int k = 0; k < 3; k++) if (A->x[i][k] < B->l0[k] - FARR || A->x[i][k] > B->h0[k] + FARR) out = 1; if (out) continue;
        float t; int s = -1;
        // look step by step so that the nearest far side is found first
        for (float t0 = -1.2f; t0 < FARR && s < 0; t0 += 9) s = cover(B, B->x, B->n, &h, A->x[i], A->n[i], 0.35f, t0, t0 + 9, &t);
        if (s >= 0) { q.f[i] = 1; q.gap[i] = t; hit[i] = s; q.cnt++; qu[qn++] = i; }
        else if ((s = cover(B, B->x, B->n, &h, A->x[i], A->n[i], 0.35f, -DEEP, -1.2f, &t)) >= 0 || (s = cover(B, B->x, B->n, &h, A->x[i], A->n[i], 0.35f, -FARR, -DEEP, &t)) >= 0) { q.f[i] = -1; hit[i] = s; up++; qu[qn++] = i; }
      }
      if (q.cnt < 6 || up > 0.6f * q.cnt || (q.cnt * A->step * A->step < 150 && q.cnt < 0.08f * A->ns)) { // edges that only touch do not count
        free(q.f); free(q.gap); free(q.w); free(qu); free(from); free(hit); free(hop); continue; }
      int reach = 45 / A->step; if (reach > 60) reach = 60;
      for (int e = 0; e < qn; e++) from[qu[e]] = qu[e];
      // points beside the covered ones may slide under it: they inherit the relation as long as they face the same way,
      // and with it the height at which the surface of b would pass if it went on beyond its edge
      for (int e = 0; e < qn; e++) { int i = qu[e]; if (hop[i] >= reach) continue; for (int k = 0; k < 8; k++) { int j = A->nb[i * 8 + k]; if (j < 0 || q.f[j] || dot3(A->n[j], A->n[from[i]]) < 0.55f) continue; q.f[j] = q.f[i] > 0 ? 2 : -2; hit[j] = nearest(B, hit[i], A->x[j], A->n[j]); float d[3]; sub3(B->x[hit[j]], A->x[j], d); q.gap[j] = dot3(d, B->n[hit[j]]); from[j] = from[i]; hop[j] = hop[i] + 1; qu[qn++] = j; } }
      for (int e = 0; e < qn; e++) q.w[qu[e]] = 1 - 0.85f * hop[qu[e]] / (reach + 1); // the further away, the less sure
      free(qu); free(from); free(hit); free(hop); P[np++] = q;
    }
    hfree(&h);
  }
}

static void pose(S *a, int k, const float *M) { // M: segment matrices of this position, mm
  float *lo = a->lo[k], *hi = a->hi[k]; lo[0] = lo[1] = lo[2] = 1e9; hi[0] = hi[1] = hi[2] = -1e9;
  if (!a->px[k]) { a->px[k] = malloc(a->ns * 12 + 12); a->pn[k] = malloc(a->ns * 12 + 12); }
  for (int i = 0; i < a->ns; i++) {
    float m[12];
    if (a->rigid >= 0) memcpy(m, M + a->rigid * 12, 48);
    else { memset(m, 0, 48); for (int e = 0; e < 4; e++) { float w = a->w[i * 4 + e]; if (w <= 0) continue; int j = a->idx[i * 4 + e]; const float *q = a->m[k] + j * 12; for (int c = 0; c < 12; c++) m[c] += w * q[c]; for (int c = 0; c < 3; c++) m[c * 4 + 3] += w * a->U[k][j][c]; } }
    float *x = a->px[k][i], *o = a->pn[k][i]; const float *n = a->n[i]; xf(m, a->x[i], x);
    o[0] = (m[5] * m[10] - m[6] * m[9]) * n[0] + (m[6] * m[8] - m[4] * m[10]) * n[1] + (m[4] * m[9] - m[5] * m[8]) * n[2];
    o[1] = (m[2] * m[9] - m[1] * m[10]) * n[0] + (m[0] * m[10] - m[2] * m[8]) * n[1] + (m[1] * m[8] - m[0] * m[9]) * n[2];
    o[2] = (m[1] * m[6] - m[2] * m[5]) * n[0] + (m[2] * m[4] - m[0] * m[6]) * n[1] + (m[0] * m[5] - m[1] * m[4]) * n[2];
    norm3(o);
    for (int c = 0; c < 3; c++) { if (x[c] < lo[c]) lo[c] = x[c]; if (x[c] > hi[c]) hi[c] = x[c]; }
  }
}

// the same muscle seen through its thickness: the nearest sample on its other face, -1 if there is none within 60 mm
static int opposite(const S *a, const Hash *h, int i) {
  const float *p = a->x[i], *n = a->n[i]; float lat = 1.15f * a->step + 0.6f;
  for (float t = 0.5f * h->g; t < 60; t += h->g) {
    int c[3], best = -1; float bv = 1e9; for (int k = 0; k < 3; k++) c[k] = (int)floorf((p[k] - t * n[k] - h->lo[k]) / h->g);
    for (int z = c[2] - 1; z <= c[2] + 1; z++) for (int y = c[1] - 1; y <= c[1] + 1; y++) for (int x = c[0] - 1; x <= c[0] + 1; x++) {
      if (x < 0 || y < 0 || z < 0 || x >= h->nx || y >= h->ny || z >= h->nz) continue;
      for (int j = h->head[((size_t)z * h->ny + y) * h->nx + x]; j >= 0; j = h->next[j]) {
        if (dot3(a->n[j], n) > -0.2f) continue; float d[3]; sub3(p, a->x[j], d); float al = dot3(d, n); if (al < 0.4f || al >= bv) continue;
        if (dot3(d, d) - al * al < lat * lat) { bv = al; best = j; }
      }
    }
    if (best >= 0) return best;
  }
  return -1;
}

// Which way is out? The body is filled (both halves, gaps between muscles closed) and the way to the nearest
// point outside gives the direction to the skin. Only points that face it are kept: the inner sides of
// muscles touch and overlap in the model at rest, and nobody sees them. Near the edge of a broad muscle the
// nearest way out may lead sideways. So each point is also compared with the opposite face of its muscle, the
// deeper one of the two is the inner one, and where they do not differ much the surface around them decides.
static void outward_only(void) {
  const float v = 4; int d[3]; float lo[3] = {1e9, 1e9, 1e9}, hi[3] = {-1e9, -1e9, -1e9};
  for (int i = 0; i < ng; i++) for (int j = 0; j < g[i].ns; j++) for (int k = 0; k < 3; k++) { float x = g[i].x[j][k]; if (x < lo[k]) lo[k] = x; if (x > hi[k]) hi[k] = x; }
  hi[0] = -lo[0]; for (int k = 0; k < 3; k++) { lo[k] -= 24; hi[k] += 24; d[k] = (hi[k] - lo[k]) / v + 1; }
  size_t X = d[0], Y = (size_t)d[0] * d[1], N = Y * d[2]; uint8_t *o = calloc(N, 1), *e = calloc(N, 1);
  #define VX(p, s) ((size_t)(int)(((p)[2] - lo[2]) / v) * Y + (size_t)(int)(((p)[1] - lo[1]) / v) * X + (int)(((s) * (p)[0] - lo[0]) / v))
  for (int i = 0; i < ng; i++) for (int j = 0; j < g[i].ns; j++) { o[VX(g[i].x[j], 1)] = 1; o[VX(g[i].x[j], -1)] = 1; }
  float *D = edt3(o, d[0], d[1], d[2]); for (size_t q = 0; q < N; q++) o[q] = D[q] <= 6.3f; free(D); // walls 2.5 voxels thick
  uint32_t *Q = malloc(N * 4); size_t a = 0, b = 0; Q[b++] = 0; e[0] = 1; const long st[6] = {1, -1, (long)X, -(long)X, (long)Y, -(long)Y};
  while (a < b) { uint32_t q = Q[a++]; int c[3] = {q % X, (q / X) % d[1], q / Y}; for (int s = 0; s < 6; s++) { int k = s >> 1; if (s & 1 ? c[k] == 0 : c[k] == d[k] - 1) continue; size_t p = q + st[s]; if (!e[p] && !o[p]) { e[p] = 1; Q[b++] = p; } } }
  D = edt3(e, d[0], d[1], d[2]); for (size_t q = 0; q < N; q++) D[q] = sqrtf(D[q]) * v; free(o); free(e); free(Q);
  float deep = 0; int all = 0, kept = 0;
  for (int i = 0; i < ng; i++) {
    S *s = g + i; int m = 0; if (!s->ns) continue; float *L = calloc(s->ns, 4);
    if (!s->bone) {
      Hash h; hbuild(&h, s->x, s->ns, fmaxf(3, 1.5f * s->step)); float *c = calloc(s->ns, 4); neighbours(s);
      for (int j = 0; j < s->ns; j++) { int k = opposite(s, &h, j); float e = k < 0 ? 0 : D[VX(s->x[k], 1)] - D[VX(s->x[j], 1)]; if (fabsf(e) > 4) L[j] = c[j] = clampf(e / 8, -1, 1); }
      // links both ways, weak where they lead round an edge
      int *st = calloc(s->ns + 2, 4), *to = malloc(s->ns * 64 + 4); float *f = malloc(s->ns * 64 + 4);
      for (int r = 0; r < 2; r++) { for (int j = 0; j < s->ns; j++) for (int e = 0; e < 8; e++) { int k = s->nb[j * 8 + e]; if (k < 0) continue; if (!r) { st[j + 2]++; st[k + 2]++; continue; } float w = powf(fmaxf(0, dot3(s->n[j], s->n[k])), 12); to[st[j + 1]] = k; f[st[j + 1]++] = w; to[st[k + 1]] = j; f[st[k + 1]++] = w; } if (!r) for (int j = 2; j < s->ns + 2; j++) st[j] += st[j - 1]; }
      for (int r = 0; r < 150; r++) for (int j = 0; j < s->ns; j++) { float w = 0.06f * fabsf(c[j]) + 1e-5f, a = w * c[j]; for (int e = st[j]; e < st[j + 1]; e++) { w += f[e]; a += f[e] * L[to[e]]; } L[j] += 1.8f * (a / w - L[j]); }
      hfree(&h); free(c); free(st); free(to); free(f); free(s->nb); s->nb = NULL;
    }
    for (int j = 0; j < s->ns; j++) {
      float n[3]; size_t q = VX(s->x[j], 1); deep = fmaxf(deep, D[q]);
      n[0] = D[q - 3] - D[q + 3]; n[1] = D[q - 3 * X] - D[q + 3 * X]; n[2] = D[q - 3 * Y] - D[q + 3 * Y]; all++;
      if (L[j] < -0.1f || (norm3(n) > 0 && dot3(n, s->n[j]) < 0.2f)) continue;
      memmove(s->x[m], s->x[j], 12); memmove(s->n[m], s->n[j], 12); if (s->idx) { memmove(s->idx + m * 4, s->idx + j * 4, 16); memmove(s->w + m * 4, s->w + j * 4, 16); } m++; kept++;
    }
    s->ns = m; free(L);
  }
  free(D); if (getenv("RIG_DEBUG")) printf("  %d of %d points face out, deepest %.0f mm\n", kept, all, deep);
}

typedef struct { int a, b; float area, deep, left, dleft; } Tab;
static int cmpT(const void *a, const void *b) { float x = ((const Tab *)a)->left, y = ((const Tab *)b)->left; return x < y ? 1 : x > y ? -1 : 0; }
static Tab *T;

// What comes out through muscle b at position k? Adds the push on every node of b to D, weighted, and the weights to W.
static float look(int b, int k, int first, int last, float *W, f3 *D) {
  S *B = g + b; Hash h; hbuild(&h, B->px[k], B->ns, fmaxf(3, 1.5f * B->step)); float area = 0;
  for (int p = 0; p < np; p++) {
    Pair *q = P + p; if (q->b != b) continue; S *A = g + q->a; if (!A->live || (A->rigid >= 0 && A->rigid == B->rigid)) continue;
    int far = 0; for (int e = 0; e < 3; e++) if (A->lo[k][e] > B->hi[k][e] + 3 || B->lo[k][e] > A->hi[k][e] + 3) far = 1; if (far) continue;
    float ar = 0, dp = 0;
    for (int i = 0; i < A->ns; i++) {
      if (q->f[i] <= 0) continue; const float *x = A->px[k][i], *n = A->pn[k][i];
      int out = 0; for (int e = 0; e < 3; e++) if (x[e] < B->lo[k][e] - 3 || x[e] > B->hi[k][e] + 3) out = 1; if (out) continue;
      float want = fminf(q->gap[i], MG), t, t2; if (want < -1) continue;
      int s = cover(B, B->px[k], B->pn[k], &h, x, n, q->f[i] == 1 ? 0.35f : 0.65f, B->thin ? -THIN : -DEEP, want, &t); if (s < 0) continue; // a point beside b is not to be pushed by its flank
      if (cover(B, B->px[k], B->pn[k], &h, x, n, 0.35f, want, FARR + 6, &t2) >= 0) continue; // another layer covers it
      if (t < want - 1.0f) { ar += A->step * A->step; dp = fmaxf(dp, want - t); }
      for (int e = 0; e < 4 && W; e++) { float w = B->w[s * 4 + e]; int j = B->idx[s * 4 + e]; if (w <= 0 || B->fixed[j]) continue; w *= w * q->w[i]; W[j] += w; for (int c = 0; c < 3; c++) D[j][c] += w * (want - t) * B->pn[k][s][c]; }
    }
    if (first) { T[p].area += ar; T[p].deep = fmaxf(T[p].deep, dp); } if (last) { T[p].left += ar; T[p].dleft = fmaxf(T[p].dleft, dp); } area += ar;
  }
  hfree(&h); return area;
}

typedef struct { float *M; int nk, *keys, ns; float **sol; int *rigid; } Part;
static Part part(const char *trk, const char *so) {
  Part q = {0}; FILE *f = fo(trk, "rb"); int nstep = rdi(f); q.ns = rdi(f); q.nk = rdi(f); q.keys = rdn(f, q.nk * 4); q.M = rdn(f, (size_t)nstep * q.ns * 48); fclose(f);
  for (size_t i = 0; i < (size_t)nstep * q.ns; i++) for (int k = 3; k < 12; k += 4) q.M[i * 12 + k] *= 1000;
  f = fo(so, "rb"); if (rdi(f) != nc || rdi(f) != q.nk) { fprintf(stderr, "solution does not fit\n"); exit(2); }
  q.sol = calloc(nc, sizeof(float *)); q.rigid = calloc(nc, 4);
  for (int i = 0; i < nc; i++) { q.rigid[i] = rdi(f); if (q.rigid[i] == -1) { size_t n = (size_t)g[i].K * q.nk * 12; q.sol[i] = rdn(f, n * 4); for (size_t k = 3; k < n; k += 4) q.sol[i][k] *= 1000; } }
  fclose(f); return q;
}

int main(int argc, char **argv) {
  if (argc < 6) return 1;
  int at = 3, measure = 0, loop = 0; for (; at < argc && argv[at][0] == '-'; at++) { if (argv[at][1] == 'm') measure = 1; if (argv[at][1] == 'l') loop = 1; }
  FILE *f = fo(argv[1], "r"); char line[4096]; int thin[256] = {0};
  char (*names)[80] = calloc(256, 80); apart = calloc(256, 256); int nn = 0, on = 0;
  while (fgets(line, sizeof line, f)) { if (!strncmp(line, "clusters", 8)) { on = 1; continue; } if (on && nn < 256) { const char *t = strstr(line, " touch "); thin[nn] = t && atoi(t + 7) == 0; sscanf(line, "%79s", names[nn]); t = strstr(line, " skip "); int n = 0, v, o; if (t && sscanf(t + 6, "%d%n", &n, &o) == 1) for (t += 6 + o; n-- && sscanf(t, "%d%n", &v, &o) == 1; t += o) if (v >= 0) apart[nn][v] = 1; nn++; } }
  fclose(f);
  f = fo(argv[2], "rb"); nc = rdi(f); g = calloc(nc + 200, sizeof(S));
  for (int i = 0; i < nc; i++) {
    S *a = g + i; strcpy(a->name, names[i]); a->thin = thin[i]; a->K = rdi(f); a->nl = rdi(f); a->ns = rdi(f); a->step = rdf(f) * 1000;
    a->X = rdn(f, a->K * 12); a->fixed = rdn(f, a->K * 4); a->link = rdn(f, a->nl * 8); a->x = rdn(f, a->ns * 12); a->n = rdn(f, a->ns * 12); a->idx = rdn(f, a->ns * 16); a->w = rdn(f, a->ns * 16);
    for (int k = 0; k < a->K; k++) for (int c = 0; c < 3; c++) a->X[k][c] *= 1000;
  }
  nseg = rdi(f); ng = nc + nseg;
  for (int s = 0; s < nseg; s++) { S *a = g + nc + s; a->bone = 1; a->rigid = s; a->step = 2.6f; sprintf(a->name, "bone %d", s); a->ns = rdi(f); a->x = rdn(f, a->ns * 12); a->n = rdn(f, a->ns * 12); }
  fclose(f);
  for (int i = 0; i < ng; i++) for (int j = 0; j < g[i].ns; j++) for (int k = 0; k < 3; k++) g[i].x[j][k] *= 1000;
  outward_only();
  // the stored positions in the order of the movement: the way down backwards, then the way up
  Part U = part(argv[at], argv[at + 1]), V = {0}; if (argc > at + 3) V = part(argv[at + 3], argv[at + 4]);
  int nk = U.nk + V.nk; const float **M = calloc(nk, sizeof(float *)); int *rest = calloc(nk, 4);
  for (int k = 0; k < nk; k++) { const Part *q = k < V.nk ? &V : &U; int e = k < V.nk ? V.nk - 1 - k : k - V.nk; M[k] = q->M + (size_t)q->keys[e] * q->ns * 12; float d = 0; for (int i = 0; i < q->ns * 12; i++) d = fmaxf(d, fabsf(M[k][i] - (i % 12 % 5 == 0))); rest[k] = d < 1e-3f; }
  for (int i = 0; i < ng; i++) {
    S *a = g + i; for (int k = 0; k < 3; k++) { a->l0[k] = 1e9; a->h0[k] = -1e9; }
    for (int j = 0; j < a->ns; j++) for (int k = 0; k < 3; k++) { if (a->x[j][k] < a->l0[k]) a->l0[k] = a->x[j][k]; if (a->x[j][k] > a->h0[k]) a->h0[k] = a->x[j][k]; }
    neighbours(a); a->px = calloc(nk, sizeof(f3 *)); a->pn = calloc(nk, sizeof(f3 *)); a->lo = calloc(nk, 12); a->hi = calloc(nk, 12); a->m = calloc(nk, sizeof(float *)); a->U = calloc(nk, sizeof(f3 *));
    if (a->bone) continue; a->rigid = V.nk && V.rigid[i] != U.rigid[i] ? -1 : U.rigid[i]; a->still = calloc(nk, 1); if (a->rigid != -1) continue;
    for (int k = 0; k < nk; k++) {
      const Part *q = k < V.nk ? &V : &U; int e = k < V.nk ? V.nk - 1 - k : k - V.nk; a->U[k] = calloc(a->K, 12); a->still[k] = rest[k];
      if (q->rigid[i] == -1) { a->m[k] = q->sol[i] + (size_t)e * a->K * 12; continue; }
      a->still[k] = 1; a->m[k] = malloc(a->K * 48); for (int j = 0; j < a->K; j++) memcpy(a->m[k] + j * 12, M[k] + q->rigid[i] * 12, 48); // one direction moves it as one with a bone
    }
  }
  relations(); T = calloc(np, sizeof(Tab)); for (int p = 0; p < np; p++) { T[p].a = P[p].a; T[p].b = P[p].b; }
  for (int i = nc; i < ng; i++) { g[i].live = g[i].ns > 0; for (int k = 0; k < nk && g[i].live; k++) pose(g + i, k, M[k]); }
  float before = 0, after = 0, lift = 0, jump = 0; char jn[80] = "";
  const float LS = 0.1f, LT = 0.3f, L0 = 0.015f; // held back by the neighbours, by the positions before and after, and by its own place
  for (int b = 0; b < nc; b++) {
    S *B = g + b; int K = B->K; B->live = B->ns && B->rigid != -2; if (!B->live) continue; for (int k = 0; k < nk; k++) pose(B, k, M[k]);
    int soft = B->rigid == -1 && !measure, IT = soft ? 12 : 0; float *W = calloc((size_t)nk * K, 4); f3 *D = calloc((size_t)nk * K, 12), *O = calloc((size_t)nk * K, 12);
    int *st = calloc(K + 2, 4), *to = malloc(B->nl * 8 + 4);
    for (int r = 0; r < 2; r++) { for (int l = 0; l < B->nl; l++) for (int e = 0; e < 2; e++) { int i = B->link[l * 2 + e], j = B->link[l * 2 + 1 - e]; if (!r) st[i + 2]++; else to[st[i + 1]++] = j; } if (!r) for (int j = 2; j < K + 2; j++) st[j] += st[j - 1]; }
    for (int it = 0;; it++) {
      memset(W, 0, (size_t)nk * K * 4); memset(D, 0, (size_t)nk * K * 12); float area = 0;
      for (int k = 0; k < nk; k++) area += look(b, k, it == 0, it == IT, soft && !B->still[k] ? W + k * K : NULL, D + k * K);
      if (it == 0) before += area; if (it == IT) { after += area; break; }
      for (int k = 0; k < nk; k++) for (int j = 0; j < K; j++) { float *d = D[k * K + j], w = W[k * K + j]; memcpy(O[k * K + j], B->U[k][j], 12); if (w <= 0) continue; float l = len3(d) / w, c = l > 5 ? 5 / l / w : 1 / w; for (int e = 0; e < 3; e++) O[k * K + j][e] += c * d[e]; } // where the points want it to be
      for (int s = 0; s < 10; s++) for (int k = 0; k < nk; k++) {
        if (B->still[k]) continue; int a = k - 1, z = k + 1; if (loop) { if (a < 0) a = nk - 2; if (z >= nk) z = 1; }
        for (int j = 0; j < K; j++) {
          if (B->fixed[j]) continue; float w = W[k * K + j], c = w / (w + 0.5f), den = c + L0, u[3]; for (int e = 0; e < 3; e++) u[e] = c * O[k * K + j][e];
          int n = st[j + 1] - st[j]; if (n) { den += LS; for (int q = st[j]; q < st[j + 1]; q++) for (int e = 0; e < 3; e++) u[e] += LS / n * B->U[k][to[q]][e]; }
          if (a >= 0) { den += LT; for (int e = 0; e < 3; e++) u[e] += LT * B->U[a][j][e]; } if (z < nk) { den += LT; for (int e = 0; e < 3; e++) u[e] += LT * B->U[z][j][e]; }
          float l = len3(u) / den, f2 = (l > LIFT(B) ? LIFT(B) / l : 1) / den; for (int e = 0; e < 3; e++) B->U[k][j][e] = f2 * u[e];
        }
      }
      for (int k = 0; k < nk; k++) if (!B->still[k]) pose(B, k, M[k]);
    }
    if (soft && getenv("RIG_DEBUG")) for (int k = 0; k < nk; k++) { float m = 0; int q = 0; for (int j = 0; j < K; j++) if (len3(B->U[k][j]) > m) { m = len3(B->U[k][j]); q = j; } if (m > 8) printf("  %s position %d node %d (%.0f %.0f %.0f) lifted %.1f %.1f %.1f\n", B->name, k, q, B->X[q][0], B->X[q][1], B->X[q][2], B->U[k][q][0], B->U[k][q][1], B->U[k][q][2]); }
    if (soft) for (int k = 0; k < nk; k++) for (int j = 0; j < K; j++) {
      lift = fmaxf(lift, len3(B->U[k][j])); if (k && k < nk - 1) { float d[3]; for (int e = 0; e < 3; e++) d[e] = B->U[k - 1][j][e] - 2 * B->U[k][j][e] + B->U[k + 1][j][e]; if (len3(d) > jump) { jump = len3(d); strcpy(jn, B->name); } }
    }
    if (soft) for (int k = 0; k < nk; k++) for (int j = 0; j < K; j++) for (int e = 0; e < 3; e++) B->m[k][j * 12 + e * 4 + 3] += B->U[k][j][e];
    free(W); free(D); free(O); free(st); free(to);
  }
  printf("through %.0f mm2 per position", before / nk); if (!measure) printf(", now %.0f, largest lift %.1f mm, least even %.1f mm (%s)", after / nk, lift, jump, jn); printf("\n");
  qsort(T, np, sizeof(Tab), cmpT);
  for (int p = 0; p < np && p < 12 && T[p].left / nk > 5; p++) printf("   %-30s through %-30s %5.0f mm2 to %4.1f mm, now %5.0f to %4.1f\n", g[T[p].a].name, g[T[p].b].name, T[p].area / nk, T[p].deep, T[p].left / nk, T[p].dleft);
  if (measure) return 0;
  for (int e = 0; e < 2; e++) {
    Part *q = e ? &V : &U; if (!q->nk) continue; f = fo(argv[at + 2 + 3 * e], "wb"); wri(f, nc); wri(f, q->nk);
    for (int i = 0; i < nc; i++) { wri(f, q->rigid[i]); if (q->rigid[i] == -1) { size_t n = (size_t)g[i].K * q->nk * 12; for (size_t k = 3; k < n; k += 4) q->sol[i][k] /= 1000; wr(f, q->sol[i], n * 4); } }
    fclose(f);
  }
  return 0;
}
