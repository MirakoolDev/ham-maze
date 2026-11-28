"""HAM PFP: renders the polaroids in Blender, one still per row of out/rows.json.

Scene setup (one .blend for the whole collection):
  - Every trait value is a collection named "Trait/Value", exactly as in traits.json, e.g. "Room/Dusk",
    "Skin/Pearl", "Held/Marker", "Film/Light leak". It can sit anywhere in the outliner.
  - A value named "None" or "Nothing" needs no collection: nothing from that trait shows. A trait marked
    "visual": false in traits.json (the Perk) isn't drawn and needs none at all.
  - Optional: a World named "Room/Dusk" (etc.) is switched in with that Room, for the background light.
  - Optional: a material named "Film/Faded" (etc.) is put on the object named "PhotoFilm", for the print's look.
  - Everything that's always there (the polaroid frame, the runner's body, camera, lights) stays outside
    those collections and is never touched.

Run it from a terminal, not the Blender UI (from the maze-shooter folder):
  blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --check
      lists every trait value with no matching collection, and stops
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

    # every "Trait/Value" collection, by trait
    by_trait = {s["trait"]: {} for s in traits["slots"]}
    for col in bpy.data.collections:
        if "/" in col.name:
            trait, value = col.name.split("/", 1)
            if trait in by_trait:
                by_trait[trait][value] = col

    missing = [f'{s["trait"]}/{v["name"]}' for s in traits["slots"] if s.get("visual", True) for v in s["values"]
               if v["name"] not in NONE and v["name"] not in by_trait[s["trait"]]]
    if missing or opts["check"]:
        print("HAM: no collection for:" if missing else "HAM: every trait value has a collection.")
        for m in missing:
            print("   ", m)
        if missing and not opts["check"]:
            print("HAM: add these collections (or run with --check to list them) before rendering.")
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
    film_obj = bpy.data.objects.get("PhotoFilm")

    todo = row_list(opts["rows"], len(rows))
    for n, r in enumerate(todo, 1):
        path = os.path.join(opts["out"], f"{r:04d}.png")
        if os.path.exists(path) and not opts["force"]:
            continue
        chosen = rows[r]["traits"]
        for trait, cols in by_trait.items():
            for value, col in cols.items():
                col.hide_render = value != chosen[trait]
                col.hide_viewport = value != chosen[trait]
        world = bpy.data.worlds.get(f'Room/{chosen.get("Room", "")}')
        if world:
            scene.world = world
        mat = bpy.data.materials.get(f'Film/{chosen.get("Film", "")}')
        if film_obj and mat:
            film_obj.active_material = mat
        scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        print(f"HAM: {n}/{len(todo)}  row {r:04d}  " + ", ".join(f"{k} {v}" for k, v in chosen.items()))


main()
