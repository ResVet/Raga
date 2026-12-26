#!/usr/bin/env python3
"""Apply pipeline/name_fixes.json to the catalogue, the landmarks and the vessel packs.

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


def name_node(path, name):
    """Give the only mesh node without a name its name."""
    raw = open(path, "rb").read()
    size = struct.unpack("<I", raw[12:16])[0]
    doc = json.loads(raw[20:20 + size])
    bare = [n for n in doc["nodes"] if "mesh" in n and not n.get("name")]
    if not bare:
        return False
    if len(bare) > 1:
        raise SystemExit(f"{path}: {len(bare)} nodes without a name")
    bare[0]["name"] = name
    text = json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    rest = raw[20 + size:]
    with open(path, "wb") as fh:
        fh.write(raw[:8] + struct.pack("<I", 20 + len(text) + len(rest)) + struct.pack("<I", len(text)) + raw[16:20] + text + rest)
    return True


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


if __name__ == "__main__":
    main()
