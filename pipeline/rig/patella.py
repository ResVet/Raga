#!/usr/bin/env python3
"""Path of the patella while the knee bends.

The back of the patella keeps its resting gap to the femur and turns with about three quarters of the bend, so
that it slides down the trochlear groove and lies under the condyles in deep flexion. In this model it sits low:
its ligament measures 26 mm where 45 to 50 mm are usual. A ligament of that length would draw the patella into the
notch behind the condyles, so it is allowed to grow to the usual length as the knee bends. Solved for every ten
degrees; the result goes into the pat_* tables of skeleton.json.
"""
import numpy as np
from scipy.optimize import least_squares

import frames as F
from girdle import R, bone_distance


def main(verbose=False):
    e = F.eKn
    sdist = bone_distance("femur-r", F.kn, 0.075)
    P = F.V("patella-r")
    c = P.mean(0)
    back = P[(P - c) @ F.Z < -0.002]
    d0 = sdist(back)
    keep = back[d0 < np.quantile(d0, 0.45)]
    g0 = np.quantile(sdist(keep), 0.06)
    whole = P[:: max(1, len(P) // 700)]  # in deep flexion the upper pole comes to lie on the condyles too
    apex = P[P[:, 1] < np.quantile(P[:, 1], 0.03)].mean(0)
    tt = F.lm("tibial-tuberosity")
    L0 = np.linalg.norm(apex - tt)
    ks = list(range(0, 141, 10))
    x = np.zeros(3)
    rows = [(0, 0.0, 0.0, 0.0)]
    for k in ks[1:]:
        T = R(F.kn, e, k)
        s = min(1, k / 125)
        Lk = L0 + (0.047 - L0) * s * s * (3 - 2 * s)
        ttk = T[0] @ tt + T[1]

        def pose(x):
            M, t = R(F.kn, e, x[0])
            return M, t + F.Y * x[1] + F.Z * x[2]

        def res(x):
            M, t = pose(x)
            d = sdist(keep @ M.T + t)
            a = M @ apex + t
            lo = np.quantile(d, 0.06)
            sink = np.minimum(d - g0 * 0.6, 0)
            into = np.minimum(sdist(whole @ M.T + t) - 0.0006, 0)
            return np.r_[(np.linalg.norm(a - ttk) - Lk) / 0.003, min(lo - g0, 0) / 0.0005, max(lo - g0, 0) / 0.0008, sink / 0.0015 / np.sqrt(len(d)) * 4, into / 0.001 / np.sqrt(len(into)) * 8, (x[0] - 0.74 * k) / 3]

        best = None
        for start in (x * k / max(k - 10, 1), np.array([0.74 * k, 0, 0]), x):
            r = least_squares(res, start, diff_step=1e-3, x_scale=[10, 0.01, 0.01])
            if best is None or r.cost < best.cost:
                best = r
        x = best.x
        M, t = pose(x)
        rows.append((k, *x))
        if verbose:
            a = M @ apex + t
            d = sdist(keep @ M.T + t)
            print("knee", k, "patella turn %.1f  y %.1f mm  z %.1f mm" % (x[0], x[1] * 1000, x[2] * 1000), "centre", np.round((M @ c + t - F.kn) * 1000).tolist(), "ligament %.1f mm (rest %.1f)" % (np.linalg.norm(a - ttk) * 1000, L0 * 1000), "gap %.1f (rest %.1f) deepest %.1f" % (np.quantile(d, 0.06) * 1000, g0 * 1000, sdist(whole @ M.T + t).min() * 1000))
    rows = np.array(rows)
    return {
        "pat_rot": [ks, [round(v, 2) for v in rows[:, 1]]],
        "pat_y": [ks, [round(v, 5) for v in rows[:, 2]]],
        "pat_z": [ks, [round(v, 5) for v in rows[:, 3]]],
    }


if __name__ == "__main__":
    main(True)
