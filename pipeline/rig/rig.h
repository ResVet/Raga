// Small shared toolbox for the muscle solver: vectors, distance fields, a heap, file reading.
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef float f3[3];
#define MM 0.001f
static inline float dot3(const float *a, const float *b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
static inline float len3(const float *a) { return sqrtf(dot3(a, a)); }
static inline void sub3(const float *a, const float *b, float *o) { o[0] = a[0] - b[0]; o[1] = a[1] - b[1]; o[2] = a[2] - b[2]; }
static inline void cross3(const float *a, const float *b, float *o) {
  float x = a[1] * b[2] - a[2] * b[1], y = a[2] * b[0] - a[0] * b[2], z = a[0] * b[1] - a[1] * b[0];
  o[0] = x; o[1] = y; o[2] = z;
}
static inline float norm3(float *a) { float l = len3(a); if (l > 1e-12f) { a[0] /= l; a[1] /= l; a[2] /= l; } return l; }
static inline float clampf(float x, float a, float b) { return x < a ? a : x > b ? b : x; }
static inline float dist3(const float *a, const float *b) { float d[3]; sub3(a, b, d); return len3(d); }
// row-major 3x3
static inline void mulv(const float *m, const float *v, float *o) {
  float x = m[0] * v[0] + m[1] * v[1] + m[2] * v[2], y = m[3] * v[0] + m[4] * v[1] + m[5] * v[2], z = m[6] * v[0] + m[7] * v[1] + m[8] * v[2];
  o[0] = x; o[1] = y; o[2] = z;
}
static inline void mulm(const float *a, const float *b, float *o) {
  float r[9];
  for (int i = 0; i < 3; i++) for (int j = 0; j < 3; j++) r[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  memcpy(o, r, sizeof r);
}
static inline int inv3(const float *m, float *o) {
  double a = m[0], b = m[1], c = m[2], d = m[3], e = m[4], f = m[5], g = m[6], h = m[7], i = m[8];
  double A = e * i - f * h, B = f * g - d * i, C = d * h - e * g, D = a * A + b * B + c * C;
  if (fabs(D) < 1e-30) return 0;
  D = 1 / D;
  o[0] = A * D; o[1] = (c * h - b * i) * D; o[2] = (b * f - c * e) * D;
  o[3] = B * D; o[4] = (a * i - c * g) * D; o[5] = (c * d - a * f) * D;
  o[6] = C * D; o[7] = (b * g - a * h) * D; o[8] = (a * e - b * d) * D;
  return 1;
}
// 3x4 row-major rigid or affine motion applied to a point
static inline void xf(const float *m, const float *p, float *o) {
  float x = m[0] * p[0] + m[1] * p[1] + m[2] * p[2] + m[3], y = m[4] * p[0] + m[5] * p[1] + m[6] * p[2] + m[7], z = m[8] * p[0] + m[9] * p[1] + m[10] * p[2] + m[11];
  o[0] = x; o[1] = y; o[2] = z;
}
// inverse of a rigid motion applied to a point
static inline void xfi(const float *m, const float *p, float *o) {
  float a = p[0] - m[3], b = p[1] - m[7], c = p[2] - m[11];
  float x = m[0] * a + m[4] * b + m[8] * c, y = m[1] * a + m[5] * b + m[9] * c, z = m[2] * a + m[6] * b + m[10] * c;
  o[0] = x; o[1] = y; o[2] = z;
}

// symmetric 3x3 eigenvectors (Jacobi); v holds eigenvectors as rows, sorted by falling eigenvalue
static void eig3(const double *A, double *w, float *v) {
  double a[3][3] = {{A[0], A[1], A[2]}, {A[1], A[3], A[4]}, {A[2], A[4], A[5]}}, V[3][3] = {{1, 0, 0}, {0, 1, 0}, {0, 0, 1}};
  for (int s = 0; s < 40; s++) {
    int p = 0, q = 1;
    if (fabs(a[0][2]) > fabs(a[p][q])) { p = 0; q = 2; }
    if (fabs(a[1][2]) > fabs(a[p][q])) { p = 1; q = 2; }
    if (fabs(a[p][q]) < 1e-18) break;
    double th = (a[q][q] - a[p][p]) / (2 * a[p][q]), t = (th >= 0 ? 1 : -1) / (fabs(th) + sqrt(th * th + 1)), c = 1 / sqrt(t * t + 1), sn = t * c;
    for (int k = 0; k < 3; k++) { double x = a[k][p], y = a[k][q]; a[k][p] = c * x - sn * y; a[k][q] = sn * x + c * y; }
    for (int k = 0; k < 3; k++) { double x = a[p][k], y = a[q][k]; a[p][k] = c * x - sn * y; a[q][k] = sn * x + c * y; }
    for (int k = 0; k < 3; k++) { double x = V[k][p], y = V[k][q]; V[k][p] = c * x - sn * y; V[k][q] = sn * x + c * y; }
  }
  int o[3] = {0, 1, 2};
  for (int i = 0; i < 2; i++) for (int j = i + 1; j < 3; j++) if (a[o[j]][o[j]] > a[o[i]][o[i]]) { int t = o[i]; o[i] = o[j]; o[j] = t; }
  for (int i = 0; i < 3; i++) { w[i] = a[o[i]][o[i]]; for (int k = 0; k < 3; k++) v[i * 3 + k] = V[k][o[i]]; }
}

// squared Euclidean distance transform along one line (Felzenszwalb and Huttenlocher)
static void edt1(const float *f, int n, float *d, int *v, float *z) {
  int k = 0;
  v[0] = 0; z[0] = -1e20f; z[1] = 1e20f;
  for (int q = 1; q < n; q++) {
    float s;
    for (;;) {
      s = ((f[q] + (float)q * q) - (f[v[k]] + (float)v[k] * v[k])) / (2.f * q - 2.f * v[k]);
      if (s <= z[k] && k > 0) k--; else break;
    }
    if (s <= z[k]) { v[0] = q; z[0] = -1e20f; z[1] = 1e20f; k = 0; continue; }
    k++; v[k] = q; z[k] = s; z[k + 1] = 1e20f;
  }
  k = 0;
  for (int q = 0; q < n; q++) { while (z[k + 1] < q) k++; float t = (float)(q - v[k]); d[q] = t * t + f[v[k]]; }
}
// distance (in voxels, squared) from every voxel to the nearest voxel with src != 0
static float *edt3(const uint8_t *src, int nx, int ny, int nz) {
  size_t N = (size_t)nx * ny * nz;
  float *d = malloc(N * 4);
  for (size_t i = 0; i < N; i++) d[i] = src[i] ? 0.f : 1e9f;
  int m = nx > ny ? nx : ny; if (nz > m) m = nz;
  float *f = malloc(m * 4), *g = malloc(m * 4), *z = malloc((m + 1) * 4); int *v = malloc(m * 4);
  for (int k = 0; k < nz; k++) for (int j = 0; j < ny; j++) { float *r = d + ((size_t)k * ny + j) * nx; memcpy(f, r, nx * 4); edt1(f, nx, r, v, z); }
  for (int k = 0; k < nz; k++) for (int i = 0; i < nx; i++) {
    float *r = d + (size_t)k * ny * nx + i;
    for (int j = 0; j < ny; j++) f[j] = r[(size_t)j * nx];
    edt1(f, ny, g, v, z);
    for (int j = 0; j < ny; j++) r[(size_t)j * nx] = g[j];
  }
  size_t sl = (size_t)nx * ny;
  for (int j = 0; j < ny; j++) for (int i = 0; i < nx; i++) {
    float *r = d + (size_t)j * nx + i;
    for (int k = 0; k < nz; k++) f[k] = r[k * sl];
    edt1(f, nz, g, v, z);
    for (int k = 0; k < nz; k++) r[k * sl] = g[k];
  }
  free(f); free(g); free(z); free(v);
  return d;
}

typedef struct { float d; uint32_t v; int32_t o; } HItem;
typedef struct { HItem *a; size_t n, cap; } Heap;
static void hpush(Heap *h, float d, uint32_t v, int32_t o) {
  if (h->n == h->cap) { h->cap = h->cap ? h->cap * 2 : 4096; h->a = realloc(h->a, h->cap * sizeof(HItem)); }
  size_t i = h->n++;
  while (i) { size_t p = (i - 1) >> 1; if (h->a[p].d <= d) break; h->a[i] = h->a[p]; i = p; }
  h->a[i] = (HItem){d, v, o};
}
static HItem hpop(Heap *h) {
  HItem r = h->a[0], x = h->a[--h->n];
  size_t i = 0;
  for (;;) { size_t c = 2 * i + 1; if (c >= h->n) break; if (c + 1 < h->n && h->a[c + 1].d < h->a[c].d) c++; if (h->a[c].d >= x.d) break; h->a[i] = h->a[c]; i = c; }
  h->a[i] = x;
  return r;
}

static void rd(FILE *f, void *p, size_t n) { if (n && fread(p, 1, n, f) != n) { fprintf(stderr, "short read\n"); exit(2); } }
static int rdi(FILE *f) { int32_t v; rd(f, &v, 4); return v; }
static float rdf(FILE *f) { float v; rd(f, &v, 4); return v; }
static void *rdn(FILE *f, size_t n) { void *p = malloc(n ? n : 1); rd(f, p, n); return p; }
static void wr(FILE *f, const void *p, size_t n) { if (n && fwrite(p, 1, n, f) != n) { fprintf(stderr, "short write\n"); exit(2); } }
static void wri(FILE *f, int v) { int32_t x = v; wr(f, &x, 4); }
static void wrf(FILE *f, float v) { wr(f, &v, 4); }
static FILE *fo(const char *p, const char *m) { FILE *f = fopen(p, m); if (!f) { perror(p); exit(2); } return f; }
static uint64_t RS = 88172645463325252ull;
static inline uint32_t rnd(void) { RS ^= RS << 13; RS ^= RS >> 7; RS ^= RS << 17; return (uint32_t)(RS >> 16); }

// surface samples of a triangle soup, no two further apart than `step`
typedef void (*SampleFn)(const float *p, int tri, void *u);
static void sample_tri(const float *A, const float *B, const float *C, float step, int tri, SampleFn fn, void *u) {
  float ab[3], ac[3], bc[3];
  sub3(B, A, ab); sub3(C, A, ac); sub3(C, B, bc);
  float L = fmaxf(len3(ab), fmaxf(len3(ac), len3(bc)));
  int m = (int)ceilf(L / step); if (m < 1) m = 1;
  for (int a = 0; a <= m; a++) for (int b = 0; b <= m - a; b++) {
    float s = (float)a / m, t = (float)b / m, p[3] = {A[0] + ab[0] * s + ac[0] * t, A[1] + ab[1] * s + ac[1] * t, A[2] + ab[2] * s + ac[2] * t};
    fn(p, tri, u);
  }
}
