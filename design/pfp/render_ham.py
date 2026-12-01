"""HAM PFP: renders the polaroids in Blender, one still per row of out/rows.json.

Scene setup (one .blend for the whole collection). Things that never change (her, the armature, the camera,
lattices) sit anywhere outside the trait collections. Each trait gets a collection named after it ("Room",
"Hair", "Face", ...; or the name in traits.json's "collection", e.g. Back's rifles in "Guns"), and inside it:
  - an object or a sub-collection per value, named after the value ("Bald", "Cap", "Clear Glasses",
    "face-band-aid"). Case, spaces and dashes don't matter, nor the trait name in front ("face-band-aid" is
    Band-aid). If the name in Blender is different, give the value a "blender" name in traits.json.
    Only the picked value shows; the others are hidden from the render, their child objects with them.
    Anything in the collection that isn't a value (a lattice, a light, an empty) is left alone.
  - a value named "None" needs nothing (a "None" object is fine too).
A value with a "material" puts all the faces of its object on that material (adding the slot if it isn't
there): "Short hair, blue" is the object "original" in "glow blue hair black". A trait with "on" does that
to an object that's always there instead: Outfit "on" female_generic (the body), Glow "on" high-poly (the eyes).
The older names still work: a collection or material "Trait/Value" anywhere, a World "Room/Dusk".

Run it from a terminal, not the Blender UI (from the maze-shooter folder):
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --check
      lists what each trait value is in the scene and what's missing, and stops
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --rows 0-9 --preview
      renders rows 0 to 9 small and fast, to check combinations
  blender ham_pfp.blend --background --python design/pfp/render_ham.py --
      renders all 1,024 to design/pfp/renders/0000.png ... 1023.png at the scene's own settings

It skips stills that already exist, so a stopped render picks up where it left off (--force redoes them).
It never saves the .blend. Options: --rows 0-99 or --rows 5,17,300   --out <folder>   --preview   --force   --check
         --samples 512  caps Cycles samples (noise threshold 0.02): ~58 s a still on an RTX 4070 laptop, looks the
                   same as 4096 (~90 s). It also renders on the NVIDIA card alone (OptiX), not with the Intel GPU.
         --anyway  renders even with values still missing (they just don't show), for tests while you build
"""
import json
import os
import re
import sys

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
NONE = {"none", "nothing"}
SHAPED = ("MESH", "CURVE", "SURFACE", "META", "FONT", "CURVES")


def norm(s, trait=""):
    """'face-band-aid' -> 'bandaid', 'K-7' -> 'k7': lower case, letters and digits only, trait name in front dropped."""
    n = re.sub(r"[^a-z0-9]", "", s.lower())
    t = re.sub(r"[^a-z0-9]", "", trait.lower())
    return n[len(t):] if t and n.startswith(t) and len(n) > len(t) else n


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
    opts = {"rows": None, "out": os.path.join(HERE, "renders"), "preview": False, "force": False, "check": False, "anyway": False, "samples": None}
    i = 0
    while i < len(argv):
        a = argv[i]
        if a in ("--preview", "--force", "--check", "--anyway"):
            opts[a[2:]] = True
        elif a in ("--rows", "--out", "--samples"):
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
    # Perk is the polaroid casing, drawn after the render by frame.py, not in Blender
    slots = [s for s in traits["slots"] if s.get("visual", True) and s.get("stage") != "frame"]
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
        home = bpy.data.collections.get(s.get("collection", t)) or bpy.data.collections.get(t)
        if not home:
            continue
        homes[t] = home
        want = {}                          # several values can share one object ("original" in four colours)
        for v in s["values"]:
            want.setdefault(norm(v.get("blender", v["name"]), t), []).append(v["name"])
        for ch in home.children:
            for v in want.get(norm(ch.name, t), []):
                shown[t].setdefault(v, []).append(ch)
        hits = {o: want[norm(o.name, t)] for o in home.objects if norm(o.name, t) in want}
        for o, vs in hits.items():
            p = o.parent
            while p and p not in hits:
                p = p.parent
            if not p:                      # a value under another value goes with it (under a lattice, it's its own)
                for v in vs:
                    shown[t].setdefault(v, []).append(o)

    # materials: which faces get which material. "on": objects that are always there (body, eyes);
    # otherwise the value's own objects
    paint = {}                             # trait -> value -> material name
    on = {}                                # trait -> [objects]
    for s in slots:
        t = s["trait"]
        paint[t] = {v["name"]: v["material"] for v in s["values"] if v.get("material")}
        if s.get("on"):
            on[t] = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith(s["on"])]
    faces0 = {o.name: None for os_ in on.values() for o in os_}
    for os_ in on.values():
        for o in os_:
            f = [0] * len(o.data.polygons)
            o.data.polygons.foreach_get("material_index", f)
            faces0[o.name] = f

    def put(o, matname):
        """all of o's faces on matname (a slot is added if it has none)"""
        names_ = [sl.material.name if sl.material else None for sl in o.material_slots]
        if matname not in names_:
            o.data.materials.append(bpy.data.materials[matname])
            names_.append(matname)
        o.data.polygons.foreach_set("material_index", [names_.index(matname)] * len(o.data.polygons))
        o.data.update()

    missing, untargeted, gaps = [], [], []
    for s in slots:
        t = s["trait"]
        if s.get("on") and not on.get(t):
            gaps.append(f'{t}: no object named {s["on"]}...')
        for v, mn in paint[t].items():
            if mn not in bpy.data.materials:
                gaps.append(f"{t}/{v}: no material named {mn}")
    for s in slots:
        t = s["trait"]
        for v in s["values"]:
            n = v["name"]
            if norm(n) in NONE:
                continue
            if t in on and n in paint[t]:
                continue                   # a material on the body or eyes
            if n not in shown[t] and n not in cols[t] and n not in mats[t] and n not in worlds[t]:
                missing.append(f"{t}/{n}")
        if mats[t] and not targets[t] and not any(x[2] == t for x in tagged):
            untargeted.append(t)

    if opts["check"]:
        for s in slots:
            t = s["trait"]
            where = f'collection "{homes[t].name}"' if t in homes else "no collection"
            print(f"HAM: {t} ({where}): " + ", ".join(f"{v} = {', '.join(x.name for x in xs)}" for v, xs in shown[t].items()))
            if t in on:
                print(f"HAM: {t} paints {', '.join(o.name for o in on[t])}: " + ", ".join(f"{v} = {m}" for v, m in paint[t].items()))
            if t in homes:
                lc = layer_of(bpy.context.view_layer.layer_collection, homes[t])
                if lc and lc.exclude:
                    print(f'HAM: (collection "{homes[t].name}" is unticked in the outliner; the render ticks it back on)')
    if gaps:
        missing += gaps
    if missing or untargeted or opts["check"]:
        print("HAM: nothing in the scene for:" if missing else "HAM: every trait value has something in the scene.")
        for m in missing:
            print("   ", m)
        for t in untargeted:
            print(f"HAM: there are {t}/... materials but none is on an object yet: put one {t}/... material on the slot it should swap")
        if (missing or untargeted) and not opts["check"] and not opts["anyway"]:
            print("HAM: fix these before rendering (or add --anyway to test-render without them).")
        if opts["check"] or not opts["anyway"]:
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
    if opts["samples"] and scene.render.engine == "CYCLES":
        scene.cycles.samples = int(opts["samples"])
        scene.cycles.adaptive_threshold = max(scene.cycles.adaptive_threshold, 0.02)
        prefs = bpy.context.preferences.addons["cycles"].preferences
        prefs.compute_device_type = "OPTIX"
        prefs.refresh_devices()
        for d in prefs.devices:
            d.use = d.type == "OPTIX"
        scene.cycles.device = "GPU"
    scene.render.image_settings.file_format = "PNG"
    os.makedirs(opts["out"], exist_ok=True)

    # pieces that would pass through each other: when the first is worn, move the second out of the way.
    # The wide paisley brim comes down to z ~8.0 right over both guns on her back (K-7 top 8.48, Blinker 8.6),
    # and turning the hat doesn't help (the brim is level all round), so the gun drops just under the brim.
    NUDGE = [("Hair", "Paisley hat", "Back", {"K-7": (0.0, 0.0, -0.55), "Blinker": (0.0, 0.0, -0.65)})]
    home_loc = {}
    for _, _, t2, _ in NUDGE:
        for things in shown.get(t2, {}).values():
            for x in things:
                if not isinstance(x, bpy.types.Collection):
                    home_loc[x.name] = x.location.copy()

    todo = row_list(opts["rows"], len(rows))
    for n, r in enumerate(todo, 1):
        path = os.path.join(opts["out"], f"{r:04d}.png")
        if os.path.exists(path) and not opts["force"]:
            continue
        chosen = rows[r]["traits"]
        for t in names:
            pick = chosen[t]
            keep = set(shown[t].get(pick, []))   # values can share an object (one hair in four colours)
            for things in shown[t].values():
                for x in things:
                    off = x not in keep
                    if isinstance(x, bpy.types.Collection):
                        x.hide_render = x.hide_viewport = off
                    else:
                        for o in [x, *x.children_recursive]:
                            o.hide_render = off
            for value, col in cols[t].items():
                col.hide_render = col.hide_viewport = value != pick
            mn = paint[t].get(pick)
            if t in on:
                for o in on[t]:
                    if mn:
                        put(o, mn)
                    else:
                        o.data.polygons.foreach_set("material_index", faces0[o.name])
                        o.data.update()
            elif mn:
                for x in shown[t].get(pick, []):
                    objs = x.all_objects if isinstance(x, bpy.types.Collection) else [x]
                    for o in objs:
                        if o.type == "MESH":
                            put(o, mn)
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
        for name, loc in home_loc.items():
            bpy.data.objects[name].location = loc
        for t1, prefix, t2, by in NUDGE:
            d = by.get(chosen.get(t2))
            if d and chosen.get(t1, "").startswith(prefix):
                for x in shown[t2].get(chosen[t2], []):
                    if x.name in home_loc:
                        x.location = home_loc[x.name] + Vector(d)
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        print(f"HAM: {n}/{len(todo)}  row {r:04d}  " + ", ".join(f"{k} {v}" for k, v in chosen.items()))


main()
