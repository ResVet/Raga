// Structures without a simulation of their own (ligaments, vessels, nerves, fasciae, skin, organs) are carried
// by the bones and muscles beside them:
//
//   follow in.bin skin.bin out.bin
//
// Each group of structures gets nodes spread over its surface, linked where their areas touch. For every node
// the tissue it lies on is looked up: bones, or the skin nodes of the muscles (samples.mjs). Ligaments and the
// like only look at bones and share themselves out between them by distance; the muscles round the mouth open with
// the jaw, the upper lip stays with the skull and the lower one goes with the mandible; everything else holds on to
// whatever is nearest. The weights are then evened out along the structure so that it bends in a curve.
#include "rig.h"

#define KD 6      // drivers kept per node
#define MD 24     // while working
#define LEFT 32768

typedef struct { float x[3]; int seg; int id[4]; float w[4]; } Tissue; // seg >= 0: bone, otherwise four nodes
static Tissue *T; static int nT, nS, nN; // samples, segments, muscle nodes
static uint8_t *mid; // segment lies on the midline
typedef struct { int nx, ny, nz; float g, lo[3]; int *head, *next; } Hash;

static void hbuild(Hash *h, const float *p, int st, int n, float g) {
  float hi[3] = {-1e9, -1e9, -1e9}; h->g = g; h->lo[0] = h->lo[1] = h->lo[2] = 1e9;
  #define AT(i) ((const float *)((const char *)p + (size_t)(i) * st))
  for (int i = 0; i < n; i++) for (int c = 0; c < 3; c++) { float x = AT(i)[c]; if (x < h->lo[c]) h->lo[c] = x; if (x > hi[c]) hi[c] = x; }
  h->nx = (int)((hi[0] - h->lo[0]) / g) + 2; h->ny = (int)((hi[1] - h->lo[1]) / g) + 2; h->nz = (int)((hi[2] - h->lo[2]) / g) + 2;
  size_t N = (size_t)h->nx * h->ny * h->nz; h->head = malloc(N * 4); memset(h->head, 255, N * 4); h->next = malloc(n * 4 + 4);
  for (int i = 0; i < n; i++) { const float *q = AT(i); size_t k = ((size_t)(int)((q[2] - h->lo[2]) / g) * h->ny + (int)((q[1] - h->lo[1]) / g)) * h->nx + (int)((q[0] - h->lo[0]) / g); h->next[i] = h->head[k]; h->head[k] = i; }
}
static void hfree(Hash *h) { free(h->head); free(h->next); }
#define EACH(h, c, r, i) \
  for (int z_ = (int)fmaxf(0, floorf(((c)[2] - (r) - (h)->lo[2]) / (h)->g)); z_ <= (int)fminf((h)->nz - 1, floorf(((c)[2] + (r) - (h)->lo[2]) / (h)->g)); z_++) \
  for (int y_ = (int)fmaxf(0, floorf(((c)[1] - (r) - (h)->lo[1]) / (h)->g)); y_ <= (int)fminf((h)->ny - 1, floorf(((c)[1] + (r) - (h)->lo[1]) / (h)->g)); y_++) \
  for (int x_ = (int)fmaxf(0, floorf(((c)[0] - (r) - (h)->lo[0]) / (h)->g)); x_ <= (int)fminf((h)->nx - 1, floorf(((c)[0] + (r) - (h)->lo[0]) / (h)->g)); x_++) \
  for (int i = (h)->head[((size_t)z_ * (h)->ny + y_) * (h)->nx + x_]; i >= 0; i = (h)->next[i])

typedef struct { int d[MD]; float w[MD]; int n; } Mix;
static void put(Mix *m, int d, float w) {
  for (int i = 0; i < m->n; i++) if (m->d[i] == d) { m->w[i] += w; return; }
  if (m->n < MD) { m->d[m->n] = d; m->w[m->n++] = w; return; }
  int k = 0; for (int i = 1; i < MD; i++) if (m->w[i] < m->w[k]) k = i;
  if (m->w[k] < w) { m->d[k] = d; m->w[k] = w; }
}
static void trim(Mix *m, int keep) {
  for (int i = 0; i < m->n; i++) for (int j = i + 1; j < m->n; j++) if (m->w[j] > m->w[i]) { float w = m->w[i]; m->w[i] = m->w[j]; m->w[j] = w; int d = m->d[i]; m->d[i] = m->d[j]; m->d[j] = d; }
  if (m->n > keep) m->n = keep;
  float s = 0; for (int i = 0; i < m->n; i++) s += m->w[i]; for (int i = 0; i < m->n; i++) m->w[i] /= s;
}

static Hash hB, hA; static Tissue *B; static int nB; // bones only, everything
// distance to every bone segment near a point (both halves of the body)
static void bones(const float *x, float *best) {
  for (float r = 0.02f; r < 0.4f; r *= 1.7f) {
    int hit = 0;
    for (int s = 0; s < 2; s++) { float q[3] = {s ? -x[0] : x[0], x[1], x[2]}; EACH(&hB, q, r, i) { float d = dist3(B[i].x, q); if (d > r) continue; int k = B[i].seg + (s && !mid[B[i].seg] ? nS : 0); if (d < best[k]) best[k] = d; hit = 1; } }
    float m = 1e9; for (int k = 0; k < 2 * nS; k++) m = fminf(m, best[k]);
    if (hit && r > m * 2.6f + 0.006f) return;
  }
}
static void ligament(const float *x, Mix *m, float *best) {
  for (int k = 0; k < 2 * nS; k++) best[k] = 1e9; bones(x, best);
  float dm = 1e9; for (int k = 0; k < 2 * nS; k++) dm = fminf(dm, best[k]);
  for (int k = 0; k < 2 * nS; k++) if (best[k] < dm * 2.6f + 0.004f) { float d = best[k] + 0.0006f; put(m, k < nS ? k : (k - nS) | LEFT, 1 / (d * d)); }
}
// Round the mouth: a sharp change from skull to mandible between the lips, a gradual one from its corner over the cheek.
#define CORNER 0.022f // from the midline, m
#define SLIT 1.530f   // height of the opening
static void mouth(const float *x, int skull, int jaw, Mix *m) {
  float d = fmaxf(0, fabsf(x[0]) - CORNER), s = 0.005f + 0.85f * d, f = clampf((SLIT + 0.3f * d - x[1]) / (2 * s) + 0.5f, 0, 1); f = f * f * (3 - 2 * f);
  if (f < 0.999f) put(m, skull, 1 - f); if (f > 0.001f) put(m, jaw, f);
}
static void lying(const float *x, float reach, Mix *m) {
  float dm = 1e9;
  for (float r = 0.008f; r < 0.3f && dm > r; r *= 1.8f) for (int s = 0; s < 2; s++) { float q[3] = {s ? -x[0] : x[0], x[1], x[2]}; EACH(&hA, q, r, i) { float d = dist3(T[i].x, q); if (d < dm) dm = d; } }
  float r = dm + reach;
  for (int s = 0; s < 2; s++) {
    float q[3] = {s ? -x[0] : x[0], x[1], x[2]};
    EACH(&hA, q, r, i) {
      float d = dist3(T[i].x, q); if (d >= r) continue; float w = 1 - (d - dm) / reach; w *= w;
      if (T[i].seg >= 0) put(m, T[i].seg | (s && !mid[T[i].seg] ? LEFT : 0), w);
      else for (int k = 0; k < 4; k++) if (T[i].w[k] > 0.02f) put(m, (nS + T[i].id[k]) | (s ? LEFT : 0), w * T[i].w[k]);
    }
  }
}

// at: the point in each cell. hit: for one structure after the other the points in the cells that it runs through. A
// small structure that lies on another one, a nail on its finger, may have none but those of the other.
typedef struct { float *x; int *own; int n, cap; float cell; uint64_t *key; size_t mask, used; int *at, *last, *hit, nh, ch, who; } Pts;
static void add(const float *p, int tri, void *u) {
  Pts *s = u; (void)tri; int64_t a = (int64_t)floorf(p[0] / s->cell), b = (int64_t)floorf(p[1] / s->cell), c = (int64_t)floorf(p[2] / s->cell);
  uint64_t k = ((uint64_t)(a + 4096) << 40 | (uint64_t)(b + 4096) << 20 | (uint64_t)(c + 4096)) + 1, h = k * 0x9E3779B97F4A7C15ull >> 20;
  for (;; h++) { h &= s->mask; if (s->key[h] == k || !s->key[h]) break; }
  if (!s->key[h]) {
    s->key[h] = k; s->at[h] = s->n; if (s->n == s->cap) { s->cap *= 2; s->x = realloc(s->x, s->cap * 12ull); s->last = realloc(s->last, s->cap * 4ull); }
    memcpy(s->x + s->n * 3, p, 12); s->last[s->n++] = -1;
  }
  int i = s->at[h]; if (s->last[i] == s->who) return;
  s->last[i] = s->who; if (s->nh == s->ch) s->hit = realloc(s->hit, (s->ch = s->ch * 2 + 4096) * 4ull); s->hit[s->nh++] = i;
}

int main(int argc, char **argv) {
  if (argc < 4) return 1;
  // tissue: muscles with their nodes, then bones
  FILE *f = fo(argv[2], "rb"); int nc = rdi(f); int cap = 1 << 20; T = malloc(cap * sizeof(Tissue));
  for (int c = 0; c < nc; c++) {
    int K = rdi(f), nl = rdi(f), ns = rdi(f); rdf(f); fseek(f, K * 16l + nl * 8l, SEEK_CUR);
    float *x = rdn(f, ns * 12), *n = rdn(f, ns * 12); int *id = rdn(f, ns * 16); float *w = rdn(f, ns * 16);
    while (nT + ns > cap) T = realloc(T, (cap *= 2) * sizeof(Tissue));
    for (int i = 0; i < ns; i++) { Tissue *t = T + nT++; memcpy(t->x, x + i * 3, 12); t->seg = -1; for (int k = 0; k < 4; k++) { t->id[k] = nN + id[i * 4 + k]; t->w[k] = w[i * 4 + k]; } }
    nN += K; free(x); free(n); free(id); free(w);
  }
  nS = rdi(f); mid = calloc(nS, 1); int b0 = nT;
  for (int s = 0; s < nS; s++) {
    int ns = rdi(f); float *x = rdn(f, ns * 12), *n = rdn(f, ns * 12); int l = 0;
    while (nT + ns > cap) T = realloc(T, (cap *= 2) * sizeof(Tissue));
    for (int i = 0; i < ns; i++) { Tissue *t = T + nT++; memcpy(t->x, x + i * 3, 12); t->seg = s; l += x[i * 3] > 0.004f; }
    mid[s] = l > ns / 5 || !ns; free(x); free(n);
  }
  fclose(f); B = T + b0; nB = nT - b0; hbuild(&hB, B->x, sizeof(Tissue), nB, 0.008f); hbuild(&hA, T->x, sizeof(Tissue), nT, 0.008f);
  float *best = malloc(nS * 8);
  f = fo(argv[1], "rb"); FILE *g = fo(argv[3], "wb"); int ng = rdi(f), skull = rdi(f), jaw = rdi(f); wri(g, ng); long tot = 0;
  for (int q = 0; q < ng; q++) {
    int lig = rdi(f); float hmin = rdf(f), hmax = rdf(f); int nm = rdi(f), even = rdi(f);
    Pts P = {0}; P.cell = hmin * 0.3f; P.cap = 4096; P.x = malloc(P.cap * 12ull); P.mask = (1u << 22) - 1; P.key = calloc(P.mask + 1, 8); P.at = malloc((P.mask + 1) * 4); P.last = malloc(P.cap * 4ull); int *from = malloc((nm + 1) * 4); from[0] = 0;
    for (int m = 0; m < nm; m++) {
      int nv = rdi(f), nt = rdi(f); float *p = rdn(f, nv * 12); uint32_t *t = rdn(f, nt * 12); P.who = m;
      for (int i = 0; i < nt; i++) sample_tri(p + t[i * 3] * 3, p + t[i * 3 + 1] * 3, p + t[i * 3 + 2] * 3, P.cell, i, add, &P);
      free(p); free(t); from[m + 1] = P.nh;
    }
    free(P.key); free(P.at); free(P.last); int n = P.n; float *x = P.x; const float st = P.cell * 2.1f;
    Hash h; hbuild(&h, x, 12, n, st);
    // spacing of the nodes: closer beside small bones
    float *sp = malloc(n * 4); for (int i = 0; i < n; i++) sp[i] = hmax;
    if (hmin < hmax * 0.95f) { for (int i = 0; i < n; i++) { for (int k = 0; k < 2 * nS; k++) best[k] = 1e9; float d = 1e9; int s = -1; for (int a = 0; a < 2; a++) { float y[3] = {a ? -x[i * 3] : x[i * 3], x[i * 3 + 1], x[i * 3 + 2]}; EACH(&hB, y, 0.03f, j) { float e = dist3(B[j].x, y); if (e < d) { d = e; s = B[j].seg; } } }
        static float *ext; if (!ext) { ext = calloc(nS, 4); for (int k = 0; k < nS; k++) { float a[3] = {1e9, 1e9, 1e9}, b[3] = {-1e9, -1e9, -1e9}; for (int j = 0; j < nB; j++) if (B[j].seg == k) for (int c = 0; c < 3; c++) { a[c] = fminf(a[c], B[j].x[c]); b[c] = fmaxf(b[c], B[j].x[c]); } ext[k] = fmaxf(b[0] - a[0], fmaxf(b[1] - a[1], b[2] - a[2])); } }
        if (s >= 0) sp[i] = hmin + (hmax - hmin) * clampf((ext[s] - 0.03f) / 0.12f, 0, 1); } }
    // nodes: farthest first, distances measured along the surface
    float *D = malloc(n * 4); int *own = malloc(n * 4); for (int i = 0; i < n; i++) { D[i] = 1e9; own[i] = -1; }
    int K = 0, kc = 256, *nd = malloc(kc * 4); Heap H = {0};
    for (int seed = 0;;) {
      // next: the point worst served, relative to the spacing wanted there; unreached parts come first
      int b = -1; float bv = 1; if (seed < n) { while (seed < n && own[seed] >= 0) seed++; if (seed < n) b = seed; }
      if (b < 0) { for (int i = 0; i < n; i++) if (D[i] > sp[i] * bv) { bv = D[i] / sp[i]; b = i; } if (b < 0) break; }
      if (K == kc) nd = realloc(nd, (kc *= 2) * 4);
      nd[K] = b; D[b] = 0; own[b] = K; hpush(&H, 0, b, K);
      while (H.n) { HItem e = hpop(&H); if (e.d > D[e.v] || own[e.v] != K) continue; const float *c = x + e.v * 3; EACH(&h, c, st, i) { float d = dist3(x + i * 3, c); if (d > st) continue; d += e.d; if (d < D[i]) { D[i] = d; own[i] = K; hpush(&H, d, i, K); } } }
      K++; if (K > 60000) break;
    }
    // links where the areas of two nodes touch
    int *deg = calloc(K, 4), lc = K * 8 + 8, nl = 0, *lk = malloc(lc * 8); uint64_t mk = 1; while (mk < (uint64_t)K * 64 + 64) mk *= 2; uint64_t *seen = calloc(mk, 8);
    for (int i = 0; i < n; i++) { const float *c = x + i * 3; EACH(&h, c, st, j) { if (own[j] <= own[i] || dist3(x + j * 3, c) > st) continue; uint64_t k = ((uint64_t)own[i] << 32 | own[j]) + 1, z = k * 0x9E3779B97F4A7C15ull >> 24; int old = 0; for (;; z++) { z &= mk - 1; if (seen[z] == k) { old = 1; break; } if (!seen[z]) break; } if (old) continue; seen[z] = k; if (nl == lc) lk = realloc(lk, (lc *= 2) * 8); lk[nl * 2] = own[i]; lk[nl * 2 + 1] = own[j]; nl++; deg[own[i]]++; deg[own[j]]++; } }
    // what carries them
    Mix *W = calloc(K, sizeof(Mix)), *V = malloc(K * sizeof(Mix));
    for (int k = 0; k < K; k++) { const float *c = x + nd[k] * 3; if (lig == 2) mouth(c, skull, jaw, W + k); else if (lig) ligament(c, W + k, best); else lying(c, fmaxf(0.004f, 0.5f * sp[nd[k]]), W + k); trim(W + k, 12); }
    for (int r = 0; r < even; r++) {
      for (int k = 0; k < K; k++) { V[k] = W[k]; for (int i = 0; i < V[k].n; i++) V[k].w[i] *= 0.5f; }
      for (int l = 0; l < nl; l++) for (int s = 0; s < 2; s++) { int a = lk[l * 2 + s], b = lk[l * 2 + 1 - s]; for (int i = 0; i < W[b].n; i++) put(V + a, W[b].d[i], 0.5f * W[b].w[i] / deg[a]); }
      for (int k = 0; k < K; k++) { trim(V + k, 12); W[k] = V[k]; }
    }
    wri(g, K); wri(g, nl);
    for (int k = 0; k < K; k++) wr(g, x + nd[k] * 3, 12);
    wr(g, lk, nl * 8);
    for (int k = 0; k < K; k++) { trim(W + k, KD); int left = 255; uint8_t w[KD] = {0}; uint16_t d[KD] = {0}; for (int i = W[k].n - 1; i >= 0; i--) { d[i] = W[k].d[i]; w[i] = i ? (int)(W[k].w[i] * 255 + 0.5f) : left; left -= w[i]; } wr(g, d, sizeof d); wr(g, w, sizeof w); }
    // nodes of each structure, to know what has to move for it
    for (int m = 0; m < nm; m++) { uint8_t *u = calloc(K + 1, 1); int c = 0; for (int i = from[m]; i < from[m + 1]; i++) { int o = own[P.hit[i]]; if (!u[o]) { u[o] = 1; c++; } } wri(g, c); for (int k = 0; k < K; k++) if (u[k]) wri(g, k); free(u); }
    tot += K; free(x); free(sp); free(D); free(own); free(nd); free(deg); free(lk); free(seen); free(W); free(V); free(from); free(P.hit); free(H.a); hfree(&h);
  }
  fclose(f); fclose(g); printf("%d groups, %ld nodes\n", ng, tot);
  return 0;
}
