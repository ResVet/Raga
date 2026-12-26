#!/usr/bin/env python3
"""Apply pipeline/name_fixes.json to the catalogue, the landmarks and the vessel packs, and give pairs their own side.

Run it after refine.mjs and fix_landmarks.py. It is safe to run more than once.
"""
import json
import os
import re
import struct

HERE = os.path.dirname(os.path.abspath(__file__))
PUBLIC = os.path.join(HERE, "..", "public")


def load(name):
    with open(os.path.join(PUBLIC, "data", name), encoding="utf-8") as fh:
        return json.load(fh)


def save(name, data):
    with open(os.path.join(PUBLIC, "data", name), "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, separators=(",", ":"))


def open_pack(path):
    """The description of a pack, the raw file, and where the description ends in it."""
    raw = open(path, "rb").read()
    size = struct.unpack("<I", raw[12:16])[0]
    return json.loads(raw[20:20 + size]), raw, 20 + size


def save_pack(path, doc, raw, end):
    text = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    rest = raw[end:]
    with open(path, "wb") as fh:
        fh.write(raw[:8] + struct.pack("<I", 20 + len(text) + len(rest)) + struct.pack("<I", len(text)) + raw[16:20] + text + rest)


def name_node(path, name):
    """Give the only mesh node without a name its name."""
    doc, raw, end = open_pack(path)
    bare = [n for n in doc["nodes"] if "mesh" in n and not n.get("name")]
    if not bare:
        return False
    if len(bare) > 1:
        raise SystemExit(f"{path}: {len(bare)} nodes without a name")
    bare[0]["name"] = name
    save_pack(path, doc, raw, end)
    return True


def own_side(path):
    """Four pairs of the source carry each other's names: the left one lies on the right. x is negative on the right."""
    doc, raw, end = open_pack(path)
    at = {}
    for n in doc["nodes"]:
        if "mesh" not in n:
            continue
        lo, hi = 9, -9
        for q in doc["meshes"][n["mesh"]]["primitives"]:
            a = doc["accessors"][q["attributes"]["POSITION"]]
            f = (1 / 32767 if a.get("normalized") else 1) * n.get("scale", [1])[0]
            ends = [v * f + n.get("translation", [0])[0] for v in (a["min"][0], a["max"][0])]
            lo, hi = min(lo, *ends), max(hi, *ends)
        at[n["name"]] = (lo, hi, n)
    done = []
    for name, (lo, hi, node) in at.items():
        other = at.get(name[:-1] + "l") if name.endswith("r") else None
        if other and lo > other[0] + 0.001 and hi > other[1] + 0.001:
            node["name"], other[2]["name"] = other[2]["name"], node["name"]
            done.append(name)
    if done:
        save_pack(path, doc, raw, end)
    return done


def main():
    fixes = json.load(open(os.path.join(HERE, "name_fixes.json"), encoding="utf-8"))
    cat, lms = load("catalog.json"), load("landmarks.json")
    names, new, used, changed = fixes["names"], fixes["unnamed"], set(), 0
    cat["structures"] = [s for s in cat["structures"] if s["id"] not in fixes["drop"]]
    for s in cat["structures"]:
        if not s["id"] and new["path"] in s["path"]:
            s.update(id=new["id"], k=new["id"], en=new["en"], la=new["la"])
            changed += 1
        s["k"] = fixes["key"].get(s["k"], s["k"])
    for rec in cat["structures"] + lms:
        for f, v in names.get(rec["k"], {}).items():
            used.add(rec["k"])
            if rec.get(f) != v:
                rec[f] = v
                changed += 1
    for g, la in fixes["groups"].items():
        rec = cat["groups"].setdefault(g, {"parent": None, "la": None, "k": re.sub(r"[^a-z0-9]+", "-", g.lower()).strip("-")})
        if rec["la"] != la:
            rec["la"] = la
            changed += 1
    unknown = set(names) - used
    if unknown:
        raise SystemExit(f"no structure or landmark is called {sorted(unknown)}")
    save("catalog.json", cat)
    save("landmarks.json", lms)
    packs = sum(name_node(os.path.join(PUBLIC, "models", tier, "vessels.glb"), new["id"]) for tier in ("ultra", "", "lite"))
    print(f"names: {changed} fields changed, {packs} packs written")
    for tier in ("ultra", "", "lite"):
        folder = os.path.join(PUBLIC, "models", tier)
        for pack in sorted(f for f in os.listdir(folder) if f.endswith(".glb")):
            for name in own_side(os.path.join(folder, pack)):
                print(f"{tier or 'high'}/{pack}: {name} changed places with the left one")


if __name__ == "__main__":
    main()
