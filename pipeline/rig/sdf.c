// Signed distance fields of the moving bone segments (negative inside), one grid per segment.
//
//   sdf segs.bin out.bin
#include "rig.h"

static uint8_t *occ; static float lo[3], vx; static int nx, ny, nz;
static void mark(const float *p, int tri, void *u) { (void)tri; (void)u; occ[((size_t)(int)((p[2] - lo[2]) / vx) * ny + (int)((p[1] - lo[1]) / vx)) * nx + (int)((p[0] - lo[0]) / vx)] = 1; }

int main(int argc, char **argv) {
  if (argc < 3) return 1;
  FILE *f = fo(argv[1], "rb"), *g = fo(argv[2], "wb");
  int n = rdi(f); wri(g, n);
  for (int s = 0; s < n; s++) {
    vx = rdf(f); float close = rdf(f), pad = rdf(f); int nt = rdi(f); float *T = rdn(f, nt * 36ull);
    float hi[3] = {-1e9, -1e9, -1e9}; lo[0] = lo[1] = lo[2] = 1e9;
    for (int i = 0; i < nt * 3; i++) for (int c = 0; c < 3; c++) { float x = T[i * 3 + c]; if (x < lo[c]) lo[c] = x; if (x > hi[c]) hi[c] = x; }
    if (!nt) { wri(g, 0); continue; }
    for (int c = 0; c < 3; c++) { lo[c] -= pad + close; hi[c] += pad + close; }
    nx = (hi[0] - lo[0]) / vx + 2; ny = (hi[1] - lo[1]) / vx + 2; nz = (hi[2] - lo[2]) / vx + 2;
    size_t N = (size_t)nx * ny * nz;
    occ = calloc(N, 1);
    for (int t = 0; t < nt; t++) sample_tri(T + t * 9, T + t * 9 + 3, T + t * 9 + 6, vx * 0.6f, t, mark, NULL);
    float *d = edt3(occ, nx, ny, nz);
    float c2 = (close / vx) * (close / vx);
    uint8_t *out = calloc(N, 1); uint32_t *Q = malloc(N * 4); size_t h = 0, t = 0; Q[t++] = 0; out[0] = 1;
    const long st[6] = {1, -1, nx, -nx, (long)nx * ny, -(long)nx * ny};
    while (h < t) {
      uint32_t q = Q[h++]; int i = q % nx, j = (q / nx) % ny, k = q / ((size_t)nx * ny);
      for (int e = 0; e < 6; e++) {
        if ((e == 0 && i == nx - 1) || (e == 1 && i == 0) || (e == 2 && j == ny - 1) || (e == 3 && j == 0) || (e == 4 && k == nz - 1) || (e == 5 && k == 0)) continue;
        size_t p = q + st[e]; if (!out[p] && !occ[p] && d[p] > c2) { out[p] = 1; Q[t++] = p; }
      }
    }
    if (close > 0) { // closed shell: grow back by the closing radius
      float *b = edt3(out, nx, ny, nz);
      for (size_t i = 0; i < N; i++) d[i] = out[i] ? sqrtf(d[i]) : close / vx - sqrtf(b[i]);
      free(b);
    } else for (size_t i = 0; i < N; i++) d[i] = out[i] ? sqrtf(d[i]) - 0.5f : -sqrtf(d[i]) - 0.0f;
    wri(g, nx); wri(g, ny); wri(g, nz); wr(g, lo, 12); wrf(g, vx);
    int16_t *q = malloc(N * 2); for (size_t i = 0; i < N; i++) q[i] = (int16_t)clampf(d[i] * vx * 1e5f, -32000, 32000); // hundredths of a millimetre
    wr(g, q, N * 2);
    free(q); free(d); free(out); free(Q); free(occ); free(T);
  }
  fclose(f); fclose(g);
  return 0;
}
