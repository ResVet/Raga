#!/usr/bin/env python3
"""Keep the shoulder blade on the rib cage.

For every step of an arm or girdle movement this solves for the turn of the collar bone and the tilt of the
shoulder blade that hold the medial border and the inferior angle at their resting distance from the chest
wall, staying as close as possible to published values. The results become the girdle tables of skeleton.json.
"""
import numpy as np
from scipy import ndimage
from scipy.optimize import least_squares
from scipy.spatial import cKDTree

import frames as F

VOX = 0.003
CLOSE = 0.016  # bridges the gaps between the ribs


def surface_points(ids, step=0.0025):
    out = []
    for i in ids:
        pk = F.SK
        o = 0
        P = F.V(i)
        for pr in pk.idx[i]["prims"]:
            I = np.frombuffer(pk.b[pr["i"]:pr["i"] + pr["nt"] * 12], np.uint32).reshape(-1, 3)
            Q = P[o:o + pr["nv"]]
            o += pr["nv"]
            A, B, C = Q[I[:, 0]], Q[I[:, 1]], Q[I[:, 2]]
            L = np.maximum(np.linalg.norm(B - A, axis=1), np.linalg.norm(C - A, axis=1))
            for m in range(1, 9):
                sel = np.ceil(L / step).clip(1, 8) == m
                if not sel.any():
                    continue
                for a in range(m + 1):
                    for b in range(m + 1 - a):
                        out.append(A[sel] + (B[sel] - A[sel]) * a / m + (C[sel] - A[sel]) * b / m)
    return np.vstack(out)


class Hull:
    """Signed distance to the closed chest wall (ribs, cartilages, sternum and spine with the gaps bridged)."""

    def __init__(self):
        ids = [i for i in F.all_ids if "rib" in i or "sternum" in i or i == "xiphoid-process" or i.startswith("vertebra-t")]
        P = surface_points(ids)
        lo, hi = P.min(0) - 0.09, P.max(0) + 0.09
        n = np.ceil((hi - lo) / VOX).astype(int)
        occ = np.zeros(n, bool)
        ij = ((P - lo) / VOX).astype(int)
        occ[tuple(ij.T)] = True
        d = ndimage.distance_transform_edt(~occ) * VOX
        lab, _ = ndimage.label(d > CLOSE)
        outside = lab == lab[0, 0, 0]
        din = ndimage.distance_transform_edt(~outside) * VOX
        self.sd = np.where(outside, d, CLOSE - din)
        self.lo = lo

    def __call__(self, P):
        q = ((np.asarray(P) - self.lo) / VOX - 0.5).T
        return ndimage.map_coordinates(self.sd, q, order=1, mode="nearest")


def bone_distance(name, c, r, step=0.0012):
    """Signed distance to the part of a bone within r of the point c (negative inside)."""
    P = surface_points([name], step)
    tree = cKDTree(P[np.linalg.norm(P - c, axis=1) < r])
    V, N = F.V(name), F.N(name)
    near = np.linalg.norm(V - c, axis=1) < r + 0.005
    V, N = V[near], N[near]
    vt = cKDTree(V)

    def sdist(Q):
        d, _ = tree.query(Q)
        _, k = vt.query(Q)
        inside = (((Q - V[k]) * N[k]).sum(1) < 0) & (d > 0.0004)
        return np.where(inside, -d, d)

    return sdist


def R(p, a, deg):
    a = F.unit(a)
    t = np.radians(deg)
    K = np.array([[0, -a[2], a[1]], [a[2], 0, -a[0]], [-a[1], a[0], 0]])
    M = np.eye(3) + np.sin(t) * K + (1 - np.cos(t)) * K @ K
    return M, p - M @ p


def comp(*ms):
    M, t = np.eye(3), np.zeros(3)
    for m, u in ms:
        M, t = M @ m, M @ u + t
    return M, t


def girdle(clav_retr, clav_el, clav_ax, ir, up, tilt):
    C = comp(R(F.sc, F.Y, clav_retr), R(F.sc, F.fwdc, -clav_el), R(F.sc, F.clong, clav_ax))
    at = C[0] @ F.ac + C[1]
    S = comp((np.eye(3), at - F.ac), R(F.ac, F.Y, ir), R(F.ac, F.s_n, up), R(F.ac, F.s_x, tilt))
    return C, S


def main(verbose=True):
    H = Hull()
    P = F.V("scapula-r")
    d0 = H(P)
    # points that ride on the chest wall: the medial border, both angles and the costal surface
    med = F.lm("medial-border-of-scapula")
    axis = F.unit(F.inf - F.sup)
    lateral = (P - F.sup) @ F.s_x
    near = (d0 < 0.045) & (lateral < 0.045)
    idx = np.where(near)[0]
    rng = np.random.default_rng(1)
    idx = rng.choice(idx, min(400, len(idx)), replace=False)
    Q, q0 = P[idx], d0[idx]
    inf = np.linalg.norm(Q - F.inf, axis=1)
    w = 0.25 + 0.75 * np.exp(-(inf / 0.05) ** 2) + 0.4 * (lateral[idx] < 0.02)
    out = {}
    # the collar bone passes over the root of the coracoid process without touching it
    cl = surface_points(["clavicle-r"], 0.003)
    far = np.linalg.norm(cl - F.ac, axis=1)
    cl = cl[(far > 0.013) & (far < 0.075)]
    blade = bone_distance("scapula-r", F.ac, 0.09, 0.0016)
    cl = cl[blade(cl) < 0.028]
    cl = cl[rng.permutation(len(cl))[:400]]
    room = np.minimum(blade(cl), 0.0015)

    def touch(C, S):
        """how far each point of the collar bone comes too close to the shoulder blade"""
        return np.minimum(blade((cl @ C[0].T + C[1] - S[1]) @ S[0]) - room, 0)

    def fit(lit, sig):
        """lit: [retr, el, ax, ir, up, tilt] wanted; sig: how freely each may move (degrees)."""
        lit, sig = np.array(lit, float), np.array(sig, float)
        free = sig > 0

        def res(x):
            v = lit.copy()
            v[free] = x
            C, S = girdle(*v)
            d = H(Q @ S[0].T + S[1])
            e = (d - q0) * w
            e = np.where(e < 0, e * 2.2, e)  # sinking into the ribs is worse than lifting off
            return np.r_[e / 0.004 / np.sqrt(len(Q)) * 3, touch(C, S) / 0.001 / np.sqrt(len(cl)) * 12, (x - lit[free]) / sig[free]]

        r = least_squares(res, lit[free], diff_step=1e-2)
        v = lit.copy()
        v[free] = r.x
        C, S = girdle(*v)
        d = H(Q @ S[0].T + S[1])
        return v, np.array([np.mean(np.abs(d - q0)), (d - q0).min(), (d - q0).max(), touch(C, S).min()]) * 1000

    A = [-30, 0, 30, 60, 90, 120, 150, 170]
    g = lambda n: dict(zip(F.LIT[n][0], F.LIT[n][1]))
    rows = {}
    for name, shift in (("ab", 0), ("fl", 1)):
        rows[name] = []
        for a in A:
            lit = [g("clav_retr")[a] + shift * max(0, a) * 0.09, g("clav_elev")[a], g("clav_ax")[a], g("scap_ir")[a] + shift * max(0, a) * 0.05, g("scap_up")[a], g("scap_tilt")[a]]
            if a == 0:
                rows[name].append((a, np.zeros(6), np.zeros(4)))
                continue
            v, e = fit(lit, [3, 1.0, 0, 5, 1.0, 1.6])
            rows[name].append((a, v, e))
    for name in rows:
        for k, j in (("clav_retr", 0), ("clav_elev", 1), ("clav_ax", 2), ("scap_ir", 3), ("scap_up", 4), ("scap_tilt", 5)):
            out[f"{k}_{name}"] = [A, [round(float(r[1][j]), 2) for r in rows[name]]]
    # shrugging and drooping, reaching and squaring the shoulders
    el = [-10, 0, 10, 20, 30]
    E = [np.zeros(6) if x == 0 else fit([0, x, 0, 0, x * 0.12, -x * 0.25], [4, 0, 0, 7, 1.5, 5])[0] for x in el]
    pr = [-16, -8, 0, 10, 20, 28]
    Pp = [np.zeros(6) if x == 0 else fit([x, max(0, -0.38 * x), 0, x * 1.1, x * 0.15, 0], [0, 1.0, 0, 7, 1.5, 5])[0] for x in pr]  # drawn back, the collar bone rises over the first ribs
    up = [-15, 0, 15, 30]
    U = [np.zeros(6) if x == 0 else fit([0, x * 0.35, 0, 0, x, x * 0.3], [4, 3, 0, 6, 0, 5])[0] for x in up]
    for nm, xs, rs in (("gel", el, E), ("gpr", pr, Pp), ("gup", up, U)):
        for k, j in (("retr", 0), ("elev", 1), ("ir", 3), ("up", 4), ("tilt", 5)):
            out[f"{nm}_{k}"] = [xs, [round(float(r[j]), 2) for r in rs]]
    if verbose:
        for name in rows:
            for a, v, e in rows[name]:
                print(name, a, "retr el ax ir up tilt", np.round(v, 1).tolist(), "contact mm mean/min/max", np.round(e, 1).tolist())
        for nm, xs, rs in (("gel", el, E), ("gpr", pr, Pp), ("gup", up, U)):
            for x, v in zip(xs, rs):
                print(nm, x, np.round(v, 1).tolist())
    return out


if __name__ == "__main__":
    main()
