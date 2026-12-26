// Last pass over a solved movement: makes sure that nothing that lies under a muscle comes out through it.
//
//   clear job.txt skin.bin track.trk in.sol out.sol [-m]
//
// The solver keeps muscles apart at their nodes, which lie one to two centimetres apart. What the eye sees is
// the skin between them. Here the surfaces themselves are compared, moved exactly as the app moves them. At
// rest every surface point of a deep muscle or bone looks outwards along its normal: where it meets the far
// side of a more superficial muscle it is covered by it. While moving it has to stay covered. Where it does
// not, the superficial muscle is lifted by the few missing millimetres. With -m nothing is changed, the
// result is only measured. Muscles are taken from deep to superficial, in the order of the job file.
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
  f3 *px, *pn; float *m; f3 *U;
  int *nb; // eight neighbours on the surface per point
  Hash h; float lo[3], hi[3], l0[3], h0[3];
} S;
typedef struct { int a, b, cnt; int8_t *f; float *gap; } Pair; // f: 1 covered at rest, 2 next to covered, -1 lies over it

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
static int cover(const S *b, const f3 *bx, const f3 *bn, const Hash *h, const float *p, const float *n, float t0, float t1, float *t) {
  float c[3], r = 0.5f * (t1 - t0) + 2, m = 0.5f * (t0 + t1), lat = 1.15f * b->step + 0.4f; int A[3], B[3], best = -1; float bv = 1e9;
  for (int k = 0; k < 3; k++) {
    c[k] = p[k] + n[k] * m; float e = fabsf(n[k]) * r + lat; int nk = k == 0 ? h->nx : k == 1 ? h->ny : h->nz;
    A[k] = (int)floorf((c[k] - e - h->lo[k]) / h->g); B[k] = (int)floorf((c[k] + e - h->lo[k]) / h->g); if (A[k] < 0) A[k] = 0; if (B[k] >= nk) B[k] = nk - 1; if (A[k] > B[k]) return -1;
  }
  for (int z = A[2]; z <= B[2]; z++) for (int y = A[1]; y <= B[1]; y++) for (int x = A[0]; x <= B[0]; x++) for (int i = h->head[((size_t)z * h->ny + y) * h->nx + x]; i >= 0; i = h->next[i]) {
    float fa = dot3(bn[i], n); if (fa < 0.35f) continue;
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

// who covers whom at rest
static void relations(void) {
  P = malloc((size_t)ng * nc * sizeof(Pair));
  for (int b = 0; b < nc; b++) {
    S *B = g + b; Hash h; hbuild(&h, B->x, B->ns, fmaxf(3, 1.5f * B->step));
    for (int a = 0; a < ng; a++) {
      S *A = g + a; if ((a < nc && a >= b) || !A->ns) continue; int far = 0; for (int k = 0; k < 3; k++) if (A->l0[k] > B->h0[k] + 25 || B->l0[k] > A->h0[k] + 25) far = 1; if (far) continue;
      Pair q = {a, b, 0, calloc(A->ns, 1), calloc(A->ns, 4)}; int up = 0, *qu = malloc(A->ns * 4), *from = malloc(A->ns * 4), qn = 0; uint8_t *hop = calloc(A->ns, 1);
      for (int i = 0; i < A->ns; i++) {
        int out = 0; for (int k = 0; k < 3; k++) if (A->x[i][k] < B->l0[k] - FARR || A->x[i][k] > B->h0[k] + FARR) out = 1; if (out) continue;
        float t; int s = -1;
        // look step by step so that the nearest far side is found first
        for (float t0 = -1.2f; t0 < FARR && s < 0; t0 += 9) s = cover(B, B->x, B->n, &h, A->x[i], A->n[i], t0, t0 + 9, &t);
        if (s >= 0) { q.f[i] = 1; q.gap[i] = t; q.cnt++; qu[qn++] = i; }
        else if (cover(B, B->x, B->n, &h, A->x[i], A->n[i], -DEEP, -1.2f, &t) >= 0 || cover(B, B->x, B->n, &h, A->x[i], A->n[i], -FARR, -DEEP, &t) >= 0) { q.f[i] = -1; up++; qu[qn++] = i; }
      }
      if (q.cnt < 6 || up > 0.6f * q.cnt || (q.cnt * A->step * A->step < 150 && q.cnt < 0.08f * A->ns)) { // edges that only touch do not count
        free(q.f); free(q.gap); free(qu); free(from); free(hop); continue; }
      int reach = 45 / A->step; if (reach > 60) reach = 60;
      for (int e = 0; e < qn; e++) from[qu[e]] = qu[e];
      // points beside the covered ones may slide under it: they inherit the relation as long as they face the same way
      for (int e = 0; e < qn; e++) { int i = qu[e]; if (hop[i] >= reach) continue; for (int k = 0; k < 8; k++) { int j = A->nb[i * 8 + k]; if (j < 0 || q.f[j] || dot3(A->n[j], A->n[from[i]]) < 0.55f) continue; q.f[j] = q.f[i] > 0 ? 2 : -2; q.gap[j] = 99; from[j] = from[i]; hop[j] = hop[i] + 1; qu[qn++] = j; } }
      free(qu); free(from); free(hop); P[np++] = q;
    }
    hfree(&h);
  }
}

static void pose(S *a, const float *M) { // M: segment matrices of this position, mm
  a->lo[0] = a->lo[1] = a->lo[2] = 1e9; a->hi[0] = a->hi[1] = a->hi[2] = -1e9;
  for (int i = 0; i < a->ns; i++) {
    float m[12];
    if (a->rigid >= 0) memcpy(m, M + a->rigid * 12, 48);
    else { memset(m, 0, 48); for (int k = 0; k < 4; k++) { float w = a->w[i * 4 + k]; if (w <= 0) continue; int j = a->idx[i * 4 + k]; const float *q = a->m + j * 12; for (int e = 0; e < 12; e++) m[e] += w * q[e]; for (int e = 0; e < 3; e++) m[e * 4 + 3] += w * a->U[j][e]; } }
    xf(m, a->x[i], a->px[i]);
    const float *n = a->n[i]; float *o = a->pn[i];
    o[0] = (m[5] * m[10] - m[6] * m[9]) * n[0] + (m[6] * m[8] - m[4] * m[10]) * n[1] + (m[4] * m[9] - m[5] * m[8]) * n[2];
    o[1] = (m[2] * m[9] - m[1] * m[10]) * n[0] + (m[0] * m[10] - m[2] * m[8]) * n[1] + (m[1] * m[8] - m[0] * m[9]) * n[2];
    o[2] = (m[1] * m[6] - m[2] * m[5]) * n[0] + (m[2] * m[4] - m[0] * m[6]) * n[1] + (m[0] * m[5] - m[1] * m[4]) * n[2];
    norm3(o);
    for (int k = 0; k < 3; k++) { if (a->px[i][k] < a->lo[k]) a->lo[k] = a->px[i][k]; if (a->px[i][k] > a->hi[k]) a->hi[k] = a->px[i][k]; }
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

int main(int argc, char **argv) {
  if (argc < 6) return 1;
  int measure = argc > 6 && !strcmp(argv[6], "-m"), IT = measure ? 0 : 14;
  FILE *f = fo(argv[1], "r"); char line[4096]; int thin[256] = {0};
  char (*names)[80] = calloc(256, 80); int nn = 0, on = 0;
  while (fgets(line, sizeof line, f)) { if (!strncmp(line, "clusters", 8)) { on = 1; continue; } if (on && nn < 256) { const char *t = strstr(line, " touch "); thin[nn] = t && atoi(t + 7) == 0; sscanf(line, "%79s", names[nn++]); } }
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
  for (int i = 0; i < ng; i++) {
    S *a = g + i; for (int k = 0; k < 3; k++) { a->l0[k] = 1e9; a->h0[k] = -1e9; }
    for (int j = 0; j < a->ns; j++) for (int k = 0; k < 3; k++) { if (a->x[j][k] < a->l0[k]) a->l0[k] = a->x[j][k]; if (a->x[j][k] > a->h0[k]) a->h0[k] = a->x[j][k]; }
    a->px = malloc(a->ns * 12 + 12); a->pn = malloc(a->ns * 12 + 12); a->U = calloc(a->K + 1, 12); neighbours(a);
  }
  relations();
  f = fo(argv[3], "rb"); int nstep = rdi(f), ns2 = rdi(f), nkey = rdi(f), *keys = rdn(f, nkey * 4); float *M = rdn(f, (size_t)nstep * ns2 * 48); fclose(f);
  for (size_t i = 0; i < (size_t)nstep * ns2; i++) for (int k = 3; k < 12; k += 4) M[i * 12 + k] *= 1000;
  f = fo(argv[4], "rb"); if (rdi(f) != nc || rdi(f) != nkey) { fprintf(stderr, "solution does not fit\n"); return 2; }
  float **sol = calloc(nc, sizeof(float *));
  for (int i = 0; i < nc; i++) { g[i].rigid = rdi(f); if (g[i].rigid == -1) { size_t n = (size_t)g[i].K * nkey * 12; sol[i] = rdn(f, n * 4); for (size_t k = 3; k < n; k += 4) sol[i][k] *= 1000; } }
  fclose(f);
  const char *why = getenv("RIG_WHY"); // RIG_WHY=deep clear ... -m superficial position: list the points
  Tab *T = calloc(np, sizeof(Tab)); for (int p = 0; p < np; p++) { T[p].a = P[p].a; T[p].b = P[p].b; }
  float before = 0, after = 0, lift = 0, *la = calloc(np, 4), *ld = calloc(np, 4);
  for (int k = 0; k < nkey; k++) {
    const float *Mk = M + (size_t)keys[k] * ns2 * 12; float b0 = 0, a0 = 0;
    for (int i = 0; i < ng; i++) {
      S *a = g + i; a->live = a->ns && (a->bone || a->rigid != -2); if (!a->live) continue;
      if (a->bone) { pose(a, Mk); continue; }
      if (sol[i]) a->m = sol[i] + (size_t)k * a->K * 12;
    }
    for (int b = 0; b < nc; b++) {
      S *B = g + b; if (!B->live) continue; int soft = B->rigid == -1 && IT > 0;
      float *W = calloc(B->K, 4); f3 *D = calloc(B->K, 12), *V = calloc(B->K, 12); int *deg = calloc(B->K, 4);
      for (int it = 0;; it++) {
        pose(B, Mk); hbuild(&B->h, B->px, B->ns, fmaxf(3, 1.5f * B->step)); memset(W, 0, B->K * 4); memset(D, 0, B->K * 12); float area = 0; int bad = 0;
        for (int p = 0; p < np; p++) {
          Pair *q = P + p; if (q->b != b || !g[q->a].live) continue; la[p] = ld[p] = 0; S *A = g + q->a;
          if (A->rigid >= 0 && A->rigid == B->rigid) continue;
          int far = 0; for (int e = 0; e < 3; e++) if (A->lo[e] > B->hi[e] + 3 || B->lo[e] > A->hi[e] + 3) far = 1; if (far) continue;
          float ar = 0, dp = 0;
          for (int i = 0; i < A->ns; i++) {
            if (q->f[i] <= 0) continue; int out = 0; for (int e = 0; e < 3; e++) if (A->px[i][e] < B->lo[e] - 3 || A->px[i][e] > B->hi[e] + 3) out = 1; if (out) continue;
            float want = fminf(q->gap[i], MG), t; if (want < -1) continue;
            int s = cover(B, B->px, B->pn, &B->h, A->px[i], A->pn[i], B->thin ? -THIN : -DEEP, want, &t); if (s < 0) continue;
            float t2; if (cover(B, B->px, B->pn, &B->h, A->px[i], A->pn[i], want, FARR + 6, &t2) >= 0) continue; // another layer covers it
            if (why && t < want - 1.0f && !strcmp(why, A->name) && strstr(argv[7], B->name) && it == 0 && k == atoi(argv[8])) printf("P %d f %d gap %.1f t %.1f at %.0f %.0f %.0f n %.2f %.2f %.2f rest %.0f %.0f %.0f hit %.0f %.0f %.0f n %.2f %.2f %.2f\n", i, q->f[i], q->gap[i], t, A->px[i][0], A->px[i][1], A->px[i][2], A->pn[i][0], A->pn[i][1], A->pn[i][2], A->x[i][0], A->x[i][1], A->x[i][2], B->px[s][0], B->px[s][1], B->px[s][2], B->pn[s][0], B->pn[s][1], B->pn[s][2]);
            if (t < want - 1.0f) { float e = A->step * A->step; ar += e; dp = fmaxf(dp, want - t); }
            if (!soft) continue;
            for (int e = 0; e < 4; e++) { float w = B->w[s * 4 + e]; int j = B->idx[s * 4 + e]; if (w <= 0 || B->fixed[j]) continue; w *= w; W[j] += w; for (int c = 0; c < 3; c++) D[j][c] += w * (want - t) * B->pn[s][c]; } bad++;
          }
          area += ar; if (it == 0) { T[p].area += ar; T[p].deep = fmaxf(T[p].deep, dp); } la[p] = ar; ld[p] = dp;
        }
        hfree(&B->h);
        if (it == 0) b0 += area;
        if (!soft || it >= IT || !bad) { a0 += area; for (int p = 0; p < np; p++) if (P[p].b == b) { T[p].left += la[p]; T[p].dleft = fmaxf(T[p].dleft, ld[p]); } break; }
        for (int j = 0; j < B->K; j++) if (W[j] > 0) { float d[3] = {D[j][0] / W[j], D[j][1] / W[j], D[j][2] / W[j]}, l = len3(d), c0 = l > 5 ? 5 / l : 1; for (int c = 0; c < 3; c++) B->U[j][c] += c0 * d[c]; l = len3(B->U[j]); if (l > LIFT(B)) for (int c = 0; c < 3; c++) B->U[j][c] *= LIFT(B) / l; }
        if (it < IT - 4) {
          memset(V, 0, B->K * 12); memset(deg, 0, B->K * 4);
          for (int l = 0; l < B->nl; l++) { int i = B->link[l * 2], j = B->link[l * 2 + 1]; for (int c = 0; c < 3; c++) { V[i][c] += B->U[j][c]; V[j][c] += B->U[i][c]; } deg[i]++; deg[j]++; }
          for (int j = 0; j < B->K; j++) if (deg[j] && !B->fixed[j]) for (int c = 0; c < 3; c++) B->U[j][c] += 0.3f * (V[j][c] / deg[j] - B->U[j][c]);
        }
      }
      free(W); free(D); free(V); free(deg);
      if (soft) for (int j = 0; j < B->K; j++) { lift = fmaxf(lift, len3(B->U[j])); for (int c = 0; c < 3; c++) B->m[j * 12 + c * 4 + 3] += B->U[j][c]; memset(B->U[j], 0, 12); }
    }
    before += b0; after += a0; if (getenv("RIG_DEBUG")) printf("  position %d: %.0f, then %.0f\n", k, b0, a0);
  }
  printf("through %.0f mm2 per position%s", before / nkey, measure ? "" : ""); if (!measure) printf(", now %.0f, largest lift %.1f mm", after / nkey, lift); printf("\n");
  qsort(T, np, sizeof(Tab), cmpT);
  for (int p = 0; p < np && p < 10 && T[p].left / nkey > 5; p++) printf("   %-30s through %-30s %5.0f mm2 to %4.1f mm, now %5.0f to %4.1f\n", g[T[p].a].name, g[T[p].b].name, T[p].area / nkey, T[p].deep, T[p].left / nkey, T[p].dleft);
  if (measure) return 0;
  f = fo(argv[5], "wb"); wri(f, nc); wri(f, nkey);
  for (int i = 0; i < nc; i++) { wri(f, g[i].rigid); if (g[i].rigid == -1) { size_t n = (size_t)g[i].K * nkey * 12; for (size_t k = 3; k < n; k += 4) sol[i][k] /= 1000; wr(f, sol[i], n * 4); } }
  fclose(f);
  return 0;
}
