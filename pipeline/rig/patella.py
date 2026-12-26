#!/usr/bin/env python3
"""Path of the patella while the knee bends.

The patellar ligament keeps its length and the back of the patella keeps its resting gap to the femur, so the
patella slides down the trochlear groove instead of turning with the tibia. Solved for every 10 degrees of
flexion; the result goes into the pat_* tables of skeleton.json.
"""
import numpy as np
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

import frames as F
from girdle import R, surface_points


def main(verbose=False):
    e = F.eKn
    fem = surface_points(["femur-r"], 0.0012)
    fem = fem[np.linalg.norm(fem - F.kn, axis=1) < 0.075]
    tree = cKDTree(fem)
    VF, NF = F.V("femur-r"), F.N("femur-r")
    near = np.linalg.norm(VF - F.kn, axis=1) < 0.08
    VF, NF = VF[near], NF[near]
    vt = cKDTree(VF)

    def sdist(P):
        d, j = tree.query(P)
        _, k = vt.query(P)
        s = np.sign(((P - VF[k]) * NF[k]).sum(1))
        inside = (s < 0) & (d > 0.0004)
        return np.where(inside, -d, d)

    P = F.V("patella-r")
    c = P.mean(0)
    back = P[(P - c) @ F.Z < -0.002]
    d0 = sdist(back)
    keep = back[d0 < np.quantile(d0, 0.45)]
    g0 = np.quantile(sdist(keep), 0.06)
    apex = P[P[:, 1] < np.quantile(P[:, 1], 0.03)].mean(0)
    tt = F.lm("tibial-tuberosity")
    L0 = np.linalg.norm(apex - tt)
    ks = list(range(0, 141, 10))
    x = np.zeros(3)
    rows = [(0, 0.0, 0.0, 0.0)]
    for k in ks[1:]:
        T = R(F.kn, e, k)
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
            return np.r_[(np.linalg.norm(a - ttk) - L0) / 0.0006, (lo - g0) / 0.0005, sink / 0.0015 / np.sqrt(len(d)) * 4, (x[0] - 0.66 * k) / 6]

        best = None
        for s in (x * k / max(k - 10, 1), np.array([0.66 * k, 0, 0]), x):
            r = least_squares(res, s, diff_step=1e-3, x_scale=[10, 0.01, 0.01])
            if best is None or r.cost < best.cost:
                best = r
        x = best.x
        M, t = pose(x)
        rows.append((k, *x))
        if verbose:
            a = M @ apex + t
            d = sdist(keep @ M.T + t)
            print("knee", k, "patella turn %.1f  y %.1f mm  z %.1f mm" % (x[0], x[1] * 1000, x[2] * 1000), "ligament %.1f mm (rest %.1f)" % (np.linalg.norm(a - ttk) * 1000, L0 * 1000), "gap %.1f (rest %.1f) deepest %.1f" % (np.quantile(d, 0.06) * 1000, g0 * 1000, d.min() * 1000))
    rows = np.array(rows)
    return {
        "pat_rot": [ks, [round(v, 2) for v in rows[:, 1]]],
        "pat_y": [ks, [round(v, 5) for v in rows[:, 2]]],
        "pat_z": [ks, [round(v, 5) for v in rows[:, 3]]],
    }


if __name__ == "__main__":
    main(True)
