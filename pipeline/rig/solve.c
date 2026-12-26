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
typedef struct { int nx, ny, nz; float lo[3], hi[3], vx; int16_t *d; float c[3], r; int np; f3 *p; } Sdf;
typedef struct {
  char name[80];
  int n, ne, sheet, npull, pull[48], nskip, skip[16], nover, over[16], groove, hull, nohit, ride, limb, touch, rigid, side;
  float tension, tstiff, smooth, fascia, loose[2], kink;
  f3 *X, *Nn, *Nx, *Out, *fib, *nrm, *bi;
  float *vol, *tf, *half, *off, *two, *flat, *bd, *aw, *au, *wd, *h, *u;
  int *aA, *aB, *aC;
  int *st, *adj; float *w; // links, both directions
  int K, nsa, *sk, *sadj;
  f3 *xs; float *Rs, *Fs; // positions, rotations and deformation at each step
  int *tn; float *tw;     // links to nodes of another cluster (4 per node)
} Cl;

static int nseg, nstep, nkey, *keys;
static float *M; // nstep x nseg x 12, millimetres
typedef struct { int s, limb; float a[3], u[3], l; } Long; static Long LG[16]; static int nlong; // long bones
static int pairs[4][3], npair; // two bones side by side that turn about each other (radius, ulna), and the place of the first in the list
static Sdf *G; static int nsdf, hullSdf = -1, hullSeg = 0;
static uint8_t arm[MAXSEG]; // bones of the arm, shoulder blade included, and of the leg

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
  AL(X, 1); AL(Nn, 1); AL(Nx, 1); AL(Out, 1); AL(fib, 1); AL(nrm, 1); AL(bi, 1); AL(vol, 1); AL(tf, 1); AL(half, 1); AL(off, 1); AL(two, 1); AL(flat, 1); AL(bd, 1); AL(aw, 1); AL(au, 1); AL(wd, 1); AL(h, 1); AL(u, 1); AL(aA, 1); AL(aB, 1); AL(aC, 1);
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

// direction away from the nearest bone
static void outward(Cl *c) {
  for (int i = 0; i < c->n; i++) {
    float m = 1e9; int s = -1, k0 = 0;
    for (int q = 0; q < nsdf && q < nseg; q++) for (int k = 0; k < G[q].np; k++) { float e = dist3(G[q].p[k], c->X[i]); if (e < m) { m = e; s = q; k0 = k; } }
    if (s < 0) continue; sub3(c->X[i], G[s].p[k0], c->Out[i]); norm3(c->Out[i]);
    float v, g[3]; if (sample(G + s, c->X[i], &v, g)) memcpy(c->Out[i], g, 12);
  }
}

typedef struct { int i; float n[3], b, k; } Con;
#define CAP(i, o) (0.9f * (c->off[i] + (o)) + 0.2f) // distance of two touching nodes that lie a little below their surfaces

#define NEAR 14.f
// plane of the tissue of cluster d under point p at a step: height, normal, sideways distance
static int surfel(const Cl *d, const Hash *h, int step, const float *p, float *hgt, float *nrm, float *lat, int *two, float *off, int *near) {
  int id[4]; float dd[4]; int m = hash_near(h, p, NEAR, 4, id, dd);
  if (!m) return 0;
  *near = id[0];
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

// ways along the fibres from origin to insertion; the change of their length is what the fleshy part has to take up
typedef struct { int n, *st, *id; float *l0, *lb, *k; int max; } Paths;
// The way is smoothed first: kinks shorter than about twice the `kink` of the muscle (mm) do not count as length, or a
// slack muscle would keep its folds. `k` is that width squared, in steps between nodes. w has room for two ways.
static float path_len(const f3 *x, const int *id, int m, float k, f3 *w) {
  float *c = (float *)(w + m), a = 0.25f * k; for (int e = 0; e < m; e++) memcpy(w[e], x[id[e]], 12);
  for (int r = 0; r < 2 && a > 0; r++) { // (1 + 2a) w[e] - a (w[e - 1] + w[e + 1]) = old w[e], the ends stay
    c[0] = 0; for (int e = 1; e < m - 1; e++) { float q = 1 / (1 + 2 * a - a * c[e - 1]); c[e] = a * q; for (int z = 0; z < 3; z++) w[e][z] = (w[e][z] + a * w[e - 1][z]) * q; }
    for (int e = m - 2; e > 0; e--) for (int z = 0; z < 3; z++) w[e][z] += c[e] * w[e + 1][z];
  }
  float l = 0; for (int e = 1; e < m; e++) l += dist3(w[e], w[e - 1]);
  return l;
}
// the neighbour each node hands on to along the fibres, towards the insertion and towards the origin
static void neighbours(const Cl *c, int *up, int *dn) {
  for (int i = 0; i < c->n; i++) for (int s = 0; s < 2; s++) {
    int best = -1; float bv = 0.25f;
    for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; float d[3]; sub3(c->X[j], c->X[i], d); float l = norm3(d), a = dot3(d, c->fib[i]) * (s ? -1 : 1), du = (c->u[j] - c->u[i]) * (s ? -1 : 1); if (du <= 0) continue; a -= 0.02f * l / (c->h[i] + 1e-6f); if (a > bv) { bv = a; best = j; } }
    (s ? dn : up)[i] = best;
  }
}
static Paths paths(const Cl *c) {
  int n = c->n, want = n < 320 ? n : 320, cap = 0; Paths P = {0}; P.st = calloc(want + 1, 4); P.l0 = calloc(want, 4); P.lb = calloc(want, 4); P.k = calloc(want, 4);
  int *up = malloc(n * 4), *dn = malloc(n * 4); uint8_t *used = calloc(n, 1); neighbours(c, up, dn);
  int tmp[2000];
  for (int q = 0; q < want; q++) {
    int s0 = (int)((q + 0.5) * n / want), a = 1000, b = 1000; tmp[1000] = s0;
    #define FIXED(i) (c->au[i] >= 0)
    #define HELD(i) (c->aA[i] >= 0 || c->aC[i] >= 0) // a sling divides the muscle: each belly takes up its own change
    if (HELD(s0) && !FIXED(s0)) continue;
    if (!(FIXED(s0) && c->au[s0] < 0.5f)) for (int i = s0; a > 1 && dn[i] >= 0;) { i = dn[i]; tmp[--a] = i; if (HELD(i)) break; }
    if (!(FIXED(s0) && c->au[s0] >= 0.5f)) for (int i = s0; b < 1998 && up[i] >= 0;) { i = up[i]; tmp[++b] = i; if (HELD(i)) break; }
    int m = b - a + 1; if (m < 3) continue;
    float lb = 0, l = 0; for (int k = a; k < b; k++) { float e = dist3(c->X[tmp[k]], c->X[tmp[k + 1]]); l += e; lb += e * (1 - 0.5f * (c->tf[tmp[k]] + c->tf[tmp[k + 1]])); }
    if (lb < 0.12f * l) continue;
    if (P.st[P.n] + m > cap) { cap = (cap + m) * 2; P.id = realloc(P.id, cap * 4); }
    memcpy(P.id + P.st[P.n], tmp + a, m * 4); P.lb[P.n] = lb; if (m > P.max) P.max = m;
    float h = l / (m - 1); P.k[P.n] = (c->kink / h) * (c->kink / h);
    P.st[P.n + 1] = P.st[P.n] + m; P.n++;
  }
  f3 *w = malloc((P.max + 1) * 2 * sizeof(f3)); for (int p = 0; p < P.n; p++) P.l0[p] = path_len(c->X, P.id + P.st[p], P.st[p + 1] - P.st[p], P.k[p], w);
  free(w); free(up); free(dn); free(used);
  return P;
}

// ------------------------------------------------------------------ tendons of the hand and the foot
// Where a tendon runs that is held in sheaths is known at every step: along its course at rest, carried by the bones
// it lies on and rounded off where a joint bends. As a tendon does not stretch, every point of it stays at its distance
// from the insertion. So these tendons are not solved for but placed, and only the bellies behind them are elastic.
typedef struct { int m, me, *id; float l0, o[3]; f3 *f0; } Strand; // nodes from the insertion backwards, `me` is the point itself
typedef struct { f3 *p; float *q, *s; int n, cap; } Curve;          // points, place in the list of nodes, way from the insertion
static void cpush(Curve *C, const float *a, const float *b, float f, float q) {
  if (C->n == C->cap) { C->cap = C->cap ? C->cap * 2 : 96; C->p = realloc(C->p, C->cap * sizeof(f3)); C->q = realloc(C->q, C->cap * 4); C->s = realloc(C->s, C->cap * 4); }
  for (int e = 0; e < 3; e++) C->p[C->n][e] = a[e] + f * (b[e] - a[e]);
  C->q[C->n++] = q;
}
static inline void rotv(const float *m, const float *v, float *o) { float x = m[0] * v[0] + m[1] * v[1] + m[2] * v[2], y = m[4] * v[0] + m[5] * v[1] + m[6] * v[2], z = m[8] * v[0] + m[9] * v[1] + m[10] * v[2]; o[0] = x; o[1] = y; o[2] = z; }
// cr: the nodes carried by their bones, cR: their rotations, bc: how close each node may come to each bone
static void curve(Curve *C, const Cl *c, const Strand *S, const f3 *cr, const float *cR, const float *bc, int t) {
  int m = S->m, n = c->n; f3 *w = malloc(m * sizeof(f3)), *g = malloc(m * sizeof(f3)); C->n = 0;
  for (int j = 0; j < m; j++) { memcpy(w[j], cr[S->id[j]], 12); mulv(cR + S->id[j] * 9, c->fib[S->id[j]], g[j]); }
  // on the inside of a bent joint the stretches on either side run past each other: cut them off where they meet
  for (int j = 0; j + 1 < m; j++) {
    int a = j, b = j + 1, turn = 0, ba = j, bb = j + 1; float best = 2, la = 0, lb = 0;
    for (;;) { // at the insertion the tendon may arrive at any angle
      float d[3], h[3]; sub3(w[b], w[a], d); for (int e = 0; e < 3; e++) h[e] = (a ? g[a][e] : 0) + g[b][e]; norm3(h); float f = dot3(d, h) / (len3(d) + 1e-3f);
      if (f < best) { best = f; ba = a; bb = b; } if (f < -0.35f) break;
      if ((a == 0 || turn || la > 22) && b + 1 < m && lb < 22) { lb += dist3(c->X[S->id[b]], c->X[S->id[b + 1]]); b++; } else if (a > 0 && la < 22) { la += dist3(c->X[S->id[a]], c->X[S->id[a - 1]]); a--; } else break;
      turn = !turn;
    }
    a = ba; b = bb;
    if (b > j + 1 || a < j) { for (int k = a + 1; k < b; k++) for (int e = 0; e < 3; e++) w[k][e] = w[a][e] + (w[b][e] - w[a][e]) * (k - a) / (b - a); j = b - 1; }
  }
  for (int j = 0; j < m; j++) { int d = j + 1 < m ? (int)(dist3(w[j], w[j + 1]) / 2.5f) + 1 : 1; if (d > 14) d = 14; for (int k = 0; k < d; k++) cpush(C, w[j], w[j + 1 < m ? j + 1 : j], (float)k / d, j + (float)k / d); }
  for (int r = 0; r < 5; r++) {
    for (int it = 0; it < 3; it++) { float a[3]; memcpy(a, C->p[0], 12); for (int k = 1; k < C->n - 1; k++) { float o[3]; for (int e = 0; e < 3; e++) { o[e] = C->p[k][e]; C->p[k][e] = 0.5f * o[e] + 0.25f * (a[e] + C->p[k + 1][e]); } memcpy(a, o, 12); } }
    for (int k = 1; k < C->n - 1 && r < 4; k++) { // around the heads of the bones, not through them
      int j = (int)C->q[k], i0 = S->id[j], i1 = S->id[j + 1 < m ? j + 1 : j]; float f = C->q[k] - j;
      for (int q = 0; q < c->npull; q++) {
        int s = c->pull[q]; float y[3], v, gr[3]; if (s >= nsdf || !G[s].d) continue; const float *M1 = seg(t, s); xfi(M1, C->p[k], y); if (!sample(G + s, y, &v, gr)) continue;
        float cl = fminf(c->off[i0] + 0.8f, bc[(size_t)s * n + i0]) * (1 - f) + fminf(c->off[i1] + 0.8f, bc[(size_t)s * n + i1]) * f - v; if (cl <= 0) continue; if (cl > 5) cl = 5;
        float h[3]; rotv(M1, gr, h); for (int e = 0; e < 3; e++) C->p[k][e] += cl * h[e];
      }
    }
  }
  C->s[0] = 0; for (int k = 1; k < C->n; k++) C->s[k] = C->s[k - 1] + dist3(C->p[k], C->p[k - 1]);
  free(w); free(g);
}
// place on the curve at a distance from the insertion: point, direction (towards the insertion), place in the list
static void along(const Curve *C, float s, float *p, float *d, float *q) {
  int a = 0, b = C->n - 1; while (b - a > 1) { int h = (a + b) / 2; if (C->s[h] <= s) a = h; else b = h; }
  float l = C->s[b] - C->s[a], f = l > 1e-5f ? (s - C->s[a]) / l : 0; for (int e = 0; e < 3; e++) p[e] = C->p[a][e] + f * (C->p[b][e] - C->p[a][e]);
  int u = a > 1 ? a - 2 : 0, v = b + 2 < C->n ? b + 2 : C->n - 1; sub3(C->p[u], C->p[v], d); norm3(d);
  *q = clampf(C->q[a] + f * (C->q[b] - C->q[a]), 0, C->q[C->n - 1]);
}
// smallest rotation that takes one direction to another
static void align(const float *a, const float *b, float *R) {
  float w[3]; cross3(a, b, w); float co = dot3(a, b), k = 1 / fmaxf(1 + co, 0.05f);
  float Q[9] = {co + k * w[0] * w[0], k * w[0] * w[1] - w[2], k * w[0] * w[2] + w[1], k * w[0] * w[1] + w[2], co + k * w[1] * w[1], k * w[1] * w[2] - w[0], k * w[0] * w[2] - w[1], k * w[1] * w[2] + w[0], co + k * w[2] * w[2]};
  memcpy(R, Q, 36);
}
typedef struct { int n, *of; uint8_t *on; Strand *S; Curve *C; float *cR, *e, *e1, *W; f3 *cr; } Placed; // W: the share of every segment in carrying a node

// Part of the way from one placement of a bone to that of the bone beside it, along the screw that joins them. Between
// ulna and radius the flesh of the forearm turns like this; the mean of the two places would fall in towards the bones.
static void between(const float *a, const float *b, float w, float *o) {
  float A[9], B[9], Rl[9], t[3], n[3];
  for (int u = 0; u < 3; u++) for (int v = 0; v < 3; v++) { A[u * 3 + v] = a[u * 4 + v]; B[u * 3 + v] = b[u * 4 + v]; }
  for (int u = 0; u < 3; u++) for (int v = 0; v < 3; v++) { Rl[u * 3 + v] = 0; for (int e = 0; e < 3; e++) Rl[u * 3 + v] += B[u * 3 + e] * A[v * 3 + e]; }
  for (int u = 0; u < 3; u++) t[u] = b[u * 4 + 3] - (Rl[u * 3] * a[3] + Rl[u * 3 + 1] * a[7] + Rl[u * 3 + 2] * a[11]);
  float co = clampf(0.5f * (Rl[0] + Rl[4] + Rl[8] - 1), -1, 1), th = acosf(co); n[0] = Rl[7] - Rl[5]; n[1] = Rl[2] - Rl[6]; n[2] = Rl[3] - Rl[1];
  if (th < 0.01f || norm3(n) < 1e-4f) { for (int e = 0; e < 12; e++) o[e] = a[e] + w * (b[e] - a[e]); return; }
  float d = dot3(n, t), q[3], p[3], k = 0.5f / tanf(0.5f * th); for (int e = 0; e < 3; e++) q[e] = t[e] - d * n[e];
  p[0] = 0.5f * q[0] + k * (n[1] * q[2] - n[2] * q[1]); p[1] = 0.5f * q[1] + k * (n[2] * q[0] - n[0] * q[2]); p[2] = 0.5f * q[2] + k * (n[0] * q[1] - n[1] * q[0]);
  float c = cosf(w * th), s = sinf(w * th), f = 1 - c, T[9] = {c + f * n[0] * n[0], f * n[0] * n[1] - s * n[2], f * n[0] * n[2] + s * n[1], f * n[1] * n[0] + s * n[2], c + f * n[1] * n[1], f * n[1] * n[2] - s * n[0], f * n[2] * n[0] - s * n[1], f * n[2] * n[1] + s * n[0], c + f * n[2] * n[2]}, N[9]; mulm(T, A, N);
  for (int u = 0; u < 3; u++) { for (int v = 0; v < 3; v++) o[u * 4 + v] = N[u * 3 + v]; float x = p[u] + w * d * n[u]; for (int e = 0; e < 3; e++) x += T[u * 3 + e] * (a[e * 4 + 3] - p[e]); o[u * 4 + 3] = x; }
}
// Which bones carry a tendon: those it runs close to. Across the tendon the shares are evened out, so that it never splits.
static void shares(const Cl *c, Placed *P, const int *hs, const int *ps, const float *pw) {
  int n = c->n; P->W = calloc((size_t)n * nseg, 4); float *V = malloc((size_t)n * nseg * 4);
  for (int i = 0; i < n; i++) { float *w = P->W + (size_t)i * nseg; int s = hs[i] >= 0 ? hs[i] : c->aA[i]; if (s >= 0) w[s] = 1; else for (int k = 0; k < 4; k++) if (ps[i * 4 + k] >= 0) w[ps[i * 4 + k]] += pw[i * 4 + k]; }
  // Down the forearm the tendons go over from the ulna to the radius, which carries the hand and them with it. Only one
  // that lies in a groove of the ulna stays there.
  for (int k = 0; k < npair; k++) {
    const Long *g = LG + pairs[k][2]; int a = pairs[k][1], b = pairs[k][0];
    for (int i = 0; i < n; i++) { float *w = P->W + (size_t)i * nseg, S = w[a] + w[b], d[3]; if (S <= 0 || c->aA[i] >= 0) continue; sub3(c->X[i], g->a, d); float f = c->groove == a ? 0 : clampf((dot3(d, g->u) / g->l - 0.25f) / 0.5f, 0, 1); f *= f * (3 - 2 * f); w[a] = S * (1 - f); w[b] = S * f; }
  }
  for (int r = 0; r < 30; r++) {
    memcpy(V, P->W, (size_t)n * nseg * 4);
    for (int i = 0; i < n; i++) if (c->tf[i] > 0.5f && c->aA[i] < 0) {
      float a = 0.4f * c->wd[i], *w = P->W + (size_t)i * nseg; for (int s = 0; s < nseg; s++) w[s] = a * V[(size_t)i * nseg + s];
      for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; if (c->tf[j] <= 0.5f) continue; float d[3]; sub3(c->X[j], c->X[i], d); norm3(d); float co = dot3(d, c->fib[i]), g = c->w[k] * fmaxf(0, 1 - 1.6f * co * co); if (g <= 0) continue; a += g; for (int s = 0; s < nseg; s++) w[s] += g * V[(size_t)j * nseg + s]; }
      for (int s = 0; s < nseg; s++) w[s] /= a;
    }
  }
  free(V);
}
// the nodes carried along by their bones: the course at a step
static void carried(const Cl *c, Placed *P, int t) {
  float pair[4][12]; for (int k = 0; k < npair; k++) memset(pair[k], 0, 48);
  for (int i = 0; i < c->n; i++) {
    const float *W = P->W + (size_t)i * nseg; float o[3] = {0}, D[9] = {0}, y[3], sw = 0; int m1 = 0; const float *only = NULL;
    for (int s = 0; s < nseg; s++) {
      float w = W[s]; if (w < 1e-3f) continue; const float *m = seg(t, s);
      for (int k = 0; k < npair; k++) if (s == pairs[k][0] || s == pairs[k][1]) { float a = W[pairs[k][0]], b = W[pairs[k][1]]; if (a < 1e-3f || b < 1e-3f) break; if (s == pairs[k][1]) { w = 0; break; } between(seg(t, pairs[k][0]), seg(t, pairs[k][1]), b / (a + b), pair[k]); m = pair[k]; w = a + b; }
      if (w <= 0) continue;
      xf(m, c->X[i], y); sw += w; m1++; only = m; for (int e = 0; e < 3; e++) o[e] += w * y[e]; for (int u = 0; u < 9; u++) D[u] += w * m[u / 3 * 4 + u % 3];
    }
    for (int e = 0; e < 3; e++) P->cr[i][e] = o[e] / sw;
    if (m1 == 1) for (int u = 0; u < 9; u++) P->cR[i * 9 + u] = only[u / 3 * 4 + u % 3]; else { float R[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; rotfit(D, R); memcpy(P->cR + i * 9, R, 36); }
  }
}
static Placed place_init(const Cl *c, const int *hs, const int *ps, const float *pw, const float *bc) {
  int n = c->n; Placed P = {0}; P.on = calloc(n, 1); P.of = malloc(n * 4); P.S = calloc(n, sizeof(Strand)); P.C = calloc(n, sizeof(Curve)); P.cR = malloc(n * 36); P.cr = malloc(n * 12); P.e = calloc(n, 4); P.e1 = calloc(n, 4);
  int *up = malloc(n * 4), *dn = malloc(n * 4), *id = malloc(n * 8); neighbours(c, up, dn);
  float *far = malloc(n * 4); for (int i = 0; i < n; i++) { far[i] = 1e9; float l = 0; if (c->tf[i] > 0.5f) for (int j = i, k = 0; j >= 0 && k < n; k++) { if (hs[j] >= 0) { far[i] = l; break; } if (up[j] < 0 || c->au[j] >= 0) break; l += dist3(c->X[j], c->X[up[j]]); j = up[j]; } }
  // and whatever lies beyond the last sheath, on the way to the insertion
  for (int r = 0, ch = 1; ch && r < n; r++) { ch = 0; for (int i = 0; i < n; i++) if (far[i] > 1e8f && c->tf[i] > 0.5f && dn[i] >= 0 && far[dn[i]] == 0) { far[i] = 0; ch = 1; } }
  shares(c, &P, hs, ps, pw); carried(c, &P, 0);
  for (int i = 0; i < n; i++) {
    P.of[i] = -1; if (c->aA[i] >= 0 || c->aC[i] >= 0 || far[i] > 60) continue;
    Strand *S = P.S + P.n; int a = 0, b = 0; float l = 0;
    int flesh = 0; for (int j = i; a < n; j = up[j]) { id[a++] = j; flesh |= c->tf[j] < 0.4f; if (up[j] < 0 || (c->au[j] >= 0 && j != i)) break; }
    if (flesh) continue; // the tendon at the origin of the muscle
    for (int k = 0; k < a / 2; k++) { int q = id[k]; id[k] = id[a - 1 - k]; id[a - 1 - k] = q; } S->me = a - 1; b = a;
    for (int j = i; dn[j] >= 0 && l < 95 && c->au[j] < 0;) { l += dist3(c->X[j], c->X[dn[j]]); j = dn[j]; id[b++] = j; }
    if (b < 3 || a < 2) continue;
    S->m = b; S->id = malloc(b * 4); memcpy(S->id, id, b * 4); S->f0 = malloc(b * sizeof(f3));
    Curve *C = P.C + P.n; curve(C, c, S, P.cr, P.cR, bc, 0);
    for (int k = 0, j = 0; k < C->n && j < b; k++) if (C->q[k] >= j - 1e-4f) { float p[3], q; along(C, C->s[k], p, S->f0[j], &q); if (j == S->me) { S->l0 = C->s[k]; sub3(c->X[i], C->p[k], S->o); } j++; }
    P.on[i] = 1; P.of[i] = P.n++;
  }
  free(up); free(dn); free(id); free(far);
  return P;
}
static void place(const Cl *c, Placed *P, const int *hs, const int *ps, const float *pw, const float *bc, int t, f3 *x, float *R) {
  int n = c->n; (void)hs; (void)ps; (void)pw; carried(c, P, t);
  for (int i = 0; i < n; i++) if (P->on[i]) { Strand *S = P->S + P->of[i]; Curve *C = P->C + P->of[i]; curve(C, c, S, P->cr, P->cR, bc, t); int k = 0; while (k < C->n - 1 && C->q[k] < S->me - 1e-4f) k++; P->e[i] = C->s[k] - S->l0; } else P->e[i] = 0;
  // where tendons join, neighbours side by side glide together
  for (int r = 0; r < 10; r++) {
    for (int i = 0; i < n; i++) if (P->on[i]) { float a = 0.3f * c->wd[i], b = a * P->e[i]; for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; if (!P->on[j]) continue; float d[3]; sub3(c->X[j], c->X[i], d); norm3(d); float co = dot3(d, c->fib[i]), w = c->w[k] * fmaxf(0, 1 - 1.6f * co * co); a += w; b += w * P->e[j]; } P->e1[i] = b / a; }
    for (int i = 0; i < n; i++) if (P->on[i]) P->e[i] = P->e1[i];
  }
  for (int i = 0; i < n; i++) if (P->on[i]) {
    const Strand *S = P->S + P->of[i]; const Curve *C = P->C + P->of[i]; int k = 0; while (k < C->n - 1 && C->q[k] < S->me - 1e-4f) k++;
    float p[3], d[3], q, f[3], h[3], A[9], B[9], D[9]; along(C, C->s[k] - P->e[i], p, d, &q);
    int j = (int)q, j1 = j + 1 < S->m ? j + 1 : j; float w = q - j; const float *a = P->cR + S->id[j] * 9, *b = P->cR + S->id[j1] * 9;
    for (int u = 0; u < 9; u++) D[u] = a[u] * (1 - w) + b[u] * w; memcpy(B, w < 0.5f ? a : b, 36); rotfit(D, B);
    for (int e = 0; e < 3; e++) f[e] = S->f0[j][e] * (1 - w) + S->f0[j1][e] * w; norm3(f); mulv(B, f, h);
    align(h, d, A); mulm(A, B, A); align(S->f0[S->me], f, B); mulm(A, B, R + i * 9);
    mulv(R + i * 9, S->o, h); for (int e = 0; e < 3; e++) x[i][e] = p[e] + h[e];
  }
}
static void place_free(Placed *P, int n) { free(P->W); for (int k = 0; k < P->n; k++) { free(P->S[k].id); free(P->S[k].f0); free(P->C[k].p); free(P->C[k].q); free(P->C[k].s); } (void)n; free(P->on); free(P->of); free(P->S); free(P->C); free(P->cR); free(P->cr); free(P->e); free(P->e1); }

// switches for finding out what causes a fault: RIG_OFF="contact sheath fascia update"
static int off(const char *what) { const char *e = getenv("RIG_OFF"); return e && strstr(e, what); }

typedef struct { float maxPen, stretch, comp, jerk, slack; int at; } Stat; // jerk: beside the bones it lies on; slack: length lost in folds

// the up to four bone segments a node lies beside, with weights that fall off quickly with the distance
static void beside(const Cl *c, int *ps, float *pw4) {
  for (int i = 0; i < c->n; i++) {
    float bd2[4] = {1e9, 1e9, 1e9, 1e9}; int id[4] = {-1, -1, -1, -1};
    for (int q = 0; q < nsdf && q < nseg; q++) {
      const Sdf *g = G + q; if (!g->np || (c->ride && arm[q])) continue; float m = 1e9; for (int k = 0; k < g->np; k++) { float e = dist3(g->p[k], c->X[i]); if (e < m) m = e; }
      int z = m < bd2[3] ? 3 : -1; if (z < 0) continue; while (z > 0 && bd2[z - 1] > m) { bd2[z] = bd2[z - 1]; id[z] = id[z - 1]; z--; } bd2[z] = m; id[z] = q;
    }
    float s2 = 0; for (int k = 0; k < 4; k++) { ps[i * 4 + k] = id[k]; float e = id[k] < 0 ? 0 : 1 / ((bd2[k] + 3) * (bd2[k] + 3)); e *= e; pw4[i * 4 + k] = e; s2 += e; } for (int k = 0; k < 4; k++) pw4[i * 4 + k] /= s2;
  }
}

static void ride_along(Cl *c) {
  int n = c->n; int *ps = malloc(n * 16); float *w = calloc(n * 4, 4), *W = calloc((size_t)n * nseg, 4), *V = malloc((size_t)n * nseg * 4); beside(c, ps, w);
  for (int i = 0; i < n; i++) for (int k = 0; k < 4; k++) if (ps[i * 4 + k] >= 0) W[(size_t)i * nseg + ps[i * 4 + k]] += w[i * 4 + k];
  for (int r = 0; r < 8; r++) { // even the weights out so that the muscle bends smoothly from bone to bone
    memcpy(V, W, (size_t)n * nseg * 4);
    for (int i = 0; i < n; i++) for (int s = 0; s < nseg; s++) { float a = 0; for (int k = c->st[i]; k < c->st[i + 1]; k++) a += c->w[k] * V[(size_t)c->adj[k] * nseg + s]; W[(size_t)i * nseg + s] = 0.5f * V[(size_t)i * nseg + s] + 0.5f * a / c->wd[i]; }
  }
  for (int t = 0; t < nstep; t++) for (int i = 0; i < n; i++) {
    float o[3] = {0}, D[9] = {0}, x[3];
    for (int s = 0; s < nseg; s++) { float a = W[(size_t)i * nseg + s]; if (a < 1e-4f) continue; const float *m = seg(t, s); xf(m, c->X[i], x); for (int e = 0; e < 3; e++) { o[e] += a * x[e]; for (int f = 0; f < 3; f++) D[e * 3 + f] += a * m[e * 4 + f]; } }
    float R[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; rotfit(D, R); memcpy(c->xs + (size_t)t * n + i, o, 12); memcpy(c->Rs + ((size_t)t * n + i) * 9, R, 36);
    float I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; memcpy(c->Fs + ((size_t)t * n + i) * 9, I, 36);
  }
  free(ps); free(w); free(W); free(V);
}

// Where contacts change from one step to the next a tendon can hop to and fro. Beside the bones that carry it the way of
// every node is evened out over the steps before and after; the anatomical position stays as it is.
static void even(Cl *c, const int *ps, const float *pw, const uint8_t *fx, Stat *sta) {
  int n = c->n; f3 *q = malloc(nstep * sizeof(f3)), *r = malloc(nstep * sizeof(f3)); float *A = malloc(nstep * 72), *B = malloc(nstep * 72);
  for (int i = 0; i < n; i++) {
    for (int t = 0; t < nstep; t++) {
      memset(q[t], 0, 12); float y[3]; for (int k = 0; k < 4; k++) { float w = pw[i * 4 + k]; int s = ps[i * 4 + k]; if (s < 0 || w < 1e-4f) continue; xf(seg(t, s), c->X[i], y); for (int e = 0; e < 3; e++) q[t][e] += w * y[e]; }
      for (int e = 0; e < 3; e++) r[t][e] = c->xs[(size_t)t * n + i][e] - q[t][e]; memcpy(A + t * 18, c->Rs + ((size_t)t * n + i) * 9, 36); memcpy(A + t * 18 + 9, c->Fs + ((size_t)t * n + i) * 9, 36);
    }
    for (int it = 0; it < 3 && !fx[i]; it++) {
      float p[3]; memcpy(p, r[0], 12); for (int t = 1; t < nstep; t++) { const float *z = r[t + 1 < nstep ? t + 1 : t]; float o[3]; for (int e = 0; e < 3; e++) { o[e] = r[t][e]; r[t][e] = 0.5f * o[e] + 0.25f * (p[e] + z[e]); } memcpy(p, o, 12); }
      memcpy(B, A, nstep * 72); for (int t = 1; t < nstep; t++) for (int e = 0; e < 18; e++) A[t * 18 + e] = 0.5f * B[t * 18 + e] + 0.25f * (B[t * 18 - 18 + e] + B[(t + 1 < nstep ? t + 1 : t) * 18 + e]);
    }
    for (int t = 1; t < nstep; t++) {
      if (!fx[i]) { for (int e = 0; e < 3; e++) c->xs[(size_t)t * n + i][e] = q[t][e] + r[t][e]; float *R = c->Rs + ((size_t)t * n + i) * 9; rotfit(A + t * 18, R); memcpy(c->Fs + ((size_t)t * n + i) * 9, A + t * 18 + 9, 36); }
      if (t > 1) { float a = 0; for (int e = 0; e < 3; e++) { float d = r[t][e] - 2 * r[t - 1][e] + r[t - 2][e]; a += d * d; } if (sqrtf(a) > sta->jerk) { sta->jerk = sqrtf(a); sta->at = t; } }
    }
  }
  free(q); free(r); free(A); free(B);
}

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
  if (c->ride) { // at rest unless one of the bones beside it moves
    uint8_t near[MAXSEG] = {0}; for (int q = 0; q < nsdf && q < nseg; q++) { const Sdf *g = G + q; if (arm[q]) continue; for (int k = 0; k < g->np && !near[q]; k += 4) for (int i = 0; i < n; i += 3) if (dist3(g->p[k], c->X[i]) < 25) { near[q] = 1; break; } }
    for (int q = 0; q < nseg; q++) if (near[q]) { if (s0 < 0) s0 = q; for (int t = 0; t < nstep; t++) for (int e = 0; e < 8; e++) { float p[3] = {box[e & 1][0], box[e >> 1 & 1][1], box[e >> 2 & 1][2]}, a[3], b[3]; xf(seg(t, q), p, a); xfi(seg(t, s0), a, b); mv = fmaxf(mv, dist3(b, p)); } }
  }
  for (int k = 0; k < c->nover && s0 >= 0 && mv < 0.25f; k++) { // or one of the muscles it covers
    const Cl *d = cs + c->over[k]; if (!d->xs) continue;
    for (int t = 0; t < nstep; t += 2) for (int i = 0; i < d->n; i += 3) { float p[3]; xfi(seg(t, s0), d->xs[(size_t)t * d->n + i], p); if (dist3(p, d->X[i]) > 1) { mv = 1e3; t = nstep; break; } }
  }
  c->rigid = -1;
  if (s0 >= 0 && mv < 0.25f) {
    c->rigid = s0;
    for (int t = 0; t < nstep; t++) { const float *m = seg(t, s0); float R[9] = {m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]}; for (int i = 0; i < n; i++) { xf(m, c->X[i], c->xs[(size_t)t * n + i]); memcpy(c->Rs + ((size_t)t * n + i) * 9, R, 36); } }
    return;
  }
  c->Fs = malloc((size_t)nstep * n * 36);
  if (c->ride) { ride_along(c); return; }
  // ends that sit on another muscle
  c->tn = calloc(n * 4 + 1, 4); c->tw = calloc(n * 4 + 1, 4);
  for (int i = 0; i < n; i++) if (c->aC[i] >= 0) {
    const Cl *d = cs + c->aC[i]; int id[5]; float dd[5]; int m = 0;
    for (int j = 0; j < d->n; j++) { float e = dist3(c->X[i], d->X[j]); int q = m < 4 ? m++ : (dd[3] > e ? 3 : -1); if (q < 0) continue; while (q > 0 && dd[q - 1] > e) { dd[q] = dd[q - 1]; id[q] = id[q - 1]; q--; } dd[q] = e; id[q] = j; }
    float s = 0; for (int a = 0; a < m; a++) { float w = 1 / (dd[a] * dd[a] + 1); c->tn[i * 4 + a] = id[a]; c->tw[i * 4 + a] = w; s += w; } for (int a = 0; a < m; a++) c->tw[i * 4 + a] /= s;
  }
  // muscles underneath that may be touched
  int nd = 0, dl[256];
  for (int d = 0; d < ci && nd < 256 && c->touch; d++) {
    const Cl *q = cs + d; if (q->nohit || !q->xs || off("contact")) continue; int ok = 1; for (int k = 0; k < c->nskip; k++) if (c->skip[k] == d || c->skip[k] == -1 - d) ok = 0; for (int i = 0; i < n && ok; i++) if (c->aC[i] == d) ok = 0; if (!ok) continue; // a belly that springs from another one is not kept off it
    int hit = 0;
    for (int t = 0; t < nstep && !hit; t += 4) { float a[2][3] = {{1e9, 1e9, 1e9}, {-1e9, -1e9, -1e9}}; for (int j = 0; j < q->n; j++) for (int k = 0; k < 3; k++) { float x = q->xs[(size_t)t * q->n + j][k]; if (x < a[0][k]) a[0][k] = x; if (x > a[1][k]) a[1][k] = x; }
      float b[2][3] = {{1e9, 1e9, 1e9}, {-1e9, -1e9, -1e9}}; for (int i = 0; i < n; i++) if (c->aA[i] >= 0) { float x[3]; target(cs, c, t, i, x); for (int k = 0; k < 3; k++) { if (x[k] < b[0][k]) b[0][k] = x[k]; if (x[k] > b[1][k]) b[1][k] = x[k]; } }
      hit = 1; for (int k = 0; k < 3; k++) if (b[1][k] + 60 < a[0][k] || a[1][k] + 60 < b[0][k]) hit = 0; }
    if (hit) dl[nd++] = d;
  }
  Hash *hs = calloc(nd + 1, sizeof(Hash)); float *hc = calloc((size_t)nd * n + 1, 4); int8_t *sd = calloc((size_t)nd * n + 1, 1); int *hj = calloc((size_t)nd * n + 1, 4);
  for (int a = 0; a < nd; a++) {
    const Cl *d = cs + dl[a]; hash_build(hs + a, (const float *)d->xs, d->n, 8);
    for (int i = 0; i < n; i++) {
      float hg, nr[3], lat, off; int two, nj; hc[(size_t)a * n + i] = 1e9; hj[(size_t)a * n + i] = -1;
      if (!c->bd[i]) continue;
      if (surfel(d, hs + a, 0, c->X[i], &hg, nr, &lat, &two, &off, &nj)) { float h = two ? fabsf(hg) : hg; hj[(size_t)a * n + i] = nj; if (h > 0.35f * CAP(i, off) && lat < 0.8f * h + 4) { sd[(size_t)a * n + i] = two && hg < 0 ? -1 : 1; hc[(size_t)a * n + i] = h; } }
    }
    hash_free(hs + a);
  }
  // clearances to bones at rest
  float *bc = malloc((size_t)nseg * n * 4), *pl = malloc(n * 4);
  for (int i = 0; i < n; i++) {
    pl[i] = 1e9;
    for (int s = 0; s < nseg; s++) { float v; bc[(size_t)s * n + i] = 1e9; if (s < nsdf && sample(G + s, c->X[i], &v, NULL)) { bc[(size_t)s * n + i] = v; for (int q = 0; q < c->npull; q++) if (c->pull[q] == s && v < pl[i]) pl[i] = v; } }
    pl[i] = pl[i] < 14 ? pl[i] + 0.8f : 1e9;
  }
  // tendon sheath: where a tendon runs close to the bones named in the job it slides along its own course at
  // rest, which each of those bones carries with it (retinacula, annular ligaments, bony grooves)
  int *hs0 = malloc(n * 4), *cp = malloc(n * 4), nsh = 0; f3 *sp = malloc(n * sizeof(f3)), *sq = malloc(n * sizeof(f3)), *sf = malloc(n * sizeof(f3));
  for (int i = 0; i < n; i++) {
    hs0[i] = -1; cp[i] = -1; if (c->tf[i] < 0.5f || !c->npull || off("sheath")) continue; float bv = 12;
    for (int q = 0; q < c->npull; q++) { int s = c->pull[q]; float v; if (s < nsdf && sample(G + s, c->X[i], &v, NULL) && v < bv) { bv = v; hs0[i] = s; } }
    if (c->aA[i] >= 0 && hs0[i] >= 0) hs0[i] = c->aA[i];
    if (hs0[i] >= 0) { cp[i] = i; nsh++; }
  }
  for (int r = 0, ch = nsh; ch && r < 200; r++) { ch = 0; for (int i = 0; i < n; i++) if (cp[i] < 0 && c->tf[i] > 0.5f) for (int k = c->st[i]; k < c->st[i + 1]; k++) if (cp[c->adj[k]] >= 0) { cp[i] = cp[c->adj[k]]; ch = 1; break; } }
  int *fs = malloc(n * 4), *fs2 = malloc(n * 4); float *fk = calloc(n, 4), *fm = calloc(n, 4); // bone, second bone beside it and its share
  for (int i = 0; i < n; i++) {
    fs[i] = fs2[i] = -1; if (c->aA[i] >= 0 || c->aC[i] >= 0 || off("fascia")) continue;
    for (int q = 0; q < nlong; q++) {
      const Long *g = LG + q; if (g->limb != c->limb) continue; float d[3]; sub3(c->X[i], g->a, d); float t = dot3(d, g->u), p2 = dot3(d, d) - t * t, al = fabsf(dot3(c->fib[i], g->u));
      float w = fminf(clampf((t - 12 - 0.4f * c->loose[0]) / (40 + 1.6f * c->loose[0]), 0, 1), clampf((g->l - t - 12 - 0.4f * c->loose[1]) / (40 + 1.6f * c->loose[1]), 0, 1)) * clampf((al - 0.6f) / 0.25f, 0, 1) * clampf((78 - sqrtf(fmaxf(0, p2))) / 25, 0, 1);
      if (w > fk[i]) { fk[i] = w; fs[i] = g->s; fs2[i] = -1; }
      else if (w > 0 && w > 0.999f * fk[i] && q && dist3(g->a, LG[q - 1].a) < 1) { // two bones side by side: the nearer one counts more
        float m[2] = {1e9, 1e9}; int id[2] = {fs[i], g->s}; for (int e = 0; e < 2; e++) for (int k = 0; k < G[id[e]].np; k++) m[e] = fminf(m[e], dist3(G[id[e]].p[k], c->X[i]));
        float a = 1 / (m[0] * m[0] + 4), b = 1 / (m[1] * m[1] + 4); fs2[i] = g->s; fm[i] = b / (a + b);
      }
    }
  }
  int *ps = malloc(n * 16); float *pw4 = calloc(n * 4, 4); beside(c, ps, pw4);
  float *hv = malloc(n * 4); for (int i = 0; i < n; i++) { float v; hv[i] = c->off[i] + 0.8f; if (c->hull && hullSdf >= 0 && sample(G + hullSdf, c->X[i], &v, NULL)) hv[i] = fminf(hv[i], v); }
  f3 *x = malloc(n * sizeof(f3)), *xo = malloc(n * sizeof(f3)), *b = malloc(n * sizeof(f3)), *r = malloc(n * sizeof(f3)), *p = malloc(n * sizeof(f3)), *z = malloc(n * sizeof(f3)), *q = malloc(n * sizeof(f3)), *tg = malloc(n * sizeof(f3));
  float *R = malloc(n * 36), *F = malloc(n * 36), *RF = malloc(n * 36), *Pi = malloc(n * 36), *lam = malloc(n * 4), *tr = malloc(n * 4), *ls = malloc(n * 4), *ts = malloc(n * 4), *l2 = malloc(n * 4), *s2 = calloc(n, 4), *sh = calloc(n, 4), *XX = malloc(n * 36);
  for (int i = 0; i < n; i++) {
    memcpy(x[i], c->X[i], 12); memcpy(xo[i], c->X[i], 12); float I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; memcpy(R + i * 9, I, 36); lam[i] = tr[i] = 1;
    float A[9] = {0}; for (int k = c->st[i]; k < c->st[i + 1]; k++) { float d[3]; sub3(c->X[c->adj[k]], c->X[i], d); for (int a = 0; a < 3; a++) for (int e = 0; e < 3; e++) A[a * 3 + e] += c->w[k] * d[a] * d[e]; }
    float t = 0.15f * (A[0] + A[4] + A[8]) + 1e-6f; A[0] += t; A[4] += t; A[8] += t; ts[i] = t; inv3(A, XX + i * 9);
  }
  Paths Pa = paths(c); f3 *pw = malloc((Pa.max + 1) * 2 * sizeof(f3)); float *pn = malloc(n * 4); f3 *hold = calloc(n, sizeof(f3)); int calib = 1;
  float ten0 = c->tension;
  { // a thin tendon must not be drawn out by the pull of a thick belly
    double vb = 0, vt = 0, lb = 0, lt = 0; for (int i = 0; i < n; i++) { vb += c->vol[i] * (1 - c->tf[i]); vt += c->vol[i] * c->tf[i]; }
    for (int p = 0; p < Pa.n; p++) { lb += Pa.lb[p]; float l = 0; for (int k = Pa.st[p] + 1; k < Pa.st[p + 1]; k++) l += dist3(c->X[Pa.id[k]], c->X[Pa.id[k - 1]]); lt += l - Pa.lb[p]; }
    if (Pa.n) { lb /= Pa.n; lt /= Pa.n; if (lt > 15 && vt > 0) ten0 = clampf(1.5 * c->tstiff * (vt / lt) / (vb / lb) / lt, 0.006f, c->tension); }
  }
  Placed Pl = {0}; int course = nsh && !c->touch; float *lc = calloc(Pa.n + 1, 4); uint8_t *fx = calloc(n, 1);
  if (course) { Pl = place_init(c, hs0, ps, pw4, bc); nsh = 0; } // these are placed; the sheath further down is for the biceps
  for (int i = 0; i < n; i++) fx[i] = c->aA[i] >= 0 || c->aC[i] >= 0 || (course && Pl.on[i]);
  int cap = n * 14; Con *K = malloc(cap * sizeof(Con));
  // weights that spread the change of length along the fibres
  int nadj = c->st[n]; float *wl = malloc(nadj * 4 + 4), *wt = malloc(nadj * 4 + 4);
  for (int i = 0; i < n; i++) for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; float d[3]; sub3(c->X[j], c->X[i], d); float l = norm3(d), co = fabsf(dot3(d, c->fib[i])); int ten = c->tf[i] > 0.5f || c->tf[j] > 0.5f; (void)l; wl[k] = ten ? 0 : c->w[k] * (c->sheet ? co * co * co * co + 0.03f : co * co + 0.25f); wt[k] = ten ? 0 : c->w[k]; }
  for (int t = 0; t < nstep; t++) {
    for (int a = 0; a < nd; a++) { const Cl *d = cs + dl[a]; hash_build(hs + a, (const float *)(d->xs + (size_t)t * d->n), d->n, 8); }
    for (int i = 0; i < n; i++) if (c->aA[i] >= 0 || c->aC[i] >= 0) target(cs, c, t, i, tg[i]);
    if (t > 0) for (int i = 0; i < n; i++) {
      float o[3] = {0}, D[9] = {0};
      for (int k = 0; k < 4; k++) {
        int q = ps[i * 4 + k]; float w = pw4[i * 4 + k]; if (q < 0 || w < 1e-3f) { if (q >= 0) { const float *m = seg(t, q); (void)m; } if (w > 0) { for (int e = 0; e < 3; e++) o[e] += w * x[i][e]; D[0] += w; D[4] += w; D[8] += w; } continue; }
        const float *a = seg(t - 1, q), *b2 = seg(t, q); float y[3], z2[3]; xfi(a, x[i], y); xf(b2, y, z2); for (int e = 0; e < 3; e++) o[e] += w * z2[e];
        for (int u = 0; u < 3; u++) for (int v = 0; v < 3; v++) D[u * 3 + v] += w * (b2[u * 4] * a[v * 4] + b2[u * 4 + 1] * a[v * 4 + 1] + b2[u * 4 + 2] * a[v * 4 + 2]);
      }
      memcpy(x[i], o, 12); float I[9] = {1, 0, 0, 0, 1, 0, 0, 0, 1}; rotfit(D, I); mulm(I, R + i * 9, R + i * 9);
    }
    if (nsh) {
      for (int i = 0; i < n; i++) if (hs0[i] >= 0) { const float *m = seg(t, hs0[i]); xf(m, c->X[i], sp[i]); for (int a = 0; a < 3; a++) sf[i][a] = m[a * 4] * c->fib[i][0] + m[a * 4 + 1] * c->fib[i][1] + m[a * 4 + 2] * c->fib[i][2]; }
      // round off the corners that a bent joint leaves in the course
      for (int r = 0; r < 6; r++) {
        for (int i = 0; i < n; i++) if (hs0[i] >= 0) { float d[3] = {0}, w = 0; int out = 0; for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; if (hs0[j] < 0) { out = 1; continue; } float a[3], b0[3]; sub3(sp[j], sp[i], a); sub3(c->X[j], c->X[i], b0); const float *m = seg(t, hs0[i]); float b1[3] = {m[0] * b0[0] + m[1] * b0[1] + m[2] * b0[2], m[4] * b0[0] + m[5] * b0[1] + m[6] * b0[2], m[8] * b0[0] + m[9] * b0[1] + m[10] * b0[2]}; for (int e = 0; e < 3; e++) d[e] += c->w[k] * (a[e] - b1[e]); w += c->w[k]; } (void)out; for (int e = 0; e < 3; e++) sq[i][e] = sp[i][e] + (w > 0 && c->aA[i] < 0 ? 0.5f * d[e] / w : 0); }
        for (int i = 0; i < n; i++) if (hs0[i] >= 0) memcpy(sp[i], sq[i], 12);
      }
      for (int r = 0; r < 3; r++) { for (int i = 0; i < n; i++) if (hs0[i] >= 0) { float d[3] = {0}; for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; if (hs0[j] < 0) continue; for (int e = 0; e < 3; e++) d[e] += c->w[k] * sf[j][e]; } for (int e = 0; e < 3; e++) sq[i][e] = sf[i][e] * c->wd[i] + d[e]; norm3(sq[i]); } for (int i = 0; i < n; i++) if (hs0[i] >= 0) memcpy(sf[i], sq[i], 12); }
    }
    if (course) {
      place(c, &Pl, hs0, ps, pw4, bc, t, tg, R); for (int i = 0; i < n; i++) if (Pl.on[i]) memcpy(x[i], tg[i], 12);
      // the belly makes up for what the tendon glides
      for (int p = 0; p < Pa.n; p++) { const int *id = Pa.id + Pa.st[p]; int m = Pa.st[p + 1] - Pa.st[p], k = 0; while (k < m && !Pl.on[id[k]]) k++; lc[p] = k < m && k > 0 ? Pa.l0[p] + Pl.e[id[k]] + path_len((const f3 *)Pl.cr, id, k + 1, Pa.k[p], pw) - path_len(c->X, id, k + 1, Pa.k[p], pw) : -1; }
    }
    int isKey = 0; for (int k = 0; k < nkey; k++) isKey |= keys[k] == t;
    // the forces that keep the shape of rest fade as the ends of the muscle move against each other
    float shift = 0; { float a[3], b0[3]; int r = -1; for (int i = 0; i < n; i++) if (c->aA[i] >= 0) { r = c->aA[i]; break; } if (r >= 0) for (int i = 0; i < n; i++) if (c->aA[i] >= 0) { memcpy(a, tg[i], 12); xfi(seg(t, r), a, b0); shift = fmaxf(shift, dist3(b0, c->X[i])); } }
    float keep = clampf(1 - (shift - 15) / 60, 0, 1); keep = keep * keep * (3 - 2 * keep);
    int NI = t == 0 ? 90 : isKey ? 44 : 22;
    int dbgk = 0;
    for (int it = 0; it < NI; it++) {
      // how much is each part stretched, and what should it be
      for (int i = 0; i < n; i++) {
        float A[9] = {0}; const float *Ri = R + i * 9;
        for (int k = c->st[i]; k < c->st[i + 1]; k++) { float d[3], e[3]; sub3(c->X[c->adj[k]], c->X[i], d); sub3(x[c->adj[k]], x[i], e); for (int a = 0; a < 3; a++) for (int s = 0; s < 3; s++) A[a * 3 + s] += c->w[k] * e[a] * d[s]; }
        float *f0 = F + i * 9; if (it || t) { float Q[9]; mulm(Ri, f0, Q); for (int a = 0; a < 9; a++) A[a] += ts[i] * Q[a]; } else for (int a = 0; a < 9; a++) A[a] += ts[i] * Ri[a];
        mulm(A, XX + i * 9, A);
        float af[3], ag[3], rf[3], rg[3]; mulv(A, c->fib[i], af); mulv(A, c->bi[i], ag); mulv(Ri, c->fib[i], rf); mulv(Ri, c->bi[i], rg);
        l2[i] = clampf(dot3(ag, rg), 0.4f, 2.0f); s2[i] = clampf(0.5f * (dot3(ag, rf) + dot3(af, rg)), -0.9f, 0.9f);
      }
      // fibres: the way from end to end sets how much the flesh has to shorten or stretch
      for (int i = 0; i < n; i++) { ls[i] = 0; pn[i] = 0; }
      for (int p = 0; p < Pa.n; p++) {
        const int *id = Pa.id + Pa.st[p]; int m = Pa.st[p + 1] - Pa.st[p]; float l = course && lc[p] > 0 ? lc[p] : path_len((const f3 *)x, id, m, Pa.k[p], pw), v = clampf((l - Pa.l0[p] + Pa.lb[p]) / Pa.lb[p], 0.3f, 2.6f);
        for (int k = 0; k < m; k++) { ls[id[k]] += v; pn[id[k]] += 1; }
      }
      for (int s = 0; s < 24; s++) for (int i = 0; i < n; i++) {
        if (c->tf[i] > 0.5f) { lam[i] = 1; continue; }
        float a = pn[i] > 0 ? 0.35f * c->wd[i] : 0, sw = a + 1e-9f, sv = a ? a * ls[i] / pn[i] : 0; for (int k = c->st[i]; k < c->st[i + 1]; k++) { sw += wl[k]; sv += wl[k] * lam[c->adj[k]]; }
        if (sw > 1e-6f) lam[i] += 0.9f * (sv / sw - lam[i]);
      }
      // across the fibres sheets give way evenly; a little of the resistance stays so that they keep their width
      if (c->sheet) for (int s = 0; s < 40; s++) for (int i = 0; i < n; i++) {
        if (c->tf[i] > 0.5f) { tr[i] = 1; continue; }
        float a = 0.06f * c->wd[i], sw = a, sv = a * (1 + 0.85f * (l2[i] - 1)); for (int k = c->st[i]; k < c->st[i + 1]; k++) { sw += wt[k]; sv += wt[k] * tr[c->adj[k]]; }
        tr[i] += 0.9f * (sv / sw - tr[i]);
      }
      // the fibres of a sheet can slide along each other
      if (c->sheet) for (int s = 0; s < 24; s++) for (int i = 0; i < n; i++) {
        if (c->tf[i] > 0.5f) { sh[i] = 0; continue; }
        float a = 0.12f * c->wd[i], sw = a, sv = a * 0.93f * s2[i]; for (int k = c->st[i]; k < c->st[i + 1]; k++) { sw += wt[k]; sv += wt[k] * sh[c->adj[k]]; }
        sh[i] += 0.9f * (sv / sw - sh[i]);
      }
      for (int i = 0; i < n; i++) {
        float ten = c->tf[i], l = clampf(lam[i] * (1 - ten0), 0.4f, 2.3f), g, h;
        if (c->sheet) { g = clampf(tr[i], 0.5f, 1.7f); h = clampf(1 / (l * g), 0.6f, 1.7f); } else g = h = clampf(1 / sqrtf(l), 0.72f, 1.5f);
        l = l + (1 - l) * ten; g = g + (1 - g) * ten; h = h + (1 - h) * ten;
        const float *a = c->fib[i], *e = c->bi[i], *m = c->nrm[i];
        for (int u = 0; u < 3; u++) for (int v = 0; v < 3; v++) F[i * 9 + u * 3 + v] = l * a[u] * a[v] + g * e[u] * e[v] + h * m[u] * m[v] + sh[i] * (a[u] * e[v] + e[u] * a[v]);
      }
      if (calib) { // forces that keep the muscle in its shape at rest although it is under tension
        calib = 0;
        for (int i = 0; i < n; i++) { float s[3] = {0}; for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; float d[3], u[3], v[3]; sub3(c->X[i], c->X[j], d); mulv(F + i * 9, d, u); mulv(F + j * 9, d, v); for (int a = 0; a < 3; a++) s[a] += c->w[k] * (d[a] - 0.5f * (u[a] + v[a])); }
          // the pull along the fibres is left in place: it keeps the tendons taut
          float ax = dot3(s, c->fib[i]); for (int a = 0; a < 3; a++) hold[i][a] = s[a] - ax * c->fib[i][a]; }
      }
      // rotations
      for (int i = 0; i < n; i++) {
        if (course && Pl.on[i]) continue;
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
        if (fx[i]) continue;
        float v, gr[3], y[3]; int best = -1; float bv = 1e9, bg[3];
        for (int s = 0; s < nsdf && s < nseg; s++) {
          if (!G[s].d) continue;
          const float *m = seg(t, s); float cc[3]; xf(m, G[s].c, cc); if (dist3(cc, x[i]) > G[s].r) continue;
          xfi(m, x[i], y); if (!sample(G + s, y, &v, gr)) continue;
          for (int k = 0; k < c->npull; k++) if (c->pull[k] == s && v < bv) { bv = v; best = s; float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]}; memcpy(bg, w, 12); }
          float cl = fminf(c->off[i] + 0.8f, bc[(size_t)s * n + i] + 0.3f * dist3(y, c->X[i]));
          if (v < cl && nk < cap) { float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]}; K[nk].i = i; memcpy(K[nk].n, w, 12); K[nk].b = dot3(w, x[i]) + fminf(cl - v, 6); K[nk].k = 4 * c->wd[i]; nk++; if (it == NI - 1) sta->maxPen = fmaxf(sta->maxPen, cl - v); }
        }
        if (fk[i] > 0 && nk + 1 < cap) {
          float y0[3], d[3], f[3], g0[3], h0[3]; xf(seg(t, fs[i]), c->X[i], y0); if (fs2[i] >= 0) { float y1[3]; xf(seg(t, fs2[i]), c->X[i], y1); for (int e = 0; e < 3; e++) y0[e] += fm[i] * (y1[e] - y0[e]); } sub3(x[i], y0, d); mulv(R + i * 9, c->fib[i], f); mulv(R + i * 9, c->bi[i], g0); mulv(R + i * 9, c->nrm[i], h0);
          float a = dot3(d, f), e2 = dot3(d, d) - a * a, k = c->fascia * fk[i] * c->wd[i] / (1 + e2 / 144);
          K[nk].i = i; memcpy(K[nk].n, g0, 12); K[nk].b = dot3(g0, y0) + a * dot3(g0, f); K[nk++].k = k; K[nk].i = i; memcpy(K[nk].n, h0, 12); K[nk].b = dot3(h0, y0) + a * dot3(h0, f); K[nk++].k = k;
        }
        if (nsh && cp[i] >= 0 && nk + 1 < cap) {
          int k0 = cp[i]; float e0 = dist3(x[i], sp[k0]); for (int moved = 1; moved;) { moved = 0; for (int k = c->st[k0]; k < c->st[k0 + 1]; k++) { int j = c->adj[k]; if (hs0[j] < 0) continue; float e = dist3(x[i], sp[j]); if (e < e0 - 1e-4f) { e0 = e; k0 = j; moved = 1; break; } } }
          cp[i] = k0; const float *f = sf[k0]; float d[3]; sub3(x[i], sp[k0], d); float al = dot3(d, f);
          if (fabsf(al) < 0.8f * c->h[k0] + 1) {
            float e1[3], e2[3]; cross3(f, c->nrm[k0], e1); if (norm3(e1) < 0.1f) { float q[3] = {f[1], f[2], f[0]}; cross3(f, q, e1); norm3(e1); } cross3(f, e1, e2);
            K[nk].i = i; memcpy(K[nk].n, e1, 12); K[nk].b = dot3(e1, sp[k0]); K[nk++].k = 0.7f * c->wd[i]; K[nk].i = i; memcpy(K[nk].n, e2, 12); K[nk].b = dot3(e2, sp[k0]); K[nk++].k = 0.7f * c->wd[i];
          }
        }
        if (c->hull && hullSdf >= 0) { const float *m = seg(t, hullSeg); xfi(m, x[i], y); if (sample(G + hullSdf, y, &v, gr) && v < hv[i] && nk < cap) { float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]}; K[nk].i = i; memcpy(K[nk].n, w, 12); K[nk].b = dot3(w, x[i]) + fminf(hv[i] - v, 6); K[nk].k = 4 * c->wd[i]; nk++; } }
        if (c->bd[i]) for (int a = 0; a < nd; a++) {
          float hg, nr[3], lat, off; int two, nj; const Cl *dc = cs + dl[a]; if (!surfel(dc, hs + a, t, x[i], &hg, nr, &lat, &two, &off, &nj)) continue;
          int8_t si = sd[(size_t)a * n + i]; if (!si) continue;
          if (two && si < 0) { hg = -hg; nr[0] = -nr[0]; nr[1] = -nr[1]; nr[2] = -nr[2]; }
          float cl = fminf(hc[(size_t)a * n + i] + 1.3f * (1 - keep), CAP(i, off) + 0.7f * (1 - keep));
          if (hg >= cl || lat > 12 || cl - hg > 12) continue;
          float push = cl - hg, fa = clampf((12 - lat) / 4, 0, 1);
          if (nk < cap) { K[nk].i = i; memcpy(K[nk].n, nr, 12); K[nk].b = dot3(nr, x[i]) + fminf(push, 3); K[nk].k = 1.2f * fa * c->wd[i]; nk++; }
        }
      }
      // the corner of a bone (the lower angle of the shoulder blade under latissimus dorsi) fits between the nodes of a
      // sheet: the middle of a long link is kept off the bones too
      if (c->sheet) for (int i = 0; i < n; i++) for (int k = c->st[i]; k < c->st[i + 1]; k++) {
        int j = c->adj[k]; if (j < i || (fx[i] && fx[j]) || dist3(x[i], x[j]) < 7) continue;
        float mx[3], y[3], v, gr[3]; for (int e = 0; e < 3; e++) mx[e] = 0.5f * (x[i][e] + x[j][e]);
        for (int s = 0; s < nsdf && s < nseg; s++) {
          if (!G[s].d) continue;
          const float *m = seg(t, s); float cc[3]; xf(m, G[s].c, cc); if (dist3(cc, mx) > G[s].r) continue;
          float want = 0.5f * (c->off[i] + c->off[j]) + 0.8f; xfi(m, mx, y); if (!sample(G + s, y, &v, gr) || v >= want) continue;
          float x0[3], v0 = 1e9; for (int e = 0; e < 3; e++) x0[e] = 0.5f * (c->X[i][e] + c->X[j][e]); sample(G + s, x0, &v0, NULL);
          float cl = fminf(want, v0 + 0.3f * dist3(y, x0)); if (v >= cl) continue;
          float w[3] = {m[0] * gr[0] + m[1] * gr[1] + m[2] * gr[2], m[4] * gr[0] + m[5] * gr[1] + m[6] * gr[2], m[8] * gr[0] + m[9] * gr[1] + m[10] * gr[2]};
          for (int e = 0; e < 2 && nk < cap; e++) { int a = e ? j : i; if (fx[a]) continue; K[nk].i = a; memcpy(K[nk].n, w, 12); K[nk].b = dot3(w, x[a]) + fminf(cl - v, 6); K[nk].k = 1.5f * c->wd[a]; nk++; }
        }
      }
      dbgk = nk;
      if (getenv("RIG_DEBUG") && t < 1 && nk) for (int k = 0; k < nk && k < 6; k++) fprintf(stderr, "  it %d contact node %d push %.3f\n", it, K[k].i, K[k].b - dot3(K[k].n, x[K[k].i]));
      // positions
      for (int i = 0; i < n; i++) {
        float s[3] = {0}; for (int k = c->st[i]; k < c->st[i + 1]; k++) { int j = c->adj[k]; float d[3], u[3], v[3]; sub3(c->X[i], c->X[j], d); mulv(RF + i * 9, d, u); mulv(RF + j * 9, d, v); float w = 0.5f * c->w[k]; s[0] += w * (u[0] + v[0]); s[1] += w * (u[1] + v[1]); s[2] += w * (u[2] + v[2]); }
        float hr[3]; mulv(R + i * 9, hold[i], hr); for (int k = 0; k < 3; k++) s[k] += keep * hr[k];
        float D[9] = {c->wd[i], 0, 0, 0, c->wd[i], 0, 0, 0, c->wd[i]};
        if (fx[i]) { float ka = 60 * c->wd[i]; D[0] += ka; D[4] += ka; D[8] += ka; for (int k = 0; k < 3; k++) s[k] += ka * tg[i][k]; }
        memcpy(b[i], s, 12); memcpy(Pi + i * 9, D, 36);
      }
      for (int k = 0; k < nk; k++) { float *D = Pi + K[k].i * 9; for (int a = 0; a < 3; a++) { b[K[k].i][a] += K[k].k * K[k].b * K[k].n[a]; for (int e = 0; e < 3; e++) D[a * 3 + e] += K[k].k * K[k].n[a] * K[k].n[e]; } }
      for (int i = 0; i < n; i++) inv3(Pi + i * 9, Pi + i * 9);
      #define APPLY(V, O) do { for (int i = 0; i < n; i++) { float s0 = 0, s1 = 0, s2 = 0; const float *vi = V[i]; for (int k = c->st[i]; k < c->st[i + 1]; k++) { const float *vj = V[c->adj[k]]; float w = c->w[k]; s0 += w * (vi[0] - vj[0]); s1 += w * (vi[1] - vj[1]); s2 += w * (vi[2] - vj[2]); } if (fx[i]) { float ka = 60 * c->wd[i]; s0 += ka * vi[0]; s1 += ka * vi[1]; s2 += ka * vi[2]; } O[i][0] = s0; O[i][1] = s1; O[i][2] = s2; } \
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
    if (getenv("RIG_DEBUG") && t < 3) { float m = 0; int w = 0; for (int i = 0; i < n; i++) { float e = dist3(x[i], c->X[i]); if (e > m) { m = e; w = i; } } fprintf(stderr, "%s step %d moved %.2f at node %d (contacts now %d, u %.2f, tendon %.2f, x %.0f %.0f %.0f)\n", c->name, t, m, w, dbgk, c->u[w], c->tf[w], c->X[w][0], c->X[w][1], c->X[w][2]); }
    memcpy(c->xs + (size_t)t * n, x, n * sizeof(f3)); memcpy(c->Rs + (size_t)t * n * 9, R, n * 36); memcpy(c->Fs + (size_t)t * n * 9, F, n * 36);
    for (int i = 0; i < n; i++) {
      sta->stretch = fmaxf(sta->stretch, lam[i]); sta->comp = fminf(sta->comp ? sta->comp : 1, lam[i]);
    }
    if (isKey && Pa.n) { float a = 0; for (int p = 0; p < Pa.n; p++) { const int *id = Pa.id + Pa.st[p]; int m = Pa.st[p + 1] - Pa.st[p]; float u = Pa.k[p] / (c->kink * c->kink); a += path_len((const f3 *)x, id, m, 100 * u, pw) / path_len((const f3 *)x, id, m, 4900 * u, pw) / (path_len(c->X, id, m, 100 * u, pw) / path_len(c->X, id, m, 4900 * u, pw)); } sta->slack = fmaxf(sta->slack, a / Pa.n - 1); }
    for (int a = 0; a < nd; a++) {
      const Cl *d = cs + dl[a];
      if (!off("update")) for (int i = 0; i < n; i++) if (c->bd[i] && !sd[(size_t)a * n + i]) {
        float hg, nr[3], lat, off; int two, nj; if (!surfel(d, hs + a, t, x[i], &hg, nr, &lat, &two, &off, &nj)) continue;
        // side by side at rest: only once it has slid well away from its old neighbour
        int h0 = hj[(size_t)a * n + i]; if (h0 >= 0 && dist3(d->X[nj], d->X[h0]) < 16) continue;
        if (lat < 5 && (two ? fabsf(hg) : hg) > CAP(i, off)) sd[(size_t)a * n + i] = two && hg < 0 ? -1 : 1;
        else if (lat < 11) { float o = dot3(two ? d->Nx[nj] : d->Nn[nj], d->Out[nj]); if (two || o > 0.25f) sd[(size_t)a * n + i] = two && o < 0 ? -1 : 1; } // meets the edge: goes over it
        hc[(size_t)a * n + i] = 1e9;
      }
      hash_free(hs + a);
    }
  }
  for (int i = 0; i < n; i++) fx[i] = c->aA[i] >= 0 || c->aC[i] >= 0;
  even(c, ps, pw4, fx, sta);
  free(x); free(xo); free(b); free(r); free(p); free(z); free(q); free(tg); free(R); free(F); free(RF); free(Pi); free(lam); free(tr); free(ls); free(ts); free(l2); free(s2); free(sh); free(XX); free(K); free(wl); free(wt); free(hs); free(hc); free(sd); free(hj); free(Pa.st); free(Pa.id); free(Pa.l0); free(Pa.lb); free(Pa.k); free(pw); free(pn); free(hold); free(fs); free(fs2); free(fm); free(fk); free(ps); free(pw4); free(hs0); free(cp); free(sp); free(sq); free(sf); free(bc); free(pl); free(hv); free(lc); free(fx); if (course) place_free(&Pl, n);
}

// motion of a skin node: affine fit to the solver nodes around it
static void skin(const Cl *c, int t, FILE *f, float *rest) {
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
    if (!f) memcpy(rest + k * 12, mm, 48);
    else { // relative to the solved state of rest, so that the first frame matches the model exactly
      const float *r0 = rest + k * 12; float L[9] = {r0[0], r0[1], r0[2], r0[4], r0[5], r0[6], r0[8], r0[9], r0[10]}, Li[9], A2[9] = {mm[0], mm[1], mm[2], mm[4], mm[5], mm[6], mm[8], mm[9], mm[10]}, B2[9], ti[3], t0[3] = {r0[3], r0[7], r0[11]};
      inv3(L, Li); mulm(A2, Li, B2); mulv(B2, t0, ti);
      float q[12] = {B2[0], B2[1], B2[2], mm[3] - ti[0], B2[3], B2[4], B2[5], mm[7] - ti[1], B2[6], B2[7], B2[8], mm[11] - ti[2]};
      wr(f, q, 48);
    }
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
  for (int i = 0; i < nsdf; i++) { // a few hundred points on the surface of each segment, to find the bones a muscle lies on
    Sdf *g = G + i; if (!g->d) continue; size_t N = (size_t)g->nx * g->ny * g->nz, cnt = 0; int lim = (int)(g->vx * 60);
    for (size_t q = 0; q < N; q++) cnt += abs(g->d[q]) < lim; size_t st = cnt / 500 + 1, k = 0; g->p = malloc((cnt / st + 2) * sizeof(f3));
    for (size_t q = 0; q < N; q++) if (abs(g->d[q]) < lim && k++ % st == 0) { g->p[g->np][0] = g->lo[0] + (q % g->nx + 0.5f) * g->vx; g->p[g->np][1] = g->lo[1] + ((q / g->nx) % g->ny + 0.5f) * g->vx; g->p[g->np++][2] = g->lo[2] + (q / ((size_t)g->nx * g->ny) + 0.5f) * g->vx; }
  }
  int nh; if (fscanf(j, "hull %d %d\n", &hullSdf, &nh) != 2) return 2; hullSeg = nh;
  if (fscanf(j, "long %d\n", &nlong) != 1) return 2;
  for (int i = 0; i < nlong; i++) { Long *g = LG + i; float b[3]; if (fscanf(j, "%d %d %f %f %f %f %f %f\n", &g->s, &g->limb, g->a, g->a + 1, g->a + 2, b, b + 1, b + 2) != 8) return 2; for (int k = 0; k < 3; k++) { g->a[k] *= 1000; g->u[k] = b[k] * 1000 - g->a[k]; } g->l = norm3(g->u); }
  for (int i = 1; i < nlong && npair < 4; i++) if (dist3(LG[i].a, LG[i - 1].a) < 1) { pairs[npair][2] = i - 1; pairs[npair][0] = LG[i - 1].s; pairs[npair++][1] = LG[i].s; }
  int na; if (fscanf(j, "arm %d", &na) != 1) return 2; for (int i = 0; i < na; i++) { int q; if (fscanf(j, "%d", &q) != 1) return 2; arm[q] = 1; } if (fscanf(j, "\n") < 0) return 2;
  int nc; if (fscanf(j, "clusters %d\n", &nc) != 1) return 2;
  Cl *cs = calloc(nc, sizeof(Cl)); int *want = calloc(nc, 4);
  FILE *tf = fo(argv[2], "rb"); nstep = rdi(tf); nseg = rdi(tf); nkey = rdi(tf); keys = rdn(tf, nkey * 4); M = rdn(tf, (size_t)nstep * nseg * 48); fclose(tf);
  for (size_t i = 0; i < (size_t)nstep * nseg; i++) { M[i * 12 + 3] *= 1000; M[i * 12 + 7] *= 1000; M[i * 12 + 11] *= 1000; }
  for (int i = 0; i < nc; i++) {
    Cl *c = cs + i;
    if (fscanf(j, "%79s %511s sheet %d tension %f tendon %f smooth %f fascia %f loose %f %f kink %f hull %d nohit %d ride %d limb %d touch %d pull %d", c->name, path, &c->sheet, &c->tension, &c->tstiff, &c->smooth, &c->fascia, &c->loose[0], &c->loose[1], &c->kink, &c->hull, &c->nohit, &c->ride, &c->limb, &c->touch, &c->npull) != 16) { fprintf(stderr, "bad job line %d\n", i); return 2; }
    for (int k = 0; k < c->npull; k++) if (fscanf(j, "%d", &c->pull[k]) != 1) return 2;
    if (fscanf(j, " skip %d", &c->nskip) != 1) return 2; for (int k = 0; k < c->nskip; k++) if (fscanf(j, "%d", &c->skip[k]) != 1) return 2;
    if (fscanf(j, " over %d", &c->nover) != 1) return 2; for (int k = 0; k < c->nover; k++) if (fscanf(j, "%d", &c->over[k]) != 1) return 2;
    if (fscanf(j, " groove %d", &c->groove) != 1) return 2;
    load_cluster(c, path); fibres(c); outward(c); want[i] = argc == 4; for (int a = 4; a < argc; a++) if (!strcmp(argv[a], c->name)) want[i] = 1;
  }
  fclose(j);
  FILE *f = fo(argv[3], "wb"); wri(f, nc); wri(f, nkey);
  for (int i = 0; i < nc; i++) {
    Cl *c = cs + i; Stat st = {0}; c->rigid = -2;
    if (want[i]) solve_cluster(cs, i, &st);
    if (!want[i]) { c->xs = NULL; wri(f, -2); continue; }
    if (c->rigid >= 0) { wri(f, c->rigid); continue; }
    wri(f, -1); float *rest = malloc(c->K * 48); skin(c, 0, NULL, rest); for (int k = 0; k < nkey; k++) skin(c, keys[k], f, rest); free(rest);
    printf("%-34s n %4d K %3d  length %.2f to %.2f  sunk %.1f mm  slack %.3f  jerk %.1f mm at %d of %d\n", c->name, c->n, c->K, st.comp, st.stretch, st.maxPen, st.slack, st.jerk, st.at, nstep - 1);
    fflush(stdout);
  }
  fclose(f);
  return 0;
}
