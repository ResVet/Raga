#!/usr/bin/env python3
"""Apply the hand corrections in pipeline/landmark_fixes.json to public/data/landmarks.json.

Run it after export_meta.py, then run snap_foramina.mjs. It is safe to run more than once:
  "drop"   landmarks that are left out: "*" lists keys for every bone, any other entry one structure
  "set"    overwrites the listed fields of every landmark with that key
  "place"  gives a landmark of one structure ("femur-r|linea-aspera") its position, normal and, for an opening,
           the radius of the marked area; the left bone of a pair gets the mirror image
           unless it has an entry of its own
  "add"    inserts a landmark only when its key is missing
"""
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
FIXES = os.path.join(HERE, "landmark_fixes.json")
LMS = os.path.join(HERE, "..", "public", "data", "landmarks.json")


def main():
    fixes = json.load(open(FIXES, encoding="utf-8"))
    lms = json.load(open(LMS, encoding="utf-8"))
    drop = fixes.get("drop", {})
    before = len(lms)
    lms = [l for l in lms if l["k"] not in drop.get("*", []) and l["k"] not in drop.get(l["on"], [])]
    by_key, by_place = {}, {}
    for l in lms:
        by_key.setdefault(l["k"], []).append(l)
        by_place[(l["on"], l["k"])] = l
    changed = placed = added = 0
    for key, fields in fixes.get("set", {}).items():
        if key not in by_key:
            sys.exit(f"landmark {key} not found")
        for l in by_key[key]:
            for f, v in fields.items():
                if l.get(f) != v:
                    l[f] = v
                    changed += 1
    places = fixes.get("place", {})
    for where, at in places.items():
        on, key = where.split("|")
        other = on[:-2] + "-l" if on.endswith("-r") else None
        sides = [(on, 1)] + ([(other, -1)] if other and f"{other}|{key}" not in places else [])
        for bone, s in sides:
            l = by_place.get((bone, key))
            if l is None:
                if s == 1:
                    sys.exit(f"landmark {key} on {bone} not found")
                continue
            new = {"p": [round(at["p"][0] * s, 5), *at["p"][1:]], "n": [round(at["n"][0] * s, 4), *at["n"][1:]]}
            if "r" in at:
                new["r"] = at["r"]
            if any(l.get(f) != v for f, v in new.items()):
                l.update(new)
                placed += 1
    for rec in fixes.get("add", []):
        if rec["k"] not in by_key:
            lms.append(rec)
            added += 1
    with open(LMS, "w", encoding="utf-8") as fh:
        json.dump(lms, fh, ensure_ascii=False, separators=(",", ":"))
    gone = before - (len(lms) - added)
    print(f"landmarks: {gone} dropped, {changed} fields changed, {placed} moved, {added} added, {len(lms)} total")


if __name__ == "__main__":
    main()
