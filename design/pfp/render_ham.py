"""HAM PFP: renders the polaroids in Blender, one still per row of out/rows.json.

Scene setup (one .blend for the whole collection). Things that never change (her, the armature, the camera,
lattices) sit anywhere outside the trait collections. Each trait gets a collection named after it ("Room",
"Hair", "Face", ...; or the name in traits.json's "collection", e.g. Back's rifles in "Guns"), and inside it:
  - an object or a sub-collection per value, named after the value ("Bald", "Cap", "Blue Glasses",
    "face-band-aid"). Case, spaces and dashes don't matter, nor the trait name in front ("face-band-aid" is
    Band-aid). If the name in Blender is different, give the value a "blender" name in traits.json.
    Only the picked value shows; the others are hidden from the render, their child objects with them.
    Anything in the collection that isn't a value (a lattice, a light, an empty) is left alone.
  - a value named "None" needs nothing (a "None" object is fine too).
For a trait with "swap": "slots" (Glow), every mesh whose material slots carry the colours ("glow blue",
"glow pink", "eyes blue", ...) has all its faces set to the picked colour's slot. Remove unused slots
from meshes that shouldn't change colour (Material > v > Remove Unused Slots), or they will too.
The older names still work: a collection or material "Trait/Value" anywhere, a World "Room/Dusk".

Run it from a terminal, not the Blender UI (from the maze-shooter folder):
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --check
      lists every trait value with nothing in the scene and what gets recoloured, and stops
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --rows 0-9 --preview
      renders rows 0 to 9 small and fast, to check combinations
  blender ham_pfp.blend --background --python design/pfp/render_ham.py --
      renders all 1,024 to design/pfp/renders/0000.png ... 1023.png at the scene's own settings

It skips stills that already exist, so a stopped render picks up where it left off (--force redoes them).
It never saves the .blend. Options: --rows 0-99 or --rows 5,17,300   --out <folder>   --preview   --force   --check
"""
import json
import os
import re
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
NONE = {"none", "nothing"}
SHAPED = ("MESH", "CURVE", "SURFACE", "META", "FONT", "CURVES")


def norm(s, trait=""):
    """'face-band-aid' -> 'bandaid', 'K-7' -> 'k7': lower case, letters and digits only, trait name in front dropped."""
    n = re.sub(r"[^a-z0-9]", "", s.lower())
    t = re.sub(r"[^a-z0-9]", "", trait.lower())
    return n[len(t):] if t and n.startswith(t) and len(n) > len(t) else n


def words(s):
    return set(re.findall(r"[a-z0-9]+", s.lower()))


def by_name(blocks, traits):
    """{trait: {value: datablock}} for every datablock named "Trait/Value" (the older convention)."""
    out = {t: {} for t in traits}
    for b in blocks:
        if "/" in b.name:
            trait, value = b.name.split("/", 1)
            if trait in out:
                out[trait][value] = b
    return out


def layer_of(lc, col):
    if lc.collection == col:
        return lc
    for ch in lc.children:
        f = layer_of(ch, col)
        if f:
            return f
    return None


def parse_args():
    argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    opts = {"rows": None, "out": os.path.join(HERE, "renders"), "preview": False, "force": False, "check": False}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--preview", "--force", "--check"):
            opts[a[2:]] = True
        elif a in ("--rows", "--out"):
            opts[a[2:]] = argv[i + 1]
            i += 1
        i += 1
    return opts


def row_list(spec, total):
    if not spec:
        return list(range(total))
    rows = []
    for part in spec.split(","):
        if "-" in part:
            a, b = part.split("-")
            rows += range(int(a), int(b) + 1)
        else:
            rows.append(int(part))
    return [r for r in rows if 0 <= r < total]


def main():
    opts = parse_args()
    traits = json.load(open(os.path.join(HERE, "traits.json"), encoding="utf-8"))
    data = json.load(open(os.path.join(HERE, "out", "rows.json"), encoding="utf-8"))
    rows = data["rows"]
    scene = bpy.context.scene
    slots = [s for s in traits["slots"] if s.get("visual", True)]
    names = [s["trait"] for s in slots]

    # the older "Trait/Value" convention
    cols = by_name(bpy.data.collections, names)
    mats = by_name(bpy.data.materials, names)
    worlds = by_name(bpy.data.worlds, names)
    targets = {t: [o for o in bpy.data.objects if o.type in SHAPED
                   and (o.name == t or o.name.startswith(t + ".") or o.get("ham") == t)] for t in names}
    original = {o.name: [slot.material for slot in o.material_slots] for ts in targets.values() for o in ts}
    tagged = [(o, i, slot.material.name.split("/", 1)[0], slot.material) for o in bpy.data.objects
              for i, slot in enumerate(o.material_slots)
              if slot.material and "/" in slot.material.name and slot.material.name.split("/", 1)[0] in names
              and not any(o in ts for ts in targets.values())]

    # the trait collections: values are the objects and sub-collections inside, matched by name
    shown = {t: {} for t in names}        # trait -> value -> [collections and objects to show]
    homes = {}
    for s in slots:
        t = s["trait"]
        home = bpy.data.collections.get(s.get("collection", t))
        if not home:
            continue
        homes[t] = home
        want = {norm(v.get("blender", v["name"]), t): v["name"] for v in s["values"]}
        for ch in home.children:
            v = want.get(norm(ch.name, t))
            if v:
                shown[t].setdefault(v, []).append(ch)
        hits = {o: want[norm(o.name, t)] for o in home.objects if norm(o.name, t) in want}
        for o, v in hits.items():
            p = o.parent
            while p and p not in hits:
                p = p.parent
            if not p:                      # a value under another value goes with it (under a lattice, it's its own)
                shown[t].setdefault(v, []).append(o)

    # "swap": "slots": meshes that carry two or more of the trait's colours in their material slots
    recolour = {}                          # trait -> [(object, {value: slot index}, original face indices)]
    for s in slots:
        if s.get("swap") != "slots":
            continue
        t = s["trait"]
        colour = {v["name"]: norm(v.get("blender", v["name"])) for v in s["values"]}
        found = []
        for o in bpy.data.objects:
            if o.type != "MESH" or len(o.material_slots) < 2:
                continue
            idx = {}
            for i, slot in enumerate(o.material_slots):
                if slot.material:
                    w = words(slot.material.name)
                    for v, c in colour.items():
                        if c in w and v not in idx:
                            idx[v] = i
            if len(idx) >= 2:
                faces = [0] * len(o.data.polygons)
                o.data.polygons.foreach_get("material_index", faces)
                found.append((o, idx, faces))
        recolour[t] = found

    missing, untargeted, gaps = [], [], []
    for s in slots:
        t = s["trait"]
        for v in s["values"]:
            n = v["name"]
            if norm(n) in NONE:
                continue
            if t in recolour:
                gaps += [f"{t}/{n}: {o.name} has no {n.lower()} material" for o, idx, _ in recolour[t] if n not in idx]
                if not any(n in idx for _, idx, _ in recolour[t]) and n not in shown[t]:
                    missing.append(f"{t}/{n}")
            elif n not in shown[t] and n not in cols[t] and n not in mats[t] and n not in worlds[t]:
                missing.append(f"{t}/{n}")
        if mats[t] and not targets[t] and not any(x[2] == t for x in tagged):
            untargeted.append(t)

    if opts["check"]:
        for s in slots:
            t = s["trait"]
            where = f'collection "{homes[t].name}"' if t in homes else "no collection"
            print(f"HAM: {t} ({where}): " + ", ".join(f"{v} = {', '.join(x.name for x in xs)}" for v, xs in shown[t].items()))
            if t in recolour:
                print(f"HAM: {t} recolours: " + ", ".join(o.name for o, _, _ in recolour[t]))
            if t in homes:
                lc = layer_of(bpy.context.view_layer.layer_collection, homes[t])
                if lc and lc.exclude:
                    print(f'HAM: (collection "{homes[t].name}" is unticked in the outliner; the render ticks it back on)')
    if missing or untargeted or opts["check"]:
        print("HAM: nothing in the scene for:" if missing else "HAM: every trait value has something in the scene.")
        for m in missing:
            print("   ", m)
        for g in gaps:
            print("    (", g, ")")
        for t in untargeted:
            print(f"HAM: there are {t}/... materials but none is on an object yet: put one {t}/... material on the slot it should swap")
        if (missing or untargeted) and not opts["check"]:
            print("HAM: fix these before rendering.")
        return

    for t, home in homes.items():
        lc = layer_of(bpy.context.view_layer.layer_collection, home)
        if lc:
            lc.exclude = False
    if opts["preview"]:
        scene.render.resolution_percentage = 35
        if scene.render.engine == "CYCLES":
            scene.cycles.samples = 32
        elif hasattr(scene, "eevee"):
            scene.eevee.taa_render_samples = 16
    scene.render.image_settings.file_format = "PNG"
    os.makedirs(opts["out"], exist_ok=True)

    todo = row_list(opts["rows"], len(rows))
    for n, r in enumerate(todo, 1):
        path = os.path.join(opts["out"], f"{r:04d}.png")
        if os.path.exists(path) and not opts["force"]:
            continue
        chosen = rows[r]["traits"]
        for t in names:
            pick = chosen[t]
            for value, things in shown[t].items():
                for x in things:
                    off = value != pick
                    if isinstance(x, bpy.types.Collection):
                        x.hide_render = x.hide_viewport = off
                    else:
                        for o in [x, *x.children_recursive]:
                            o.hide_render = off
            for value, col in cols[t].items():
                col.hide_render = col.hide_viewport = value != pick
            for o, idx, faces in recolour.get(t, []):
                if pick in idx:
                    o.data.polygons.foreach_set("material_index", [idx[pick]] * len(faces))
                else:
                    o.data.polygons.foreach_set("material_index", faces)
                o.data.update()
            mat = mats[t].get(pick)
            for o in targets[t]:
                if mat and not o.material_slots:
                    o.data.materials.append(mat)
                for i, slot in enumerate(o.material_slots):
                    old = original[o.name]
                    slot.material = mat if mat else (old[i] if i < len(old) else None)
            for o, i, tt, orig in tagged:
                if tt == t:
                    o.material_slots[i].material = mat or orig
            if pick in worlds[t]:
                scene.world = worlds[t][pick]
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        print(f"HAM: {n}/{len(todo)}  row {r:04d}  " + ", ".join(f"{k} {v}" for k, v in chosen.items()))


main()
