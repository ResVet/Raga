#!/usr/bin/env python3
"""Joint centres and axes of the whole skeleton, worked out from the bone meshes.

Reads the raw geometry written by geometry.mjs and public/data/landmarks.json, and writes
public/motion/skeleton.json: the segment tree that src/engine/skeleton.ts turns into bone matrices.
Only the right side and the midline are written; the left side is the mirror image.

World axes: x to the body's left, y up, z to the front. Metres and degrees.
"""
import json
import os
import re
import sys

import numpy as np
from scipy.spatial import cKDTree

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, "..", "..")
WORK = os.path.join(os.environ.get("RAGA_RIG", os.path.join(REPO, ".cache/rig")), "")
GEO = WORK + "geo/"

X, Y, Z = np.eye(3)


class Pack:
    def __init__(self, name):
        self.idx = {o["id"]: o for o in json.load(open(GEO + name + ".json"))}
        self.b = np.memmap(GEO + name + ".bin", dtype=np.uint8, mode="r")
        self.c = {}

    def get(self, i):
        if i not in self.c:
            P, N = [], []
            for pr in self.idx[i]["prims"]:
                n = pr["nv"] * 12
                P.append(np.frombuffer(self.b[pr["p"]:pr["p"] + n], np.float32).reshape(-1, 3))
                N.append(np.frombuffer(self.b[pr["n"]:pr["n"] + n], np.float32).reshape(-1, 3))
            self.c[i] = (np.vstack(P).astype(float), np.vstack(N).astype(float))
        return self.c[i]


SK, JO = Pack("skeleton"), Pack("joints")
V = lambda i: SK.get(i)[0]
N = lambda i: SK.get(i)[1]
LM = {}
for l in json.load(open(os.path.join(REPO, "public/data/landmarks.json"))):
    if l["side"] in ("r", None):
        LM.setdefault(l["k"], (np.array(l["p"], float), np.array(l["n"], float) / (np.linalg.norm(l["n"]) or 1), l["on"]))
lm = lambda k: LM[k][0]
unit = lambda v: np.asarray(v, float) / (np.linalg.norm(v) or 1)
perp = lambda v, a: unit(v - a * np.dot(v, a))


def sphere(P):
    A = np.c_[2 * P, np.ones(len(P))]
    s = np.linalg.lstsq(A, (P ** 2).sum(1), rcond=None)[0]
    return s[:3], float(np.sqrt(max(0, s[3] + (s[:3] ** 2).sum())))


def head(bone, c, r0, lim=0.015):
    """Centre of a ball-shaped head, refined from a first guess on the vertices whose normals point away from it."""
    P, Nn = V(bone), N(bone)
    for _ in range(4):
        d = P - c
        L = np.linalg.norm(d, axis=1)
        m = (L > r0 * 0.55) & (L < r0 * 1.35) & ((Nn * d).sum(1) > 0.75 * L)
        if m.sum() < 12:
            break
        c2, r = sphere(P[m])
        if not (r0 * 0.6 < r < r0 * 1.5) or np.linalg.norm(c2 - c) > lim:
            break
        c = c2
    return c


def hinge(bone, mid, e, down, sel, rmin, rmax):
    """Centre of a pulley-shaped joint surface: circle fitted across the hinge axis e."""
    P, Nn = V(bone), N(bone)
    b1 = perp(down, e)
    b2 = np.cross(e, b1)
    m = (np.abs(Nn @ e) < 0.45) & sel(P, Nn)
    d = P[m] - mid
    q = np.c_[d @ b1, d @ b2]
    A = np.c_[2 * q, np.ones(len(q))]
    s = np.linalg.lstsq(A, (q ** 2).sum(1), rcond=None)[0]
    r = np.sqrt(max(0, s[2] + s[0] ** 2 + s[1] ** 2))
    if not (rmin < r < rmax) or np.hypot(s[0], s[1]) > 0.03:
        return mid
    return mid + b1 * s[0] + b2 * s[1]


def contact(a, b, tol=0.004):
    """Middle of the gap between two bones where they come closest."""
    A, B = V(a), V(b)
    d, j = cKDTree(B).query(A)
    m = d < max(tol, d.min() + 0.0015)
    return (A[m] + B[j[m]]).mean(0) / 2, float(d.min())


def pca(P):
    c = P.mean(0)
    w, U = np.linalg.eigh(np.cov((P - c).T))
    return c, U[:, ::-1].T, np.sqrt(w[::-1])


posx = lambda v: unit(v if v[0] >= 0 else -np.asarray(v))
S = []  # segments
# How the collar bone and the shoulder blade follow the arm (scapulohumeral rhythm), against the angle
# between arm and trunk. First values after Ludewig et al. 2009; girdle.py then keeps the blade on the ribs.
LIT = {
    "clav_elev": [[-30, 0, 30, 60, 90, 120, 150, 170], [-1, 0, 2, 6, 12, 18, 24, 27]],
    "clav_retr": [[-30, 0, 30, 60, 90, 120, 150, 170], [2, 0, -2, -5, -8, -11, -14, -15]],
    "clav_ax": [[-30, 0, 30, 60, 90, 120, 150, 170], [0, 0, 3, 9, 16, 24, 31, 34]],
    "scap_up": [[-30, 0, 30, 60, 90, 120, 150, 170], [-3, 0, 4, 14, 25, 35, 43, 48]],
    "scap_tilt": [[-30, 0, 30, 60, 90, 120, 150, 170], [-6, 0, 1, 4, 9, 14, 19, 22]],
    "scap_ir": [[-30, 0, 30, 60, 90, 120, 150, 170], [3, 0, 0, 1, 2, 3, 3, 2]],
}
T = {
    # abducting the arm turns the humerus outward so that the greater tubercle clears the acromion
    "auto_rot": [[0, 50, 90, 130, 170], [0, 0, -14, -32, -38]],
    # share of wrist movement in the radiocarpal and the midcarpal joint
    "wr_f1": [[-70, 0, 80], [-40, 0, 34]],
    "wr_f2": [[-70, 0, 80], [-30, 0, 46]],
}
R3 = lambda v: [round(float(x), 5) for x in v]


def seg(i, parent, bones, e=(), frame=None):
    s = {"id": i, "p": parent, "b": list(bones), "e": list(e)}
    if frame:
        s["f"] = frame
    S.append(s)


def rot(p, a, *d):
    return {"r": R3(p) + R3(unit(a)), "d": [list(x) for x in d]}


def mov(v, *d):
    return {"t": R3(v), "d": [list(x) for x in d]}


ORD = ["first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth", "eleventh", "twelfth"]
all_ids = set(SK.idx)
J = {}  # everything worth looking at, for the debug print

# ------------------------------------------------------------------ trunk
seg("pelvis", None, ["hip-bone-r", "hip-bone-l", "sacrum", "coccyx"], [
    mov(X, ("pel.x", 1)), mov(Y, ("pel.y", 1)), mov(Z, ("pel.z", 1)),
])
hips = None
vert = ["l5", "l4", "l3", "l2", "l1"] + [f"t{i}" for i in range(12, 0, -1)] + [f"c{i}" for i in range(7, 2, -1)]
vname = lambda k: f"vertebra-{k}"
prev = "pelvis"
lower = "sacrum"
disc = lambda up, lo: f"intervertebral-disc-{up}-{lo}"
# share of each level in the movement of its region
LUM = {"l5": 0.24, "l4": 0.24, "l3": 0.2, "l2": 0.17, "l1": 0.15}
THO = {f"t{i}": w for i, w in zip(range(12, 0, -1), [0.16, 0.14, 0.12, 0.09, 0.07, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06, 0.06])}
CER = {"c7": 0.15, "c6": 0.17, "c5": 0.17, "c4": 0.14, "c3": 0.12, "c2": 0.05}
centre = {}
for k in vert:
    lo = "s1" if k == "l5" else (vert[vert.index(k) - 1])
    c = JO.get(disc(k, lo))[0].mean(0)
    centre[k] = c
order = vert + ["c2"]
centre["c2"] = JO.get("intervertebral-disc-c2-c3")[0].mean(0)
for n, k in enumerate(order):
    c = centre[k]
    up = centre[order[n + 1]] if n + 1 < len(order) else lm("apex-of-dens-axis")
    axis = unit(np.array([0, up[1] - c[1], up[2] - c[2]]))
    fwd = np.cross(X, axis)  # to the front
    reg, w = ("lum", LUM[k]) if k in LUM else ("tho", THO[k]) if k in THO else ("cer", CER[k])
    # rotation is small in the lumbar spine and in the thoracic spine mostly in its upper part
    wr = {"l5": .2, "l4": .2, "l3": .2, "l2": .2, "l1": .2}.get(k, None)
    if k in THO:
        i = int(k[1:])
        wr = {12: .02, 11: .03, 10: .06}.get(i, 0.89 / 9)
    if k in CER:
        wr = {"c7": .1, "c6": .12, "c5": .13, "c4": .1, "c3": .07, "c2": .02}[k]
    bone = "axis-c2" if k == "c2" else vname(k)
    seg(k, prev, [bone], [
        rot(c, fwd, (reg + ".lat", w)),
        rot(c, -axis, (reg + ".rot", wr)),  # to the right
        rot(c, X, (reg + ".flex", w)),
    ])
    prev = k
# atlas and skull: half of the turning of the head happens between atlas and axis
dens = lm("dens-axis")
dens = np.array([0, dens[1], dens[2]])
seg("c1", "c2", ["atlas-c1"], [rot(dens, -Y, ("cer.rot", 0.46)), rot(dens, X, ("cer.flex", 0.08), ("nod", 0.3))])
oc = lm("occipital-condyle")
oc = np.array([0, oc[1] + 0.012, oc[2]])
skull = [i for i in all_ids if not re.search(r"vertebra|rib|cartilage-of|sternum|xiphoid|sacrum|coccyx|hyoid|thyroid-c|cricoid|arytenoid|corniculate|atlas|axis|lower-|mandible", i)
         and re.search(r"parietal|frontal|occipital|sphenoid|temporal-bone|ethmoid|nasal|lacrimal|maxilla|palatine|zygomatic|upper-|vomer|alar", i)]
seg("skull", "c1", sorted(skull), [rot(oc, Z, ("cer.lat", 0.2)), rot(oc, X, ("cer.flex", 0.12), ("nod", 0.7))])
CER_LAST = 0.2
# the mandible turns about its condyles, which slide forward and down on the articular tubercle
Pm = V("mandible")
top = Pm[(Pm[:, 0] < -0.03)]
cond = []
A = V("temporal-bone-r")
d, j = cKDTree(A).query(top)
cm = top[d < np.quantile(d, 0.04)]
cm = cm[cm[:, 1] > cm[:, 1].max() - 0.02].mean(0)
tmj = np.array([0, cm[1] - 0.006, cm[2]])
low_teeth = [i for i in all_ids if i.startswith("lower-")]
seg("mandible", "skull", ["mandible"] + sorted(low_teeth), [
    mov([0, -0.35, 1], ("jaw.open", 0.011 / 30), ("jaw.pro", 0.006)),
    mov(-X, ("jaw.lat", 0.006)),  # to the right
    rot(tmj, X, ("jaw.open", 1)),
])
J["tmj"] = tmj
hy = V("hyoid-bone").mean(0)
seg("hyoid", "c3", ["hyoid-bone"], [mov(Y, ("swallow", 0.018)), mov(Z, ("swallow", 0.008))])
cricoid_inf = lm("thyroid-articular-surface")
ct = np.array([0, cricoid_inf[1], cricoid_inf[2]])
seg("thyroid", "hyoid", ["thyroid-cartilage"], [])
# the cricothyroid muscle tips the cricoid up in front, which lengthens the vocal folds
seg("cricoid", "thyroid", ["cricoid-cartilage"], [rot(ct, X, ("lar.tilt", -1))])
aas = lm("arytenoid-articular-surface")
Pa = V("arytenoid-cartilage-r")
base_ary = Pa[Pa[:, 1] < np.quantile(Pa[:, 1], 0.25)].mean(0)
# the arytenoid rocks and glides on the sloping shoulder of the cricoid
ary_axis = unit([0.35, -0.9, 0.25])  # its vocal process swings out
seg("arytenoid-r", "cricoid", ["arytenoid-cartilage-r", "corniculate-cartilage-r"], [
    rot(base_ary, ary_axis, ("lar.abd", 1)), mov([-1, -0.35, 0], ("lar.abd", 0.0011 / 25)),
])
J["cricothyroid"] = ct
J["arytenoid"] = base_ary

# ------------------------------------------------------------------ rib cage
RIB = {}
for n in range(1, 13):
    b = f"{ORD[n-1]}-rib-r"
    vb = vname(f"t{n}")
    P = V(b)
    Q = np.vstack([V(vb)] + ([V(vname(f"t{n-1}"))] if n > 1 else []))
    d, j = cKDTree(Q).query(P)
    near = P[d < 0.0045]
    headp = near[near[:, 0] > np.quantile(near[:, 0], 0.7)].mean(0)
    far = near[near[:, 0] < headp[0] - 0.014]
    if len(far) < 3:  # floating ribs have no costotransverse joint
        w = P[(np.linalg.norm(P - headp, axis=1) > 0.02) & (np.linalg.norm(P - headp, axis=1) < 0.03)]
        far = w
    tub = far.mean(0)
    ax = unit(tub - headp)  # points outward and back
    RIB[n] = (headp, tub, ax)
    ends = P[np.argsort(-np.linalg.norm(P - headp, axis=1))[:20]].mean(0)
    J[f"rib{n}"] = (headp, ax)
# angles at full (deep) inspiration, in degrees about the neck of each rib
RANG = {1: 4.8, 2: 6, 3: 6.6, 4: 6.2, 5: 5.5, 6: 5.2, 7: 5.2, 8: 5.2, 9: 5.2, 10: 4.9, 11: 3.6, 12: 2}
# bucket handle: the lower ribs also swing out about a front-to-back axis
RBUC = {1: 0, 2: .5, 3: .8, 4: 1.1, 5: 1.4, 6: 1.8, 7: 2.2, 8: 2.5, 9: 2.5, 10: 2.3, 11: 1.6, 12: .8}
for n in range(1, 13):
    h, t, ax = RIB[n]
    # rotating about the neck (pointing from the head out to the tubercle) lifts the front end
    seg(f"rib{n}-r", f"t{n}", [f"{ORD[n-1]}-rib-r"], [
        rot(h, Z, ("breath", -RBUC[n])),
        rot(h, ax, ("breath", RANG[n])),
    ])
st_top = V("manubrium-of-sternum")
seg("sternum", "t4", ["manubrium-of-sternum", "body-of-sternum", "xiphoid-process"], [
    mov([0, 0.35, 0.94], ("breath", 0.009)), mov(Y, ("breath", 0.012)),
    rot([0, st_top[:, 1].max(), st_top[:, 2].mean()], X, ("breath", -2.2)),
])

# the top of the diaphragm: comes down when it contracts (about 6 cm in a deep breath, 1.5 cm at rest)
seg("dome", "t10", [], [mov([0, -0.98, 0.2], ("breath", 0.045))])

# ------------------------------------------------------------------ shoulder girdle and arm
sc, sc_gap = contact("clavicle-r", "manubrium-of-sternum")
Pc = V("clavicle-r")
sc = 0.5 * sc + 0.5 * Pc[Pc[:, 0] > Pc[:, 0].max() - 0.008].mean(0)
ac, ac_gap = contact("clavicle-r", "scapula-r")
gh = head("humerus-r", lm("head-of-humerus") - 0.023 * LM["head-of-humerus"][1], 0.023)
J["sc"], J["ac"], J["gh"] = sc, ac, gh
clong = unit(ac - sc)
# scapular axes: along the spine (medial to lateral), out of the blade (to the back), and up the blade
sp_med = lm("medial-border-of-scapula")
acr = lm("acromial-angle")
inf, sup = lm("inferior-angle-of-scapula"), lm("superior-angle-of-scapula")
s_x = unit(acr - (inf + sup) / 2)
s_n = unit(np.cross(sup - inf, s_x))
s_n = s_n if s_n[2] < 0 else -s_n
J["scap_x"], J["scap_n"] = s_x, s_n
fwdc = perp(Z, clong)


def GD(k, sign):
    """Drives of one girdle angle: arm lifted sideways, arm lifted forward, shrug, reach, turn of the blade."""
    n = ("clav_" if k in ("retr", "elev") else "scap_") + k
    return [("arm.ab", sign, n + "_ab"), ("arm.fl", sign, n + "_fl"), ("gird.el", sign, "gel_" + k), ("gird.pro", sign, "gpr_" + k), ("gird.up", sign, "gup_" + k)]


seg("clavicle-r", "sternum", ["clavicle-r"], [
    rot(sc, Y, *GD("retr", 1), ("breath", -3)),  # the sternum comes forward in a breath, the blade stays on the back of the ribs
    rot(sc, fwdc, *GD("elev", -1)),
    rot(sc, clong, ("arm.ab", 1, "clav_ax_ab"), ("arm.fl", 1, "clav_ax_fl")),
])
seg("scapula-r", "clavicle-r", ["scapula-r"], [
    rot(ac, Y, *GD("ir", 1), ("breath", 2)),
    rot(ac, s_n, *GD("up", 1), ("breath", 1)),
    rot(ac, s_x, *GD("tilt", 1), ("breath", -3)),
], frame="t4")

eEl = posx(lm("medial-epicondyle-of-humerus") - lm("lateral-epicondyle-of-humerus"))
midEl = (lm("medial-epicondyle-of-humerus") + lm("lateral-epicondyle-of-humerus")) / 2
uH = unit(midEl - gh)
el = hinge("humerus-r", midEl, eEl, uH, lambda P, Nn: ((P - midEl) @ uH > 0) & (np.linalg.norm(P - midEl, axis=1) < 0.032), 0.006, 0.03)
rh = lm("head-of-radius") - 0.011 * LM["head-of-radius"][1]
uh = lm("head-of-ulna") - 0.008 * LM["head-of-ulna"][1]
J["el"], J["eEl"], J["rh"], J["uh"] = el, eEl, rh, uh
seg("humerus-r", "scapula-r", ["humerus-r"], [
    rot(gh, Y, ("sh.hor", 1)),
    rot(gh, X, ("sh.flex", -1)),
    rot(gh, Z, ("sh.abd", -1)),
    rot(gh, unit(el - gh), ("sh.rot", -1), ("arm.ab", -1, "auto_rot")),
], frame="t4")
seg("ulna-r", "humerus-r", ["ulna-r"], [rot(el, eEl, ("el.flex", -1))])
seg("radius-r", "ulna-r", ["radius-r"], [rot(rh, unit(uh - rh), ("ra.pro", -1))])

# wrist: the proximal row turns on the radius, the distal row on the proximal row
hand = lambda n, row: f"{row}-phalanx-of-{ORD[n-1]}-finger-of-hand-r"
mc = lambda n: f"{ORD[n-1]}-metacarpal-bone-r"
eWr = posx(lm("radial-styloid-process") - lm("ulnar-styloid-process"))
Pl, Pcap = V("lunate-bone-r"), V("capitate-bone-r")
cap_long = unit(V(mc(3)).mean(0) - Pcap.mean(0))
cap_head = Pcap[(Pcap - Pcap.mean(0)) @ cap_long < np.quantile((Pcap - Pcap.mean(0)) @ cap_long, 0.3)].mean(0)
rc, _ = contact("lunate-bone-r", "radius-r")
rc = rc + cap_long * 0.006
palm = np.cross(cap_long, eWr)
palm = unit(palm if palm[2] > 0 else -palm)  # out of the palm, to the front
eWr = perp(eWr, cap_long)
J["wr1"], J["wr2"], J["eWr"], J["palm"] = rc, cap_head, eWr, palm
row1 = ["scaphoid-bone-r", "lunate-bone-r", "triquetrum-bone-r", "pisiform-bone-r"]
row2 = ["trapezium-bone-r", "trapezoid-bone-r", "capitate-bone-r", "hamate-bone-r"]
seg("carp1-r", "radius-r", row1, [rot(rc, eWr, ("wr.flex", -1, "wr_f1")), rot(rc, palm, ("wr.dev", -0.35))])
seg("carp2-r", "carp1-r", row2 + [mc(2), mc(3)], [rot(cap_head, eWr, ("wr.flex", -1, "wr_f2")), rot(cap_head, palm, ("wr.dev", -0.65))])

# fingers
def small_joint(a, b, along):
    """Centre of a finger or toe joint: half the height of the head behind the contact with the next bone."""
    c, _ = contact(a, b, 0.0035)
    P = V(a)
    m = (P - c) @ along > -0.012
    H = P[m]
    return c, H


def digit(chain, first_axis=None):
    """Joint centres along a digit, its long axes and its flexion axis from the shape of the phalanges."""
    cs, longs = [], []
    ctr = [V(b).mean(0) for b in chain]
    for i in range(len(chain) - 1):
        along = unit(ctr[i + 1] - ctr[i])
        c, H = small_joint(chain[i], chain[i + 1], along)
        cs.append((c, H, along))
    widths = []
    for b in chain[1:]:
        c, U, s = pca(V(b))
        widths.append((U[1], s[1] / s[2], U[0]))
    return cs, widths


HAND = {}
for n in range(2, 6):
    chain = [mc(n), hand(n, "proximal"), hand(n, "middle"), hand(n, "distal")]
    cs, w = digit(chain)
    # flexion axis: across the finger, in the plane of the palm; the phalanges are wider than they are deep
    axes = []
    for (c, H, along), (wa, ratio, lg) in zip(cs, w):
        a = perp(wa, along)
        if a @ eWr < 0:
            a = -a
        ref = perp(eWr, along)
        axes.append(perp(0.45 * a + 0.55 * ref, along) if a @ ref > 0.7 else ref)
    pts = []
    for (c, H, along), a in zip(cs, axes):
        h = np.cross(along, a)
        ext = (H - c) @ h
        r = (np.quantile(ext, 0.95) - np.quantile(ext, 0.05)) / 2
        mid = (np.quantile(ext, 0.95) + np.quantile(ext, 0.05)) / 2
        pts.append(c - along * r * 0.95 + h * mid * 0.6)
    HAND[n] = (pts, axes, [c[2] for c in cs])
    J[f"f{n}"] = (pts, axes)
mid_line = HAND[3][2][0]
for n, k in ((4, 0.4), (5, 1.0)):
    c, _ = contact("hamate-bone-r", mc(n))
    seg(f"mc{n}-r", "carp2-r", [mc(n)], [rot(c, perp(eWr, HAND[n][2][0]), ("fi.cup", -12 * k))])
for n in range(2, 6):
    pts, axes, lg = HAND[n]
    par = f"mc{n}-r" if n > 3 else "carp2-r"
    spread = {2: 1.0, 3: 0.0, 4: -0.75, 5: -1.35}[n]
    seg(f"pp{n}-r", par, [hand(n, "proximal")], [
        rot(pts[0], palm, ("fi.abd", -spread), (f"f{n}.abd", -1)),
        rot(pts[0], axes[0], ("fi.mcp", -1), (f"f{n}.mcp", -1)),
    ])
    seg(f"mp{n}-r", f"pp{n}-r", [hand(n, "middle")], [rot(pts[1], axes[1], ("fi.pip", -1), (f"f{n}.pip", -1))])
    seg(f"dp{n}-r", f"mp{n}-r", [hand(n, "distal")], [rot(pts[2], axes[2], ("fi.dip", -1), (f"f{n}.dip", -1))])

# thumb: carpometacarpal saddle joint, metacarpophalangeal and interphalangeal hinge
chain = [mc(1), hand(1, "proximal"), hand(1, "distal")]
cs, w = digit(chain)
cmc, _ = contact("trapezium-bone-r", mc(1))
tl = unit(cs[0][0] - cmc)
taxes, tpts = [], []
for (c, H, along), (wa, ratio, lg) in zip(cs, w):
    a = perp(wa, along)
    # a positive turn (flexion) brings the tip toward the middle of the palm
    if np.cross(a, along) @ (V(mc(3)).mean(0) + palm * 0.03 - c) < 0:
        a = -a
    h = np.cross(along, a)
    ext = (H - c) @ h
    r = (np.quantile(ext, 0.95) - np.quantile(ext, 0.05)) / 2
    taxes.append(a)
    tpts.append(c - along * r * 0.95)
J["thumb"] = (cmc, tpts, taxes)
seg("mc1-r", "carp2-r", [mc(1)] + [i for i in all_ids if i == "sesamoid-bones-of-hand-r"], [
    rot(cmc, palm, ("th.flex", 1)),  # in the plane of the palm, toward the little finger
    rot(cmc, perp(np.cross(tl, palm), tl), ("th.abd", 1)),  # forwards, away from the palm
    rot(cmc, -tl, ("th.opp", 1)),  # the pulp turns to the other fingers
])
seg("pp1-r", "mc1-r", [hand(1, "proximal")], [rot(tpts[0], taxes[0], ("th.mcp", 1))])
seg("dp1-r", "pp1-r", [hand(1, "distal")], [rot(tpts[1], taxes[1], ("th.ip", 1))])

# ------------------------------------------------------------------ lower limb
hip = head("femur-r", lm("head-of-femur") - 0.024 * LM["head-of-femur"][1], 0.024)
eKn = posx(lm("medial-epicondyle-of-femur") - lm("lateral-epicondyle-of-femur"))
midKn = (lm("medial-epicondyle-of-femur") + lm("lateral-epicondyle-of-femur")) / 2
uF = unit(midKn - hip)
kn = hinge("femur-r", midKn, eKn, uF, lambda P, Nn: ((P - midKn) @ uF > 0) & (np.linalg.norm(P - midKn, axis=1) < 0.045), 0.012, 0.04)
eAn = posx(lm("medial-malleolus") - lm("lateral-malleolus"))
midAn = (lm("medial-malleolus") + lm("lateral-malleolus")) / 2
uT = unit(midAn - kn)
an = hinge("talus-r", midAn, eAn, uT, lambda P, Nn: (Nn @ -uT > 0.55) & (np.hypot(P[:, 0] - midAn[0], P[:, 2] - midAn[2]) < 0.028), 0.012, 0.035)
stA, stB = lm("lateral-process-of-calcaneal-tuberosity"), lm("neck-of-talus")
aSt = unit(stB - stA)
st = (stA + stB) / 2
J["hip"], J["kn"], J["eKn"], J["an"], J["eAn"], J["st"], J["aSt"] = hip, kn, eKn, an, eAn, st, aSt
# the pelvis tilts forward over the hip joints (squatting); the legs then make up for it in the hips
S[0]["e"].append(rot(np.array([0, hip[1], hip[2]]), X, ("pel.tilt", 1)))
seg("femur-r", "pelvis", ["femur-r"], [
    rot(hip, X, ("hip.flex", -1)), rot(hip, Z, ("hip.abd", -1)), rot(hip, unit(kn - hip), ("hip.rot", -1)),
])
seg("tibia-r", "femur-r", ["tibia-r", "fibula-r"], [rot(kn, eKn, ("kn.flex", 1)), rot(kn, uT, ("kn.rot", -1))])
# the patella slides down the groove of the femur (patella.py)
seg("patella-r", "femur-r", ["patella-r"], [mov(Y, ("kn.flex", 1, "pat_y")), mov(Z, ("kn.flex", 1, "pat_z")), rot(kn, eKn, ("kn.flex", 1, "pat_rot"))])
seg("talus-r", "tibia-r", ["talus-r"], [rot(an, eAn, ("an.flex", -1))])
foot = lambda n, row: f"{row}-phalanx-of-{ORD[n-1]}-finger-of-foot-r"
mt = lambda n: f"{ORD[n-1]}-metatarsal-bone-r"
seg("foot-r", "talus-r", ["calcaneus-r", "navicular-bone-r", "cuboid-bone-r", "medial-cuneiform-bone-r", "intermediate-cuneiform-bone-r", "lateral-cuneiform-bone-r"]
    + [mt(n) for n in range(1, 6)], [rot(st, aSt, ("st.inv", 1))])
for n in range(1, 6):
    chain = [mt(n), foot(n, "proximal")] + ([foot(n, "middle")] if n > 1 else []) + [foot(n, "distal")]
    cs, w = digit(chain)
    pts, axes = [], []
    for (c, H, along) in cs:
        a = perp(X, along)
        a = perp(a - Y * (a @ Y), along)
        h = np.cross(along, a)
        ext = (H - c) @ h
        r = (np.quantile(ext, 0.95) - np.quantile(ext, 0.05)) / 2
        pts.append(c - along * r * 0.95)
        axes.append(a)
    J[f"toe{n}"] = (pts, axes)
    pre = "gt" if n == 1 else "to"
    seg(f"tp{n}-r", "foot-r", [foot(n, "proximal")] + (["sesamoid-bones-of-foot-r"] if n == 9 else []), [
        rot(pts[0], Y, ("to.abd", {1: -1, 2: 0, 3: .5, 4: 1, 5: 1.5}[n] * -1)), rot(pts[0], axes[0], (pre + ".mtp", 1))])
    if n > 1:
        seg(f"tm{n}-r", f"tp{n}-r", [foot(n, "middle")], [rot(pts[1], axes[1], ("to.pip", 1))])
        seg(f"td{n}-r", f"tm{n}-r", [foot(n, "distal")], [rot(pts[2], axes[2], ("to.dip", 1))])
    else:
        seg(f"td{n}-r", f"tp{n}-r", [foot(n, "distal")], [rot(pts[1], axes[1], ("gt.ip", 1))])
[s for s in S if s["id"] == "foot-r"][0]["b"].append("sesamoid-bones-of-foot-r")

# costal cartilages have no joint of their own: they bend between the rib and the sternum (see skeleton.ts)
CC = {f"costal-cartilage-of-{ORD[n-1]}-rib-r": f"rib{n}-r" for n in range(1, 11)}

if __name__ == "__main__":
    import girdle
    import patella

    T.update(girdle.main("-v" in sys.argv))
    T.update(patella.main("-v" in sys.argv))
    have = {b for s in S for b in s["b"]}
    miss = sorted(i for i in all_ids if not i.endswith("-l") and i not in have and i not in CC)
    print("segments", len(S), "bones without a segment:", miss)
    json.dump({"segs": S, "cart": CC, "tables": T}, open(WORK + "skeleton.draft.json", "w"))
    json.dump({k: [float(x) for x in np.asarray(v, float)] for k, v in J.items() if isinstance(v, np.ndarray) and v.shape == (3,)}, open(WORK + "joints.json", "w"))
    for k, v in J.items():
        f = lambda q: np.round(np.asarray(q, float) * (1000 if np.abs(np.asarray(q, float)).max() < 2.2 else 1), 0).astype(int).tolist()
        if k.startswith(("rib", "f", "toe", "thumb")):
            continue
        print(k, np.round(v, 3).tolist())
    for n in range(2, 6):
        print("finger", n, [np.round(a, 2).tolist() for a in J[f"f{n}"][1]])
    print("thumb", [np.round(a, 2).tolist() for a in J["thumb"][2]], "cmc", np.round(J["thumb"][0], 3).tolist(), "long", np.round(tl, 2).tolist())
    for n in range(1, 13):
        h, t, a = RIB[n]
        print("rib", n, np.round(h, 3).tolist(), np.round(t, 3).tolist(), np.round(a, 2).tolist())
