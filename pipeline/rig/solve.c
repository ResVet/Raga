// Works out how every muscle deforms while the skeleton goes through one movement.
//
//   solve job.txt track.bin out.bin [cluster ...]
//
// Each muscle is a cloud of linked nodes (nodes.c). Its ends ride on the bones. In between it looks for the
// shape with the least distortion ("as rigid as possible" elasticity with smooth rotations), measured not
// against its shape at rest but against a contracted or stretched version of it: the fleshy part takes up the
// change of length evenly along its fibres and keeps its volume, tendons keep their length. The muscle cannot
// enter bones or the muscles underneath, and long tendons are held down by their pulleys.
#include "rig.h"

#define MAXSEG 160
typedef struct { int nx, ny, nz; float lo[3], hi[3], vx; int16_t *d; float c[3], r; } Sdf;
typedef struct {
  char name[80];
  int n, ne, sheet, npull, pull[48], hull, nohit, rigid, side;
  float tension, tstiff, smooth;
  f3 *X, *Nn, *Nx, *fib, *nrm, *bi;
  float *vol, *tf, *half, *off, *two, *flat, *bd, *aw, *au, *wd, *h, *u;
  int *aA, *aB, *aC;
  int *st, *adj; float *w; // links, both directions
  int K, nsa, *sk, *sadj;
  f3 *xs; float *Rs, *Fs; // positions, rotations and deformation at each step
  int *tn; float *tw;     // links to nodes of another cluster (4 per node)
} Cl;

static int nseg, nstep, nkey, *keys;
static float *M; // nstep x nseg x 12, millimetres
static Sdf *G; static int nsdf, hullSdf = -1, hullSeg = 0;
static char segName[MAXSEG][32];

static float pscale = 1000;
static inline const float *seg(int step, int s) { return M + ((size_t)step * nseg + s) * 12; }

// value and gradient of a distance field at a point in the segment's rest frame; 0 when far away
static inline int sample(const Sdf *s, const float *p, float *val, float *gr) {
  if (!s->d) return 0;
  float q[3]; int i[3];
  for (int c = 0; c < 3; c++) { if (p[c] <= s->lo[c] || p[c] >= s->hi[c]) return 0; q[c] = (p[c] - s->lo[c]) / s->vx - 0.5f; i[c] = (int)floorf(q[c]); q[c] -= i[c]; }
  if (i[0] < 0 || i[1] < 0 || i[2] < 0 || i[0] >= s->nx - 1 || i[1] >= s->ny - 1 || i[2] >= s->nz - 1) return 0;
  const int16_t *d = s->d + ((size_t)i[2] * s->ny + i[1]) * s->nx + i[0]; size_t Y = s->nx, Z = (size_t)s->nx * s->ny;
  float a = q[0], b = q[1], c = q[2];
  float c000 = d[0], c100 = d[1], c010 = d[Y], c110 = d[Y + 1], c001 = d[Z], c101 = d[Z + 1], c011 = d[Z + Y], c111 = d[Z + Y + 1];
  float x00 = c000 + (c100 - c000) * a, x10 = c010 + (c110 - c010) * a, x01 = c001 + (c101 - c001) * a, x11 = c011 + (c111 - c011) * a;
  float y0 = x00 + (x10 - x00) * b, y1 = x01 + (x11 - x01) * b;
  *val = (y0 + (y1 - y0) * c) * 0.01f;
  if (gr) {
    gr[0] = ((c100 - c000) * (1 - b) * (1 - c) + (c110 - c010) * b * (1 - c) + (c101 - c001) * (1 - b) * c + (c111 - c011) * b * c);
    gr[1] = (x10 - x00) * (1 - c) + (x11 - x01) * c;
    gr[2] = y1 - y0;
    if (norm3(gr) < 1e-6f) return 0;
  }
  return 1;
}

static void load_cluster(Cl *c, const char *path) {
  FILE *f = fo(path, "rb");
  int n = c->n = rdi(f), ne = c->ne = rdi(f);
  #define AL(p, k) c->p = calloc((size_t)n * (k) + 1, sizeof(*c->p))
  AL(X, 1); AL(Nn, 1); AL(Nx, 1); AL(fib, 1); AL(nrm, 1); AL(bi, 1); AL(vol, 1); AL(tf, 1); AL(half, 1); AL(off, 1); AL(two, 1); AL(flat, 1); AL(bd, 1); AL(aw, 1); AL(au, 1); AL(wd, 1); AL(h, 1); AL(u, 1); AL(aA, 1); AL(aB, 1); AL(aC, 1);
  for (int i = 0; i < n; i++) {
    rd(f, c->X[i], 12); for (int k = 0; k < 3; k++) c->X[i][k] *= pscale;
    c->vol[i] = rdf(f) * 1e9f; c->tf[i] = rdf(f); c->half[i] = rdf(f) * 1000; c->off[i] = rdf(f) * 1000; c->two[i] = rdf(f); c->flat[i] = rdf(f); rd(f, c->Nn[i], 12); rd(f, c->Nx[i], 12); c->bd[i] = rdf(f);
    c->aA[i] = rdi(f); c->aB[i] = rdi(f); c->aw[i] = rdf(f); c->au[i] = rdf(f); c->aC[i] = rdi(f);
  }
  int *a = malloc(ne * 4), *b = malloc(ne * 4); float *w = malloc(ne * 4);
  c->st = calloc(n + 2, 4); c->adj = malloc(ne * 8 + 8); c->w = malloc(ne * 8 + 8);
  for (int e = 0; e < ne; e++) { a[e] = rdi(f); b[e] = rdi(f); w[e] = rdf(f) * 1e6f; c->st[a[e] + 1]++; c->st[b[e] + 1]++; }
  for (int i = 0; i < n; i++) c->st[i + 1] += c->st[i];
  int *fl = calloc(n + 1, 4);
  for (int e = 0; e < ne; e++) {
    float l = dist3(c->X[a[e]], c->X[b[e]]); if (l < 0.3f) l = 0.3f;
    float s = (1 + (c->tstiff - 1) * 0.5f * (c->tf[a[e]] + c->tf[b[e]])) * w[e] / l;
    c->adj[c->st[a[e]] + fl[a[e]]] = b[e]; c->w[c->st[a[e]] + fl[a[e]]++] = s;
    c->adj[c->st[b[e]] + fl[b[e]]] = a[e]; c->w[c->st[b[e]] + fl[b[e]]++] = s;
    c->h[a[e]] += l; c->h[b[e]] += l;
  }
  for (int i = 0; i < n; i++) { int d = c->st[i + 1] - c->st[i]; c->h[i] /= d ? d : 1; for (int k = c->st[i]; k < c->st[i + 1]; k++) c->wd[i] += c->w[k]; if (c->wd[i] <= 0) c->wd[i] = 1; }
  c->K = rdi(f); c->nsa = rdi(f); c->sk = rdn(f, c->K * 4); c->sadj = rdn(f, c->nsa * 8);
  fclose(f); free(a); free(b); free(w); free(fl);
}

static void cg_scalar(const Cl *c, const uint8_t *fix, float *u) {
  int n = c->n; float *r = calloc(n, 4), *p = calloc(n, 4), *q = calloc(n, 4), *z = calloc(n, 4); double rz = 0;
  for (int i = 0; i < n; i++) { if (fix[i]) continue; float s = 0; for (int k = c->st[i]; k < c->st[i + 1]; k++) s += c->w[k] * (u[c->adj[k]] - u[i]); r[i] = s; z[i] = r[i] / c->wd[i]; p[i] = z[i]; rz += r[i] * z[i]; }
  for (int it = 0; it < 3000 && rz > 1e-14; it++) {
    double pq = 0;
    for (int i = 0; i < n; i++) { if (fix[i]) { q[i] = 0; continue; } float s = 0; for (int k = c->st[i]; k < c->st[i + 1]; k++) s += c->w[k] * (p[i] - p[c->adj[k]]); q[i] = s; pq += s * p[i]; }
    if (pq <= 0) break;
    float al = rz / pq; double r2 = 0;
    for (int i = 0; i < n; i++) { if (fix[i]) continue; u[i] += al * p[i]; r[i] -= al * q[i]; z[i] = r[i] / c->wd[i]; r2 += r[i] * z[i]; }
    float be = r2 / rz; rz = r2;
    for (int i = 0; i < n; i++) if (!fix[i]) p[i] = z[i] + be * p[i];
  }
  free(r); free(p); free(q); free(z);
}

// direction of the fibres: along the shortest way from origin to insertion through the tissue
static void fibres(Cl *c) {
  int n = c->n; uint8_t *fix = calloc(n, 1); int n0 = 0, n1 = 0;
  for (int i = 0; i < n; i++) { c->u[i] = 0.5f; if (c->au[i] >= 0) { c->u[i] = c->au[i]; fix[i] = 1; if (c->au[i] < 0.5f) n0++; else n1++; } }
  double cv[6] = {0}, m[3] = {0}; for (int i = 0; i < n; i++) for (int k = 0; k < 3; k++) m[k] += c->X[i][k] / n;
  for (int i = 0; i < n; i++) { double d[3]; for (int k = 0; k < 3; k++) d[k] = c->X[i][k] - m[k]; cv[0] += d[0] * d[0]; cv[1] += d[0] * d[1]; cv[2] += d[0] * d[2]; cv[3] += d[1] * d[1]; cv[4] += d[1] * d[2]; cv[5] += d[2] * d[2]; }
  double w[3]; float V[9]; eig3(cv, w, V);
  if (n0 && n1) cg_scalar(c, fix, c->u); else for (int i = 0; i < n; i++) c->u[i] = V[0] * c->X[i][0] + V[1] * c->X[i][1] + V[2] * c->X[i][2];
  f3 *g = calloc(n, sizeof(f3));
  for (int i = 0; i < n; i++) {
    double A[6] = {0}; float b[3] = {0}, tr;
    for (int k = c->st[i]; k < c->st[i + 1]; k++) { float d[3]; sub3(c->X[c->adj[k]], c->X[i], d); float w0 = c->w[k], du = c->u[c->adj[k]] - c->u[i]; A[0] += w0 * d[0] * d[0]; A[1] += w0 * d[0] * d[1]; A[2] += w0 * d[0] * d[2]; A[3] += w0 * d[1] * d[1]; A[4] += w0 * d[1] * d[2]; A[5] += w0 * d[2] * d[2]; for (int q = 0; q < 3; q++) b[q] += w0 * du * d[q]; }
    tr = 0.02f * (A[0] + A[3] + A[5]) + 1e-6f;
    float B[9] = {A[0] + tr, A[1], A[2], A[1], A[3] + tr, A[4], A[2], A[4], A[5] + tr}, Bi[9];
    if (inv3(B, Bi)) mulv(Bi, b, g[i]);
    norm3(g[i]);
  }
  // even the directions out a little, more so near the ends where the field is distorted
  for (int it = 0; it < 6; it++) {
    f3 *o = malloc(n * sizeof(f3));
    for (int i = 0; i < n; i++) { float s[3] = {g[i][0], g[i][1], g[i][2]}; float sw = c->wd[i]; for (int k = c->st[i]; k < c->st[i + 1]; k++) { const float *q = g[c->adj[k]]; float a = c->w[k] / sw; for (int z = 0; z < 3; z++) s[z] += a * q[z]; } norm3(s); memcpy(o[i], s, 12); }
    memcpy(g, o, n * sizeof(f3)); free(o);
  }
  for (int i = 0; i < n; i++) {
    if (len3(g[i]) < 0.5f) memcpy(g[i], V, 12);
    memcpy(c->fib[i], g[i], 12);
    float nn[3]; memcpy(nn, c->Nx[i], 12); float d = dot3(nn, g[i]); for (int k = 0; k < 3; k++) nn[k] -= d * g[i][k];
    if (norm3(nn) < 1e-3f) { float t[3] = {fabsf(g[i][0]) < 0.8f, fabsf(g[i][0]) >= 0.8f, 0}; cross3(g[i], t, nn); norm3(nn); }
    memcpy(c->nrm[i], nn, 12); cross3(nn, g[i], c->bi[i]);
  }
  free(g); free(fix);
}

// nearest rotation to a matrix, starting from a good guess (Mueller et al. 2016)
static inline void rotfit(const float *A, float *R) {
  for (int it = 0; it < 12; it++) {
    float w[3] = {0, 0, 0}, s = 0;
    for (int k = 0; k < 3; k++) { float r[3] = {R[k], R[3 + k], R[6 + k]}, a[3] = {A[k], A[3 + k], A[6 + k]}, x[3]; cross3(r, a, x); w[0] += x[0]; w[1] += x[1]; w[2] += x[2]; s += dot3(r, a); }
    float q = 1 / (fabsf(s) + 1e-9f); w[0] *= q; w[1] *= q; w[2] *= q;
    float an = len3(w); if (an < 1e-5f) break;
    float c = cosf(an), sn = sinf(an), t = 1 - c, x = w[0] / an, y = w[1] / an, z = w[2] / an;
    float D[9] = {c + x * x * t, x * y * t - z * sn, x * z * t + y * sn, y * x * t + z * sn, c + y * y * t, y * z * t - x * sn, z * x * t - y * sn, z * y * t + x * sn, c + z * z * t};
    mulm(D, R, R);
  }
  // keep it a rotation
  float a[3] = {R[0], R[3], R[6]}, b[3] = {R[1], R[4], R[7]}, c[3]; norm3(a); float d = dot3(a, b); for (int k = 0; k < 3; k++) b[k] -= d * a[k]; norm3(b); cross3(a, b, c);
  for (int k = 0; k < 3; k++) { R[k * 3] = a[k]; R[k * 3 + 1] = b[k]; R[k * 3 + 2] = c[k]; }
}

typedef struct { float g; int nx, ny, nz; float lo[3]; int *head, *next; int n; const float *p; } Hash;
static void hash_build(Hash *h, const float *p, int n, float g) {
  float hi[3] = {-1e9, -1e9, -1e9}; h->lo[0] = h->lo[1] = h->lo[2] = 1e9; h->p = p; h->n = n; h->g = g;
  for (int i = 0; i < n; i++) for (int c = 0; c < 3; c++) { float x = p[i * 3 + c]; if (x < h->lo[c]) h->lo[c] = x; if (x > hi[c]) hi[c] = x; }
  h->nx = (hi[0] - h->lo[0]) / g + 1; h->ny = (hi[1] - h->lo[1]) / g + 1; h->nz = (hi[2] - h->lo[2]) / g + 1;
  size_t N = (size_t)h->nx * h->ny * h->nz; h->head = malloc(N * 4); memset(h->head, 255, N * 4); h->next = malloc(n * 4);
  for (int i = 0; i < n; i++) { size_t q = ((size_t)(int)((p[i * 3 + 2] - h->lo[2]) / g) * h->ny + (int)((p[i * 3 + 1] - h->lo[1]) / g)) * h->nx + (int)((p[i * 3] - h->lo[0]) / g); h->next[i] = h->head[q]; h->head[q] = i; }
}
static void hash_free(Hash *h) { free(h->head); free(h->next); h->head = h->next = NULL; }
// up to m nearest points within r
static int hash_near(const Hash *h, const float *p, float r, int m, int *id, float *dd) {
  int c = 0, a[3], b[3];
  for (int k = 0; k < 3; k++) { int nk = k == 0 ? h->nx : k == 1 ? h->ny : h->nz; a[k] = (int)floorf((p[k] - r - h->lo[k]) / h->g); b[k] = (int)floorf((p[k] + r - h->lo[k]) / h->g); if (a[k] < 0) a[k] = 0; if (b[k] >= nk) b[k] = nk - 1; if (a[k] > b[k]) return 0; }
  for (int z = a[2]; z <= b[2]; z++) for (int y = a[1]; y <= b[1]; y++) for (int x = a[0]; x <= b[0]; x++) for (int i = h->head[((size_t)z * h->ny + y) * h->nx + x]; i >= 0; i = h->next[i]) {
    float d = dist3(p, h->p + i * 3); if (d >= r) continue;
    int j = c < m ? c++ : (dd[m - 1] > d ? m - 1 : -1); if (j < 0) continue;
    while (j > 0 && dd[j - 1] > d) { dd[j] = dd[j - 1]; id[j] = id[j - 1]; j--; }
    dd[j] = d; id[j] = i;
  }
  return c;
}

typedef struct { int i; float n[3], b, k; } Con;

#define NEAR 14.f
// plane of the tissue of cluster d under point p at a step: height, normal, sideways distance
static int surfel(const Cl *d, const Hash *h, int step, const float *p, float *hgt, float *nrm, float *lat, int *two, float *off) {
  int id[4]; float dd[4]; int m = hash_near(h, p, NEAR, 4, id, dd);
  if (!m) return 0;
  float n[3] = {0}, q[3] = {0}, sw = 0, o = 0; int t2 = d->two[id[0]] > 0.55f; float n0[3];
  for (int a = 0; a < m; a++) {
    int j = id[a]; float w = 1 - dd[a] / NEAR; w *= w * w; float nn[3];
    mulv(d->Rs + ((size_t)step * d->n + j) * 9, t2 ? d->Nx[j] : d->Nn[j], nn);
    if (t2 && a && dot3(nn, n0) < 0) { nn[0] = -nn[0]; nn[1] = -nn[1]; nn[2] = -nn[2]; }
    if (!a) memcpy(n0, nn, 12);
    if (!t2 && a && dot3(nn, n0) < 0.2f) continue;
    for (int k = 0; k < 3; k++) { n[k] += w * nn[k]; q[k] += w * h->p[j * 3 + k]; }
    o += w * d->off[j]; sw += w;
  }
  if (norm3(n) < 1e-4f) return 0;
  float v[3]; for (int k = 0; k < 3; k++) { q[k] /= sw; v[k] = p[k] - q[k]; }
  *hgt = dot3(v, n); memcpy(nrm, n, 12); *lat = sqrtf(fmaxf(0, dot3(v, v) - *hgt * *hgt)); *two = t2; *off = o / sw;
  return 1;
}

static void target(const Cl *cs, const Cl *c, int step, int i, float *t) {
  if (c->aC[i] >= 0 && c->tn) {
    const Cl *d = cs + c->aC[i]; float o[3] = {0};
    for (int a = 0; a < 4; a++) {
      int j = c->tn[i * 4 + a]; float w = c->tw[i * 4 + a]; if (w <= 0) continue;
      float r[3], q[3]; sub3(c->X[i], d->X[j], r); mulv(d->Rs + ((size_t)step * d->n + j) * 9, r, q);
      const float *x = d->xs[(size_t)step * d->n + j]; for (int k = 0; k < 3; k++) o[k] += w * (x[k] + q[k]);
    }
    memcpy(t, o, 12); return;
  }
  float a[3], b[3]; xf(seg(step, c->aA[i]), c->X[i], a);
  if (c->aB[i] >= 0 && c->aw[i] < 1) { xf(seg(step, c->aB[i]), c->X[i], b); for (int k = 0; k < 3; k++) a[k] = a[k] * c->aw[i] + b[k] * (1 - c->aw[i]); }
  memcpy(t, a, 12);
}

typedef struct { float maxPen, stretch, comp, jerk, ms; } Stat;

static void solve_cluster(Cl *cs, int ci, Stat *sta) {
  Cl *c = cs + ci; int n = c->n; memset(sta, 0, sizeof *sta);
  c->xs = malloc((size_t)nstep * n * sizeof(f3)); c->Rs = malloc((size_t)nstep * n * 36); c->Fs = NULL;
  // does it move as one piece with a bone?
  int s0 = -1, foreign = 0; for (int i = 0; i < n; i++) if (c->aA[i] >= 0) { if (s0 < 0) s0 = c->aA[i]; } else if (c->aC[i] >= 0) foreign = 1;
  float box[2][3] = {{1e9, 1e9, 1e9}, {-1e9, -1e9, -1e9}};
  for (int i = 0; i < n; i++) for (int k = 0; k < 3; k++) { if (c->X[i][k] < box[0][k]) box[0][k] = c->X[i][k]; if (c->X[i][k] > box[1][k]) box[1][k] = c->X[i][k]; }
  float mv = 0;
  if (s0 >= 0) {
    uint8_t used[MAXSEG] = {0}; for (int i = 0; i < n; i++) { if (c->aA[i] >= 0) used[c->aA[i]] = 1; if (c->aB[i] >= 0 && c->aw[i] < 0.98f) used[c->aB[i]] = 1; }
    for (int s = 0; s < nseg; s++) if (used[s] && s != s0) for (int t = 0; t < nstep; t++) for (int q = 0; q < 8; q++) { float p[3] = {box[q & 1][0], box[q >> 1 & 1][1], box[q >> 2 & 1][2]}, a[3], b[3]; xf(seg(t, s), p, a); xfi(seg(t, s0), a, b); mv = fmaxf(mv, dist3(b, p)); }
  }
  if (foreign) for (int i = 0; i < n; i++) if (c->aC[i] >= 0 && cs[c->aC[i]].rigid < 0) mv = 1e3;
  c->rigid = -1;
  if (s0 >= 0 && mv < 0.25f) {
    c->rigid = s0;
    for (int t = 0; t < nstep; t++) { const float *m = seg(t, s0); float R[9] = {m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]}; for (int i = 0; i < n; i++) { xf(m, c->X[i], c->xs[(size_t)t * n + i]); memcpy(c->Rs + ((size_t)t * n + i) * 9, R, 36); } }
    return;
  }
  c->Fs = malloc((size_t)nstep * n * 36);
  // ends that sit on another muscle
  c->tn = calloc(n * 4 + 1, 4); c->tw = calloc(n * 4 + 1, 4);
  for (int i = 0; i < n; i++) if (c->aC[i] >= 0) {
    const Cl *d = cs + c->aC[i]; int id[5]; float dd[5]; int m = 0;
    for (int j = 0; j < d->n; j++) { float e = dist3(c->X[i], d->X[j]); int q = m < 4 ? m++ : (dd[3] > e ? 3 : -1); if (q < 0) continue; while (q > 0 && dd[q - 1] > e) { dd[q] = dd[q - 1]; id[q] = id[q - 1]; q--; } dd[q] = e; id[q] = j; }
    float s = 0; for (int a = 0; a < m; a++) { float w = 1 / (dd[a] * dd[a] + 1); c->tn[i * 4 + a] = id[a]; c->tw[i * 4 + a] = w; s += w; } for (int a = 0; a < m; a++) c->tw[i * 4 + a] /= s;
  }
  // muscles underneath that may be touched
  int nd = 0, dl[256];
  for (int d = 0; d < ci && nd < 256; d++) {
    const Cl *q = cs + d; if (q->nohit || !q->xs) continue; int ok = 1; for (int i = 0; i < n && ok; i++) if (c->aC[i] == d) ok = 0; if (!ok) continue;
    int hit = 0;
    for (int t = 0; t < nstep && !hit; t += 4) { float a[2][3] = {{1e9, 1e9, 1e9}, {-1e9, -1e9, -1e9}}; for (int j = 0; j < q->n; j++) for (int k = 0; k < 3; k++) { float x = q->xs[(size_t)t * q->n + j][k]; if (x < a[0][k]) a[0][k] = x; if (x > a[1][k]) a[1][k] = x; }
      float b[2][3] = {{1e9, 1e9, 1e9}, {-1e9, -1e9, -1e9}}; for (int i = 0; i < n; i++) if (c->aA[i] >= 0) { float x[3]; target(cs, c, t, i, x); for (int k = 0; k < 3; k++) { if (x[k] < b[0][k]) b[0][k] = x[k]; if (x[k] > b[1][k]) b[1][k] = x[k]; } }
      hit = 1; for (int k = 0; k < 3; k++) if (b[1][k] + 60 < a[0][k] || a[1][k] + 60 < b[0][k]) hit = 0; }
    if (hit) dl[nd++] = d;
  }
  Hash *hs = calloc(nd + 1, sizeof(Hash)); float *hc = calloc((size_t)nd * n + 1, 4); int8_t *sd = calloc((size_t)nd * n + 1, 1);
  for (int a = 0; a < nd; a++) {
    const Cl *d = cs + dl[a]; hash_build(hs + a, (const float *)d->xs, d->n, 8);
    for (int i = 0; i < n; i++) {
      float hg, nr[3], lat, off; int two; hc[(size_t)a * n + i] = 1e9;
      if (!c->bd[i]) continue;
      if (surfel(d, hs + a, 0, c->X[i], &hg, nr, &lat, &two, &off)) { sd[(size_t)a * n + i] = two ? (hg >= 0 ? 1 : -1) : 1; if (lat < 9) hc[(size_t)a * n + i] = two ? fabsf(hg) : hg; }
    }
    hash_free(hs + a);
  }
  // clearances to bones at rest
  float *bc = malloc((size_t)nseg * n * 4), *pl = malloc(n * 4);
  for (int i = 0; i < n; i++) {
    pl[i] = 1e9;
    for (int s = 0; s < nseg; s++) { float v; bc[(size_t)s * n + i] = c->off[i] + 0.8f; if (s < nsdf && sample(G + s, c->X[i], &v, NULL)) { if (v < bc[(size_t)s * n + i]) bc[(size_t)s * n + i] = v; for (int q = 0; q < c->npull; q++) if (c->pull[q] == s && v < pl[i]) pl[i] = v; } }
    pl[i] = pl[i] < 14 ? pl[i] + 0.8f : 1e9;
  }
  float *hv = malloc(n * 4); for (int i = 0; i < n; i++) { float v; hv[i] = c->off[i] + 0.8f; if (c->hull && hullSdf >= 0 && sample(G + hullSdf, c->X[i], &v, NULL)) hv[i] = fminf(hv[i], v); }
  f3 *x = malloc(n * sizeof(f3)), *xo = malloc(n * sizeof(f3)), *b = malloc(n * sizeof(f3)), *r = malloc(n * sizeof(f3)), *p = malloc(n * sizeof(f3)), *z = malloc(n * sizeof(f3)), *q = malloc(n * sizeof(f3)), *tg = malloc(n * sizeof(f3));
  float *R = malloc(n * 36), *F = malloc(n * 36), *RF = malloc(n * 36), *Pi = malloc(n * 36), *lam = malloc(n * 4), *tr = malloc(n * 4), *ls = malloc(n * 4), *ts = malloc(n * 4), *l2 = malloc(n * 4), *XX = malloc(n * 36);
  for (int i = 0; i < n; i++) {
    memcpy(x[i], c->X[i], 12); memcpy(xo[i], c->X[i], 12); float I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; memcpy(R + i * 9, I, 36); lam[i] = tr[i] = 1;
    float A[9] = {0}; for (int k = c->st[i]; k < c->st[i + 1]; k++) { float d[3]; sub3(c->X[c->adj[k]], c->X[i], d); for (int a = 0; a < 3; a++) for (int e = 0; e < 3; e++) A[a * 3 + e] += c->w[k] * d[a] * d[e]; }
    float t = 0.15f * (A[0] + A[4] + A[8]) + 1e-6f; A[0] += t; A[4] += t; A[8] += t; ts[i] = t; inv3(A, XX + i * 9);
  }
  int cap = n * 14; Con *K = malloc(cap * sizeof(Con));
  // weights that spread the change of length along the fibres
  int nadj = c->st[n]; float *wl = malloc(nadj * 4 + 4), *wt = malloc(nadj * 4 + 4);
  for (int i = 0; i < n; i++) for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; float d[3]; sub3(c->X[j], c->X[i], d); float l = norm3(d), co = fabsf(dot3(d, c->fib[i])); int ten = c->tf[i] > 0.5f || c->tf[j] > 0.5f; (void)l; wl[k] = ten ? 0 : c->w[k] * (c->sheet ? co * co * co * co + 0.03f : co * co + 0.25f); wt[k] = ten ? 0 : c->w[k]; }
  for (int t = 0; t < nstep; t++) {
    for (int a = 0; a < nd; a++) { const Cl *d = cs + dl[a]; hash_build(hs + a, (const float *)(d->xs + (size_t)t * d->n), d->n, 8); }
    for (int i = 0; i < n; i++) if (c->aA[i] >= 0 || c->aC[i] >= 0) target(cs, c, t, i, tg[i]);
    if (t > 0) for (int i = 0; i < n; i++) for (int k = 0; k < 3; k++) { float v = x[i][k]; if (t > 1) x[i][k] += clampf(0.8f * (v - xo[i][k]), -12, 12); xo[i][k] = v; }
    int isKey = 0; for (int k = 0; k < nkey; k++) isKey |= keys[k] == t;
    int NI = t == 0 ? 6 : isKey ? 44 : 22;
    for (int it = 0; it < NI; it++) {
      // how much is each part stretched, and what should it be
      for (int i = 0; i < n; i++) {
        float A[9] = {0}; const float *Ri = R + i * 9;
        for (int k = c->st[i]; k < c->st[i + 1]; k++) { float d[3], e[3]; sub3(c->X[c->adj[k]], c->X[i], d); sub3(x[c->adj[k]], x[i], e); for (int a = 0; a < 3; a++) for (int s = 0; s < 3; s++) A[a * 3 + s] += c->w[k] * e[a] * d[s]; }
        float *f0 = F + i * 9; if (it || t) { float Q[9]; mulm(Ri, f0, Q); for (int a = 0; a < 9; a++) A[a] += ts[i] * Q[a]; } else for (int a = 0; a < 9; a++) A[a] += ts[i] * Ri[a];
        mulm(A, XX + i * 9, A);
        float af[3], ag[3], rf[3], rg[3]; mulv(A, c->fib[i], af); mulv(A, c->bi[i], ag); mulv(Ri, c->fib[i], rf); mulv(Ri, c->bi[i], rg);
        ls[i] = clampf(dot3(af, rf), 0.3f, 2.6f); l2[i] = clampf(dot3(ag, rg), 0.4f, 2.0f);
      }
      for (int pass = 0; pass < 2; pass++) {
        float *v = pass ? l2 : ls, *o = pass ? tr : lam, *w = pass ? wt : wl; if (pass && !c->sheet) break;
        // start from last answer, relax towards the measured values
        for (int s = 0; s < 40; s++) for (int i = 0; i < n; i++) {
          if (c->tf[i] > 0.5f) { o[i] = 1; continue; }
          float a = 0.06f * c->wd[i], sw = a, sv = a * v[i]; for (int k = c->st[i]; k < c->st[i + 1]; k++) { sw += w[k]; sv += w[k] * o[c->adj[k]]; }
          o[i] += 0.9f * (sv / sw - o[i]);
        }
      }
      for (int i = 0; i < n; i++) {
        float ten = c->tf[i], l = clampf(lam[i] * (1 - c->tension), 0.4f, 2.3f), g, h;
        if (c->sheet) { g = clampf(tr[i], 0.5f, 1.7f); h = clampf(1 / (l * g), 0.6f, 1.7f); } else g = h = clampf(1 / sqrtf(l), 0.72f, 1.5f);
        l = l + (1 - l) * ten; g = g + (1 - g) * ten; h = h + (1 - h) * ten;
        const float *a = c->fib[i], *e = c->bi[i], *m = c->nrm[i];
        for (int u = 0; u < 3; u++) for (int v = 0; v < 3; v++) F[i * 9 + u * 3 + v] = l * a[u] * a[v] + g * e[u] * e[v] + h * m[u] * m[v];
      }
      // rotations
      for (int i = 0; i < n; i++) {
        float A[9] = {0}; float h2 = c->h[i] * c->h[i];
        for (int k = c->st[i]; k < c->st[i + 1]; k++) {
          int j = c->adj[k]; float d[3], e[3], fd[3]; sub3(c->X[j], c->X[i], d); sub3(x[j], x[i], e); mulv(F + i * 9, d, fd); float w = c->w[k];
          for (int a = 0; a < 3; a++) for (int s = 0; s < 3; s++) A[a * 3 + s] += w * e[a] * fd[s] + w * c->smooth * h2 * R[j * 9 + a * 3 + s];
        }
        if (c->aA[i] >= 0) { const float *m = seg(t, c->aA[i]); float w = c->wd[i] * h2 * 2; for (int a = 0; a < 3; a++) for (int s = 0; s < 3; s++) A[a * 3 + s] += w * m[a * 4 + s]; }
        rotfit(A, R + i * 9);
      }
      for (int i = 0; i < n; i++) mulm(R + i * 9, F + i * 9, RF + i * 9);
      // contacts
      int nk = 0;
      for (int i = 0; i < n; i++) {
        if (c->aA[i] >= 0 || c->aC[i] >= 0) continue;
        float v, gr[3], y[3]; int best = -1; float bv = 1e9, bg[3];
        for (int s = 0; s < nsdf && s < nseg; s++) {
          if (!G[s].d) continue;
          const float *m = seg(t, s); float cc[3]; xf(m, G[s].c, cc); if (dist3(cc, x[i]) > G[s].r) continue;
          xfi(m, x[i], y); if (!sample(G + s, y, &v, gr)) continue;
          for (int k = 0; k < c->npull; k++) if (c->pull[k] == s && v < bv) { bv = v; best = s; float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]}; memcpy(bg, w, 12); }
          float cl = bc[(size_t)s * n + i];
          if (v < cl && nk < cap) { float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]}; K[nk].i = i; memcpy(K[nk].n, w, 12); K[nk].b = dot3(w, x[i]) + fminf(cl - v, 6); K[nk].k = 4 * c->wd[i]; nk++; if (it == NI - 1) sta->maxPen = fmaxf(sta->maxPen, cl - v); }
        }
        if (best >= 0 && bv > pl[i] && bv < pl[i] + 14 && nk < cap) { K[nk].i = i; memcpy(K[nk].n, bg, 12); K[nk].b = dot3(bg, x[i]) - (bv - pl[i]); K[nk].k = 1.5f * c->wd[i]; nk++; }
        if (c->hull && hullSdf >= 0) { const float *m = seg(t, hullSeg); xfi(m, x[i], y); if (sample(G + hullSdf, y, &v, gr) && v < hv[i] && nk < cap) { float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]}; K[nk].i = i; memcpy(K[nk].n, w, 12); K[nk].b = dot3(w, x[i]) + fminf(hv[i] - v, 6); K[nk].k = 4 * c->wd[i]; nk++; } }
        if (c->bd[i]) for (int a = 0; a < nd; a++) {
          float hg, nr[3], lat, off; int two; if (!surfel(cs + dl[a], hs + a, t, x[i], &hg, nr, &lat, &two, &off)) continue;
          int8_t *si = sd + (size_t)a * n + i; float rest = hc[(size_t)a * n + i];
          if (two) { if (!*si) *si = hg >= 0 ? 1 : -1; if (*si < 0) { hg = -hg; nr[0] = -nr[0]; nr[1] = -nr[1]; nr[2] = -nr[2]; } }
          float cl = fminf(rest, 0.9f * (c->off[i] + off) + 0.2f);
          if (hg >= cl || lat > 10 || cl - hg > 11) continue;
          float push = cl - hg, fa = clampf((10 - lat) / 4, 0, 1);
          if (nk < cap) { K[nk].i = i; memcpy(K[nk].n, nr, 12); K[nk].b = dot3(nr, x[i]) + fminf(push, 4); K[nk].k = 2.0f * fa * c->wd[i]; nk++; }
        }
      }
      // positions
      for (int i = 0; i < n; i++) {
        float s[3] = {0}; for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; float d[3], u[3], v[3]; sub3(c->X[i], c->X[j], d); mulv(RF + i * 9, d, u); mulv(RF + j * 9, d, v); float w = 0.5f * c->w[k]; s[0] += w * (u[0] + v[0]); s[1] += w * (u[1] + v[1]); s[2] += w * (u[2] + v[2]); }
        float D[9] = {c->wd[i], 0, 0, 0, c->wd[i], 0, 0, 0, c->wd[i]};
        if (c->aA[i] >= 0 || c->aC[i] >= 0) { float ka = 60 * c->wd[i]; D[0] += ka; D[4] += ka; D[8] += ka; for (int k = 0; k < 3; k++) s[k] += ka * tg[i][k]; }
        memcpy(b[i], s, 12); memcpy(Pi + i * 9, D, 36);
      }
      for (int k = 0; k < nk; k++) { float *D = Pi + K[k].i * 9; for (int a = 0; a < 3; a++) { b[K[k].i][a] += K[k].k * K[k].b * K[k].n[a]; for (int e = 0; e < 3; e++) D[a * 3 + e] += K[k].k * K[k].n[a] * K[k].n[e]; } }
      for (int i = 0; i < n; i++) inv3(Pi + i * 9, Pi + i * 9);
      #define APPLY(V, O) do { for (int i = 0; i < n; i++) { float s0 = 0, s1 = 0, s2 = 0; const float *vi = V[i]; for (int k = c->st[i]; k < c->st[i + 1]; k++) { const float *vj = V[c->adj[k]]; float w = c->w[k]; s0 += w * (vi[0] - vj[0]); s1 += w * (vi[1] - vj[1]); s2 += w * (vi[2] - vj[2]); } if (c->aA[i] >= 0 || c->aC[i] >= 0) { float ka = 60 * c->wd[i]; s0 += ka * vi[0]; s1 += ka * vi[1]; s2 += ka * vi[2]; } O[i][0] = s0; O[i][1] = s1; O[i][2] = s2; } \
        for (int k = 0; k < nk; k++) { int i = K[k].i; float d = K[k].k * dot3(K[k].n, V[i]); O[i][0] += d * K[k].n[0]; O[i][1] += d * K[k].n[1]; O[i][2] += d * K[k].n[2]; } } while (0)
      APPLY(x, q); double rz = 0, r0;
      for (int i = 0; i < n; i++) { sub3(b[i], q[i], r[i]); mulv(Pi + i * 9, r[i], z[i]); memcpy(p[i], z[i], 12); rz += dot3(r[i], z[i]); }
      r0 = rz;
      for (int s = 0; s < 40 && rz > 1e-4 * r0 && rz > 1e-9; s++) {
        APPLY(p, q); double pq = 0; for (int i = 0; i < n; i++) pq += dot3(p[i], q[i]); if (pq <= 0) break;
        float al = rz / pq; double r2 = 0;
        for (int i = 0; i < n; i++) { for (int k = 0; k < 3; k++) { x[i][k] += al * p[i][k]; r[i][k] -= al * q[i][k]; } mulv(Pi + i * 9, r[i], z[i]); r2 += dot3(r[i], z[i]); }
        float be = r2 / rz; rz = r2; for (int i = 0; i < n; i++) for (int k = 0; k < 3; k++) p[i][k] = z[i][k] + be * p[i][k];
      }
    }
    memcpy(c->xs + (size_t)t * n, x, n * sizeof(f3)); memcpy(c->Rs + (size_t)t * n * 9, R, n * 36); memcpy(c->Fs + (size_t)t * n * 9, F, n * 36);
    for (int i = 0; i < n; i++) { sta->stretch = fmaxf(sta->stretch, lam[i]); sta->comp = fminf(sta->comp ? sta->comp : 1, lam[i]); if (t > 1) { float a = 0; for (int k = 0; k < 3; k++) { float e = c->xs[(size_t)t * n + i][k] - 2 * c->xs[(size_t)(t - 1) * n + i][k] + c->xs[(size_t)(t - 2) * n + i][k]; a += e * e; } sta->jerk = fmaxf(sta->jerk, sqrtf(a)); } }
    for (int a = 0; a < nd; a++) hash_free(hs + a);
  }
  free(x); free(xo); free(b); free(r); free(p); free(z); free(q); free(tg); free(R); free(F); free(RF); free(Pi); free(lam); free(tr); free(ls); free(ts); free(l2); free(XX); free(K); free(wl); free(wt); free(hs); free(hc); free(sd); free(bc); free(pl); free(hv);
}

// motion of a skin node: affine fit to the solver nodes around it
static void skin(const Cl *c, int t, FILE *f) {
  int n = c->n, K = c->K; int *own = malloc(n * 4); float *dd = malloc(n * 4); Heap H = {0};
  float *dk = malloc(n * 4); int *tl = malloc(n * 4);
  const f3 *x = c->xs + (size_t)t * n; const float *R = c->Rs + (size_t)t * n * 9, *F = c->Fs + (size_t)t * n * 9;
  for (int i = 0; i < n; i++) dk[i] = 1e9;
  for (int k = 0; k < K; k++) {
    int s = c->sk[k], m = 0; H.n = 0; dk[s] = 0; hpush(&H, 0, s, 0); tl[m++] = s;
    while (H.n) { HItem q = hpop(&H); if (q.d > dk[q.v]) continue; for (int e = c->st[q.v]; e < c->st[q.v + 1]; e++) { int j = c->adj[e]; float d = q.d + dist3(c->X[q.v], c->X[j]) / (0.5f * (c->h[q.v] + c->h[j]) + 1e-6f); if (d < 1.9f && d < dk[j]) { if (dk[j] > 1e8f) tl[m++] = j; dk[j] = d; hpush(&H, d, j, 0); } } }
    double cx[3] = {0}, cX[3] = {0}, sw = 0, A[9] = {0}, B[9] = {0}, Q[9] = {0};
    for (int a = 0; a < m; a++) { int i = tl[a]; float w = 1 - dk[i] / 1.9f; w = w * w * c->vol[i]; sw += w; for (int e = 0; e < 3; e++) { cx[e] += w * x[i][e]; cX[e] += w * c->X[i][e]; } }
    for (int e = 0; e < 3; e++) { cx[e] /= sw; cX[e] /= sw; }
    for (int a = 0; a < m; a++) {
      int i = tl[a]; float w = 1 - dk[i] / 1.9f; w = w * w * c->vol[i]; float rf[9]; mulm(R + i * 9, F + i * 9, rf);
      for (int u = 0; u < 3; u++) for (int v = 0; v < 3; v++) { A[u * 3 + v] += w * (x[i][u] - cx[u]) * (c->X[i][v] - cX[v]); B[u * 3 + v] += w * (c->X[i][u] - cX[u]) * (c->X[i][v] - cX[v]); Q[u * 3 + v] += w * rf[u * 3 + v]; }
    }
    double reg = 0.3 * (B[0] + B[4] + B[8]) / 3 + 0.4 * sw * c->h[s] * c->h[s] * 0.3; float a3[9], b3[9], o[9];
    for (int u = 0; u < 9; u++) { a3[u] = (A[u] + reg * Q[u] / sw); b3[u] = B[u]; } b3[0] += reg; b3[4] += reg; b3[8] += reg;
    inv3(b3, b3); mulm(a3, b3, o);
    // rest position of the skin node is the solver node itself
    float r[3], T[3]; for (int e = 0; e < 3; e++) r[e] = c->X[s][e] - cX[e]; mulv(o, r, T); for (int e = 0; e < 3; e++) T[e] += cx[e];
    float ox[3]; mulv(o, c->X[s], ox); for (int e = 0; e < 3; e++) T[e] -= ox[e]; // as a motion of points in world space
    float mm[12] = {o[0], o[1], o[2], T[0] / 1000, o[3], o[4], o[5], T[1] / 1000, o[6], o[7], o[8], T[2] / 1000};
    wr(f, mm, 48);
    for (int a = 0; a < m; a++) dk[tl[a]] = 1e9;
  }
  free(own); free(dd); free(dk); free(tl); free(H.a);
}

int main(int argc, char **argv) {
  if (argc < 4) return 1;
  // job: sdf file, hull segment, then one line per cluster in solving order (deep to superficial)
  FILE *j = fo(argv[1], "r"); char path[512];
  if (fscanf(j, "sdf %511s\n", path) != 1) return 2;
  FILE *s = fo(path, "rb"); nsdf = rdi(s); G = calloc(nsdf, sizeof(Sdf));
  for (int i = 0; i < nsdf; i++) { Sdf *g = G + i; g->nx = rdi(s); if (!g->nx) continue; g->ny = rdi(s); g->nz = rdi(s); rd(s, g->lo, 12); g->vx = rdf(s) * 1000; float r = 0; for (int c = 0; c < 3; c++) { g->lo[c] *= 1000; g->hi[c] = g->lo[c] + g->vx * (c == 0 ? g->nx : c == 1 ? g->ny : g->nz); g->c[c] = 0.5f * (g->lo[c] + g->hi[c]); r += (g->hi[c] - g->lo[c]) * (g->hi[c] - g->lo[c]); } g->r = 0.5f * sqrtf(r); g->d = rdn(s, (size_t)g->nx * g->ny * g->nz * 2); }
  fclose(s);
  int nh; if (fscanf(j, "hull %d %d\n", &hullSdf, &nh) != 2) return 2; hullSeg = nh;
  int nc; if (fscanf(j, "clusters %d\n", &nc) != 1) return 2;
  Cl *cs = calloc(nc, sizeof(Cl)); int *want = calloc(nc, 4);
  FILE *tf = fo(argv[2], "rb"); nstep = rdi(tf); nseg = rdi(tf); nkey = rdi(tf); keys = rdn(tf, nkey * 4); M = rdn(tf, (size_t)nstep * nseg * 48); fclose(tf);
  for (size_t i = 0; i < (size_t)nstep * nseg; i++) { M[i * 12 + 3] *= 1000; M[i * 12 + 7] *= 1000; M[i * 12 + 11] *= 1000; }
  for (int i = 0; i < nc; i++) {
    Cl *c = cs + i;
    if (fscanf(j, "%79s %511s sheet %d tension %f tendon %f smooth %f hull %d nohit %d pull %d", c->name, path, &c->sheet, &c->tension, &c->tstiff, &c->smooth, &c->hull, &c->nohit, &c->npull) != 9) { fprintf(stderr, "bad job line %d\n", i); return 2; }
    for (int k = 0; k < c->npull; k++) if (fscanf(j, "%d", &c->pull[k]) != 1) return 2;
    load_cluster(c, path); fibres(c); want[i] = argc == 4; for (int a = 4; a < argc; a++) if (!strcmp(argv[a], c->name)) want[i] = 1;
  }
  fclose(j);
  FILE *f = fo(argv[3], "wb"); wri(f, nc); wri(f, nkey);
  double tot = 0;
  for (int i = 0; i < nc; i++) {
    Cl *c = cs + i; Stat st = {0}; c->rigid = -2;
    if (want[i]) solve_cluster(cs, i, &st);
    if (!want[i]) { c->xs = NULL; wri(f, -2); continue; }
    if (c->rigid >= 0) { wri(f, c->rigid); continue; }
    wri(f, -1); for (int k = 0; k < nkey; k++) skin(c, keys[k], f);
    printf("%-34s n %4d K %3d  length %.2f to %.2f  sunk %.1f mm  jerk %.1f mm\n", c->name, c->n, c->K, st.comp, st.stretch, st.maxPen, st.jerk);
    fflush(stdout); tot += st.ms;
  }
  fclose(f);
  return 0;
}
