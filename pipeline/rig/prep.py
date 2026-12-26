#!/usr/bin/env python3
"""Collects the input of nodes.c, sdf.c and solve.c: meshes, attachment points, bone segments, job file."""
import json
import os
import re
import struct
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor

import numpy as np
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")
WORK = os.path.join(os.environ.get("RAGA_RIG", os.path.join(REPO, ".cache/rig")), "")
GEO, OUT, BIN = WORK + "geo/", WORK + "nodes/", WORK + "build/"
os.makedirs(OUT, exist_ok=True)
sys.path.insert(0, HERE)


# the aponeuroses of the belly wall fold and give way with the flesh they belong to
SHEATH = r"(external-abdominal-oblique|internal-abdominal-oblique|transversus-abdominis)-muscle"


class Pack:
    def __init__(self, name):
        self.idx = {o["id"]: o for o in json.load(open(GEO + name + ".json"))}
        self.b = np.memmap(GEO + name + ".bin", dtype=np.uint8, mode="r")

    def get(self, i):
        P, I, T, o = [], [], [], 0
        for pr in self.idx[i]["prims"]:
            n, t = pr["nv"], pr["nt"]
            P.append(np.frombuffer(self.b[pr["p"]:pr["p"] + n * 12], np.float32).reshape(-1, 3))
            I.append(np.frombuffer(self.b[pr["i"]:pr["i"] + t * 12], np.uint32).reshape(-1, 3) + o)
            firm = pr["mat"] in ("tendon", "ligament", "fascia", "cartilage") and not re.match(SHEATH, i)
            T.append(np.full(n, firm, np.uint8))
            o += n
        return np.vstack(P), np.vstack(I).astype(np.uint32), np.concatenate(T)


def flip(P, I):
    return P * np.array([-1, 1, 1], np.float32), I[:, ::-1].copy()


def sample(P, I, step):
    """Points on a surface no further apart than step."""
    A, B, C = P[I[:, 0]], P[I[:, 1]], P[I[:, 2]]
    L = np.maximum(np.maximum(np.linalg.norm(B - A, axis=1), np.linalg.norm(C - A, axis=1)), np.linalg.norm(C - B, axis=1))
    m = np.ceil(L / step).clip(1, 60).astype(int)
    out = []
    for k in np.unique(m):
        s = m == k
        for a in range(k + 1):
            for b in range(k + 1 - a):
                out.append(A[s] + (B[s] - A[s]) * a / k + (C[s] - A[s]) * b / k)
    return np.vstack(out).astype(np.float32)


class Rig:
    def __init__(self):
        self.mu, self.sk, self.at, self.jo = Pack("muscles"), Pack("skeleton"), Pack("attachments"), Pack("joints")
        self.skel = json.load(open(WORK + "skeleton.draft.json"))
        self.segs = [s["id"] for s in self.skel["segs"]]
        self.seg = {s: i for i, s in enumerate(self.segs)}
        self.bone = {b: s["id"] for s in self.skel["segs"] for b in s["b"]}
        self.cart = self.skel["cart"]
        self.att = {a["id"]: a for a in json.load(open(os.path.join(REPO, "public/data/attachments.json")))}
        self.J = json.load(open(WORK + "joints.json"))
        self.cache = {}

    def sid(self, name):
        for n in (name + "-r", name):
            if n in self.seg:
                return self.seg[n]
        raise KeyError(name)

    def bone_points(self, bone, step=0.0018):
        if bone not in self.cache:
            P, I, _ = self.sk.get(bone)
            self.cache[bone] = sample(P, I, step)
        return self.cache[bone]

    def carrier(self, bone, P):
        """Segment (or blend of two) that carries points on a bone."""
        n = len(P)
        if bone in self.cart:
            rib, st = self.seg[self.cart[bone]], self.seg["sternum"]
            R = self.bone_points(bone.replace("costal-cartilage-of-", ""))
            S = np.vstack([self.bone_points(b) for b in ("body-of-sternum", "manubrium-of-sternum", "xiphoid-process")])
            a, b = cKDTree(R).query(P)[0], cKDTree(S).query(P)[0]
            return np.full(n, rib), np.full(n, st), (b / (a + b + 1e-6)).astype(np.float32)
        return np.full(n, self.seg[self.bone[bone]]), np.full(n, -1), np.ones(n, np.float32)

    @staticmethod
    def pieces(P, I):
        """Label of the connected piece of the mesh that each vertex belongs to."""
        from scipy.sparse import coo_matrix
        from scipy.sparse.csgraph import connected_components
        _, inv = np.unique(np.round(P * 2e5).astype(np.int64), axis=0, return_inverse=True)
        inv = inv.ravel()
        a, b = inv[I[:, [0, 1, 2]].ravel()], inv[I[:, [1, 2, 0]].ravel()]
        n = inv.max() + 1
        return connected_components(coo_matrix((np.ones(len(a)), (a, b)), (n, n)), directed=False)[1][inv]

    def spine(self, y, front=False):
        """Two neighbouring vertebrae for a height."""
        if not hasattr(self, "_sp"):
            L = [("pelvis", None)] + [(k, ("axis-c2" if k == "c2" else "atlas-c1" if k == "c1" else f"vertebra-{k}")) for k in
                 ["l5", "l4", "l3", "l2", "l1"] + [f"t{i}" for i in range(12, 0, -1)] + [f"c{i}" for i in range(7, 0, -1)]]
            H = []
            for s, b in L:
                if b is None:
                    P = self.bone_points("sacrum")
                    H.append((float(P[:, 1].max()) - 0.02, self.seg[s]))
                    continue
                P = self.bone_points(b)
                H.append((float(P[P[:, 2] < P[:, 2].min() + 0.012][:, 1].mean()), self.seg[s]))
            oc = self.bone_points("occipital-bone")
            H.append((float(oc[:, 1].min()) + 0.03, self.seg["skull"]))
            self._sp = H
        H = self._sp
        h = np.array([q[0] for q in H])
        k = np.clip(np.searchsorted(h, y), 1, len(h) - 1)
        w = np.clip((h[k] - y) / (h[k] - h[k - 1]), 0, 1)
        s = np.array([q[1] for q in H])
        return s[k - 1], s[k], w.astype(np.float32)

    def points(self, spec, P, names, I=None):
        """Anchor points of one end: (x, a, b, w, tol, cluster)."""
        if spec.startswith("loop="):
            s, *q = spec[5:].split(":")
            q = np.array(q, float) / 1000
            S = P[np.linalg.norm(P - q[:3], axis=1) < q[3]]
            return [(S, np.full(len(S), self.sid(s)), np.full(len(S), -1), np.ones(len(S), np.float32), np.full(len(S), 2.5, np.float32), np.full(len(S), -1))]
        m = re.match(r"([@#]?[\w=+-]+\*?)((?:[!~^][\w:.]+)*)$", spec)
        base, opt = m.group(1), m.group(2)
        tol = 2.6 if base[0] == "@" else 2.2
        ex = []
        part = None
        for o in re.findall(r"[!~^][\w:.]+", opt):
            if o[0] == "~":
                tol = float(o[1:])
            elif o[0] == "^":
                part = (float(o[1:].rstrip("z")), 2 if o.endswith("z") else 1)
            else:
                j, r = o[1:].split(":")
                ex.append((np.array(self.J[j]), float(r) / 1000))
        out = []
        if base[0] == "@":
            star = base.endswith("*")
            key = base[1:].rstrip("*")
            pat = re.compile(re.escape(key) + (r"\d*" if star else "") + r"([rl])$")
            hit = {}
            for i in self.at.idx:
                q = pat.match(i)
                if q:
                    hit.setdefault(i[:-1], {})[q.group(1)] = i
            if not hit:
                raise KeyError(spec)
            for k, v in hit.items():
                i = v.get("r") or v["l"]
                Q, I, _ = self.at.get(i)
                bone = self.att[i]["bone"]
                if i.endswith("l"):
                    Q, I = flip(Q, I)
                    bone = re.sub("-l$", "-r", bone)
                elif bone.endswith("-l"):
                    bone = bone[:-2] + "-r"
                S = sample(Q, I, 0.0018)
                # some areas carry the wrong side in their name: keep the copy that lies on the muscle
                M = S * np.array([-1, 1, 1], np.float32)
                tr = cKDTree(P)
                if np.median(tr.query(M)[0]) < np.median(tr.query(S)[0]):
                    S = M
                out.append((S, *self.carrier(bone, S), np.full(len(S), tol, np.float32), np.full(len(S), -1)))
        elif base == "mid":
            S = P[np.abs(P[:, 0]) < 0.008]
            a, b, w = self.spine(S[:, 1])
            out.append((S, a, b, w, np.full(len(S), 3.0, np.float32), np.full(len(S), -1)))
        elif base == "belly":
            S = P[(np.abs(P[:, 0]) < 0.006) & (P[:, 2] > 0.02)]
            lo, hi = self.bone_points("hip-bone-r")[:, 1].min() + 0.09, self.bone_points("xiphoid-process")[:, 1].min()
            w = np.clip((S[:, 1] - lo) / (hi - lo), 0, 1).astype(np.float32)
            out.append((S, np.full(len(S), self.seg["sternum"]), np.full(len(S), self.seg["pelvis"]), w, np.full(len(S), 3.0, np.float32), np.full(len(S), -1)))
        elif base.startswith("low="):
            f, _ = part
            S = P[P[:, 1] < P[:, 1].min() + f * np.ptp(P[:, 1])]
            ks = [self.sid(x) for x in base[4:].split("+")]
            D = np.stack([cKDTree(np.vstack([self.bone_points(b) for b in self.skel["segs"][k]["b"]])).query(S)[0] for k in ks], 1)
            out.append((S, np.array(ks)[D.argmin(1)], np.full(len(S), -1), np.ones(len(S), np.float32), np.full(len(S), 2.5, np.float32), np.full(len(S), -1)))
        elif base.startswith("tendon="):
            S = P[self._tend == 1]
            out.append((S, np.full(len(S), self.sid(base[7:])), np.full(len(S), -1), np.ones(len(S), np.float32), np.full(len(S), 1.6, np.float32), np.full(len(S), -1)))
        elif base.startswith("midline="):
            S = P[np.abs(P[:, 0]) < 0.0015]
            ks = [self.sid(x) for x in base[8:].split("+")]
            if len(ks) == 1:
                out.append((S, np.full(len(S), ks[0]), np.full(len(S), -1), np.ones(len(S), np.float32), np.full(len(S), 1.5, np.float32), np.full(len(S), -1)))
            else:
                D = [cKDTree(np.vstack([self.bone_points(b) for b in self.skel["segs"][k]["b"]])).query(S)[0] for k in ks]
                out.append((S, np.full(len(S), ks[0]), np.full(len(S), ks[1]), (D[1] / (D[0] + D[1] + 1e-6)).astype(np.float32), np.full(len(S), 1.5, np.float32), np.full(len(S), -1)))
        elif base[0] == "#":
            k = names.index(base[1:])
            Q = np.vstack([sample(*self.mu.get(x + "-r")[:2], 0.002) for x in self.table[k]["m"]])
            d, _ = cKDTree(Q).query(P)
            ok = d < max(0.0016, d.min() + 0.0008)
            if part:  # keep the end where the muscle begins, separately for each belly
                f, ax = part
                lab = self.pieces(P, I)
                for z in np.unique(lab):
                    m = lab == z
                    v = P[m, ax]
                    a, b = v.min(), v.max()
                    ok[m] &= (v < a + (b - a) * f) if ax == 2 else (v > b - (b - a) * f)
            S = P[ok]
            out.append((S, np.full(len(S), -1), np.full(len(S), -1), np.ones(len(S), np.float32), np.full(len(S), 2.0, np.float32), np.full(len(S), k)))
        else:
            if base == "cart":
                bones = list(self.cart)
            elif base.startswith("bone="):
                bones = [base[5:]]
            else:
                bones = [s for s in self.skel["segs"] if self.seg[s["id"]] == self.sid(base)][0]["b"]
            lo, hi = P.min(0) - 0.01, P.max(0) + 0.01
            for b in bones:
                S = self.bone_points(b)
                S = S[((S > lo) & (S < hi)).all(1)]
                if len(S):
                    out.append((S, *self.carrier(b, S), np.full(len(S), tol, np.float32), np.full(len(S), -1)))
        res = []
        for S, a, b, w, t, cl in out:
            keep = np.ones(len(S), bool)
            for j, r in ex:
                keep &= np.linalg.norm(S - j, axis=1) > r
            res.append((S[keep], np.asarray(a)[keep], np.asarray(b)[keep], w[keep], t[keep], cl[keep]))
        return res

    def write_cluster(self, k):
        q = self.table[k]
        names = [z["name"] for z in self.table]
        P, I, T, o = [], [], [], 0
        pk = self.jo if q.get("joint") else self.mu
        for m in q["m"]:
            i = m + "-r" if m + "-r" in pk.idx else m
            a, b, t = pk.get(i)
            P.append(a); I.append(b + o); T.append(t); o += len(a)
        P, I, T = np.vstack(P), np.vstack(I), np.concatenate(T)
        if q.get("half"):  # keep the right half and a narrow strip across the midline
            I = I[(P[I][:, :, 0] < 0.002).any(1)]
            u, inv = np.unique(I, return_inverse=True)
            P, T, I = P[u], T[u], inv.reshape(-1, 3).astype(np.uint32)
        self._tend = T
        rec = []
        dt = np.dtype([("x", "<f4", 3), ("a", "<i4"), ("b", "<i4"), ("w", "<f4"), ("u", "<f4"), ("tol", "<f4"), ("cl", "<i4")])
        for u, end in ((0.0, q["o"]), (1.0, q["i"]), (-1.0, q["sling"])):
            for spec in end:
                for S, a, b, w, t, cl in self.points(spec, P, names, I):
                    r = np.zeros(len(S), dt)
                    r["x"], r["a"], r["b"], r["w"], r["u"], r["tol"], r["cl"] = S, a, b, w, u, t / 1000, cl
                    rec.append(r)
        A = np.concatenate(rec) if rec else np.zeros(0, dt)
        f = f"{OUT}{q['name']}.in"
        with open(f, "wb") as h:
            h.write(struct.pack("<4f", q["vox"] / 1000, q["hs"], q["h"][0] / 1000, q["h"][1] / 1000))
            h.write(struct.pack("<2i", len(P), len(I)))
            h.write(P.astype("<f4").tobytes()); h.write(I.astype("<u4").tobytes()); h.write(T.tobytes())
            h.write(struct.pack("<i", len(A))); h.write(A.tobytes())
        r = subprocess.run([BIN + "nodes", f, f"{OUT}{q['name']}.nod", str(q["gap"]), str(q["fine"])], capture_output=True, text=True)
        if r.returncode == 0:
            os.remove(f)
        return q["name"], r.stdout.strip() + r.stderr.strip()

    def write_segs(self):
        with open(WORK + "segs.in", "wb") as h:
            h.write(struct.pack("<i", len(self.segs) + 1))
            for s in self.skel["segs"]:
                T = []
                for b in s["b"]:
                    P, I, _ = self.sk.get(b)
                    T.append(P[I].reshape(-1, 9))
                T = np.vstack(T) if T else np.zeros((0, 9), np.float32)
                ext = (T.reshape(-1, 3).max(0) - T.reshape(-1, 3).min(0)).max() if len(T) else 0
                h.write(struct.pack("<3fi", 0.0007 if ext < 0.075 else 0.001 if ext < 0.12 else 0.0015, 0.0, 0.016, len(T)))
                h.write(T.astype("<f4").tobytes())
            T = []
            for b in self.sk.idx:
                if re.search(r"rib|sternum|xiphoid|vertebra-t", b):
                    P, I, _ = self.sk.get(b)
                    T.append(P[I].reshape(-1, 9))
            T = np.vstack(T)
            h.write(struct.pack("<3fi", 0.0025, 0.016, 0.03, len(T)))
            h.write(T.astype("<f4").tobytes())
        subprocess.run([BIN + "sdf", WORK + "segs.in", WORK + "segs.sdf"], check=True)
        os.remove(WORK + "segs.in")

    def job(self, path, hull="t6"):
        with open(path, "w") as h:
            h.write(f"sdf {WORK}segs.sdf\nhull {len(self.segs) if hull else -1} {self.seg[hull] if hull else 0}\n")
            L = [("humerus", 1, "gh", "el"), ("radius", 1, "el", "wr1"), ("ulna", 1, "el", "wr1"), ("femur", 2, "hip", "kn"), ("tibia", 2, "kn", "an")]
            h.write(f"long {len(L)}\n" + "".join(f"{self.sid(s)} {g} {' '.join(map(str, self.J[a] + self.J[b]))}\n" for s, g, a, b in L))
            up = {s["id"]: s["p"] for s in self.skel["segs"]}
            free = [i for i, s in enumerate(self.segs) if {"clavicle-r", "femur-r"} & set(chain(s, up))]
            h.write(f"arm {len(free)} {' '.join(map(str, free))}\n")
            h.write(f"clusters {len(self.table)}\n")
            names = [q["name"] for q in self.table]
            for q in self.table:
                pull = [self.sid(p) for p in q["pull"]]
                h.write(f"{q['name']} {OUT}{q['name']}.nod sheet {q['sheet']} tension {q['tension']} tendon {q['tendon']} smooth {q['smooth']} fascia {q['fascia']} loose {q['loose'][0]} {q['loose'][1]} kink {q['kink']} hull {q['hull']} nohit {q['nohit']} ride {q['ride']} limb {q['limb']} touch {q['touch']} pull {len(pull)} {' '.join(map(str, pull + ['skip', len(q['skip'])] + [names.index(k) if k[0] != '+' else -1 - names.index(k[1:]) for k in q['skip']] + ['over', len(q['over'])] + [names.index(k) for k in q['over']] + ['groove', self.sid(q['groove']) if q['groove'] else -1]))}\n")


def chain(s, up):
    while s:
        yield s
        s = up[s]


def main():
    import muscles
    r = Rig()
    r.table = muscles.C
    only = [a for a in sys.argv[1:] if not a.startswith("-")]
    if "-s" in sys.argv:
        r.write_segs()
    todo = [k for k, q in enumerate(r.table) if not only or q["name"] in only]
    with ThreadPoolExecutor(1) as ex:
        for n, s in ex.map(r.write_cluster, todo):
            print(f"{n:38s} {s}", flush=True)
    r.job(WORK + "job.txt")
    r.job(WORK + "job-trunk.txt", None)  # the chest wall changes shape: contact with the single ribs instead
    json.dump([dict(name=q["name"], m=q["m"], joint=bool(q.get("joint")), half=q["half"]) for q in r.table], open(WORK + "clusters.json", "w"))


if __name__ == "__main__":
    main()
