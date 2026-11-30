"""HAM PFP: renders the polaroids in Blender, one still per row of out/rows.json.

Scene setup (one .blend for the whole collection). For every trait value, "Trait/Value" exactly as in
traits.json, make whichever of these fits:
  - a collection named "Back/K-7", "Headwear/Cap", "Face/Band-aid", ... for things that are meshes or
    lights. Only the picked value's collection is shown; the others in that trait are hidden.
  - a material named "Outfit/Pearl", "Hair/Pink", "Glow/Cyan", "Room/Dusk", "Perk/+5% points", ... for
    things that are a look. Put any one of a trait's materials on the slot it belongs to (e.g. "Hair/Black"
    on the hair slot of her mesh, "Outfit/Blue glow" on the body slot): the script swaps that slot alone to
    each render's pick, so one mesh with several slots is fine. (Or name a whole object after the trait,
    "Room" or "Perk", and every slot on it takes the trait's material.)
  - a World named "Room/Dusk" (etc.) is switched in too, if you'd rather light the room with a World.
  A value can have both, e.g. a "Glow/Pink" collection of rim lights and a "Glow/Pink" eye material.
  A value named "None" needs nothing. Everything that's always there (camera, her body mesh, the base
  lights) stays outside the trait collections.

Run it from a terminal, not the Blender UI (from the maze-shooter folder):
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --check
      lists every trait value with nothing in the scene, and stops
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --rows 0-9 --preview
      renders rows 0 to 9 small and fast, to check combinations
  blender ham_pfp.blend --background --python design/pfp/render_ham.py --
      renders all 1,024 to design/pfp/renders/0000.png ... 1023.png at the scene's own settings

It skips stills that already exist, so a stopped render picks up where it left off (--force redoes them).
Options: --rows 0-99 or --rows 5,17,300   --out <folder>   --preview   --force   --check
"""
import json
import os
import sys

import bpy

HERE = os.path.dirname(os.path.abspath(__file__))
NONE = {"None", "Nothing"}


def by_name(blocks, traits):
    """{trait: {value: datablock}} for every datablock named "Trait/Value"."""
    out = {t: {} for t in traits}
    for b in blocks:
        if "/" in b.name:
            trait, value = b.name.split("/", 1)
            if trait in out:
                out[trait][value] = b
    return out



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

    names = [s["trait"] for s in traits["slots"] if s.get("visual", True)]
    cols = by_name(bpy.data.collections, names)
    mats = by_name(bpy.data.materials, names)
    worlds = by_name(bpy.data.worlds, names)
    # the objects that take each trait's material: named after it ("Hair", "Hair.001") or tagged ham = "Hair"
    targets = {t: [o for o in bpy.data.objects if o.type in ("MESH", "CURVE", "SURFACE", "META", "FONT")
                   and (o.name == t or o.name.startswith(t + ".") or o.get("ham") == t)] for t in names}

    # each target's own materials, put back when its trait's pick has no material (e.g. "None")
    original = {o.name: [slot.material for slot in o.material_slots] for ts in targets.values() for o in ts}
    # any material slot, on any object, that already holds a trait material ("Outfit/Pearl" on the body slot,
    # "Hair/Black" on the hair slot of the same mesh): that slot alone is swapped to the pick
    tagged = [(o, i, slot.material.name.split("/", 1)[0], slot.material) for o in bpy.data.objects
              for i, slot in enumerate(o.material_slots)
              if slot.material and "/" in slot.material.name and slot.material.name.split("/", 1)[0] in names
              and not any(o in ts for ts in targets.values())]

    missing, untargeted = [], []
    for s in traits["slots"]:
        t = s["trait"]
        if t not in names:
            continue
        for v in s["values"]:
            n = v["name"]
            if n not in NONE and n not in cols[t] and n not in mats[t] and n not in worlds[t]:
                missing.append(f"{t}/{n}")
        if mats[t] and not targets[t] and not any(x[2] == t for x in tagged):
            untargeted.append(t)
    if missing or untargeted or opts["check"]:
        print("HAM: nothing in the scene for:" if missing else "HAM: every trait value has something in the scene.")
        for m in missing:
            print("   ", m, "(add a collection or a material with this name)")
        for t in untargeted:
            print(f"HAM: there are {t}/... materials but none is on an object yet: put one {t}/... material on the slot it should swap")
        if (missing or untargeted) and not opts["check"]:
            print("HAM: fix these before rendering.")
        return

    scene = bpy.context.scene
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
            for value, col in cols[t].items():
                col.hide_render = col.hide_viewport = value != pick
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
