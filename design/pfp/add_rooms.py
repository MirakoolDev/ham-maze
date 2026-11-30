"""HAM PFP: adds five rooms to the Room collection: White, Black, Maze, Maze bend and Maze low.

In Blender: Scripting tab > Open > design/pfp/add_rooms.py > Run Script. Then save.
Safe to run again: it only adds what's missing, and it doesn't touch the five rooms you made.

  White  a copy of your room backdrop in plain studio white (lit a little from within, so it reads white, not grey)
  Black  the same backdrop in plain black: only her rim light shows
  Maze   a sub-collection: a corridor of the game's concrete walls (blue, the far walls pink) running away
         behind her, the orange monolith at the end and the game's pale sky over it, like a frame from a run.
         Everything is in the "Maze" collection inside "Room", so it shows and hides as one room.
  Maze bend  shorter walls; the corridor turns right behind her, a pink wall closing the left, the monolith round the bend
  Maze low   low walls, half her height, staggered like a hedge maze, lots of sky, the monolith far off
             (each is its own collection inside "Room", like Maze)
The concrete is the game's own texture (assets/concrete_albedo.jpg), packed into the .blend.
"""
import os

import bpy

def _concrete_path():
    """the game's concrete texture, found from wherever this script was opened."""
    tries = []
    for t in bpy.data.texts:
        if t.filepath and "add_rooms" in t.name:
            tries.append(os.path.dirname(bpy.path.abspath(t.filepath)))
    try:
        tries.append(os.path.dirname(os.path.abspath(__file__)))
    except NameError:
        pass
    tries.append(os.path.expanduser(os.path.join("~", "Desktop", "experiments", "maze-shooter", "design", "pfp")))
    for here in tries:
        p = os.path.normpath(os.path.join(here, "..", "..", "assets", "concrete_albedo.jpg"))
        if os.path.exists(p):
            return p
    return None


CONCRETE = _concrete_path()


def lin(hexc):
    out = []
    for i in (1, 3, 5):
        c = int(hexc[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


def flat(name, hexc, glow=0.0, rough=0.6):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = lin(hexc)
    b.inputs["Roughness"].default_value = rough
    if glow:
        b.inputs["Emission Color"].default_value = lin(hexc)
        b.inputs["Emission Strength"].default_value = glow
    return m


def concrete(name, hexc, glow):
    """the game's concrete, tinted, lit a little from within so the far walls keep their pastel."""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get("Principled BSDF")
    b.inputs["Roughness"].default_value = 0.85
    tc = nt.nodes.new("ShaderNodeTexCoord"); tc.location = (-1000, 0)
    mp = nt.nodes.new("ShaderNodeMapping"); mp.location = (-800, 0)
    mp.inputs["Scale"].default_value = (0.08, 0.08, 0.08)
    tex = nt.nodes.new("ShaderNodeTexImage"); tex.location = (-600, 0)
    tex.projection = "BOX"
    tex.projection_blend = 0.3
    tex.image = concrete_image()
    mix = nt.nodes.new("ShaderNodeMix"); mix.location = (-300, 0)
    mix.data_type = "RGBA"
    mix.blend_type = "MULTIPLY"
    mix.inputs["Factor"].default_value = 0.55
    mix.inputs["A"].default_value = lin(hexc)
    nt.links.new(tc.outputs["Object"], mp.inputs["Vector"])
    nt.links.new(mp.outputs["Vector"], tex.inputs["Vector"])
    nt.links.new(tex.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], b.inputs["Base Color"])
    nt.links.new(mix.outputs["Result"], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = glow
    return m


def concrete_image():
    img = bpy.data.images.get("concrete_albedo.jpg")
    if img is None and CONCRETE:
        img = bpy.data.images.load(CONCRETE)
        img.pack()
    return img


def fix_concrete():
    """maze materials from an earlier run that couldn't find the texture get it now."""
    fixed = 0
    for name in ("maze wall blue", "maze wall pink", "maze floor"):
        m = bpy.data.materials.get(name)
        if not m or not m.node_tree:
            continue
        for n in m.node_tree.nodes:
            if n.type == "TEX_IMAGE" and n.image is None:
                n.image = concrete_image()
                fixed += n.image is not None
    return fixed


def sky(name):
    """the backdrop's own shape, with the game's sky: pale blue up top, near white at the horizon."""
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes.get("Principled BSDF")
    tc = nt.nodes.new("ShaderNodeTexCoord"); tc.location = (-900, 0)
    sep = nt.nodes.new("ShaderNodeSeparateXYZ"); sep.location = (-700, 0)
    ramp = nt.nodes.new("ShaderNodeValToRGB"); ramp.location = (-500, 0)
    e = ramp.color_ramp.elements
    e[0].position, e[0].color = 0.0, lin("#eef0f5")
    e[1].position, e[1].color = 0.75, lin("#a9c0e2")
    nt.links.new(tc.outputs["Generated"], sep.inputs["Vector"])
    nt.links.new(sep.outputs["Z"], ramp.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], b.inputs["Base Color"])
    nt.links.new(ramp.outputs["Color"], b.inputs["Emission Color"])
    b.inputs["Emission Strength"].default_value = 0.9
    return m


def backdrop_copy(name, mat, into):
    if bpy.data.objects.get(name):
        return bpy.data.objects[name]
    src = bpy.data.objects.get("Red Room") or next(o for o in bpy.data.collections["Room"].objects if o.type == "MESH")
    o = src.copy()
    o.data = src.data.copy()
    o.name = name
    o.data.materials.clear()
    o.data.materials.append(mat)
    into.objects.link(o)
    return o


def box(name, mat, into, x0, x1, y0, y1, z0, z1):
    if bpy.data.objects.get(name):
        return
    me = bpy.data.meshes.new(name)
    v = [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    me.from_pydata(v, [], f)
    me.materials.append(mat)
    o = bpy.data.objects.new(name, me)
    into.objects.link(o)


def main():
    room = bpy.data.collections["Room"]
    added = []
    if not bpy.data.objects.get("White"):
        backdrop_copy("White", flat("room white", "#f6f5f2", glow=1.0, rough=0.9), room); added.append("White")
    if not bpy.data.objects.get("Black"):
        backdrop_copy("Black", flat("room black", "#0b0a0d", rough=0.95), room); added.append("Black")
    blue, pink = concrete("maze wall blue", "#9fb3d6", 0.35), concrete("maze wall pink", "#d29aae", 0.35)
    floor = concrete("maze floor", "#dcd8de", 0.3)
    mono = flat("maze monolith", "#ff6a2a", glow=6.0, rough=0.4)
    # she stands at x -20.5 looking at the camera (x -23.9); every maze runs away behind her, along +x.
    # The camera's right is -y.
    maze = bpy.data.collections.get("Maze")
    if not maze:
        maze = bpy.data.collections.new("Maze")
        room.children.link(maze)
        added.append("Maze")
        backdrop_copy("maze sky", sky("maze sky"), maze)
        box("maze floor", floor, maze, -19, 19, -12, 12, -0.6, 0.0)
        box("maze wall left", blue, maze, -14, 12, -12, -2.6, 0.0, 15.0)
        box("maze wall right", blue, maze, -14, 6, 2.6, 12, 0.0, 15.0)
        box("maze wall right far", pink, maze, 9, 12, 2.6, 9, 0.0, 12.0)
        box("maze wall end", pink, maze, 15, 17, -12, 12, 0.0, 11.0)
        box("maze monolith", mono, maze, 12.6, 14.4, -1.6, 0.2, 0.0, 40.0)
    bend = bpy.data.collections.get("Maze bend")
    if not bend:
        bend = bpy.data.collections.new("Maze bend")
        room.children.link(bend)
        added.append("Maze bend")
        backdrop_copy("maze bend sky", sky("maze sky"), bend)
        box("maze bend floor", floor, bend, -19, 19, -12, 12, -0.6, 0.0)
        box("maze bend wall left", blue, bend, -14, 4, -12, -2.2, 0.0, 9.0)
        box("maze bend wall right", blue, bend, -14, -1, 2.2, 12, 0.0, 9.0)
        box("maze bend wall turn", pink, bend, 4, 6, -12, 0.5, 0.0, 9.0)
        box("maze bend wall far", blue, bend, 3, 14, 7, 9, 0.0, 9.0)
        box("maze bend wall end", pink, bend, 15, 17, -12, 12, 0.0, 7.0)
        box("maze bend monolith", mono, bend, 9.5, 11.0, 2.8, 4.3, 0.0, 30.0)
    low = bpy.data.collections.get("Maze low")
    if not low:
        low = bpy.data.collections.new("Maze low")
        room.children.link(low)
        added.append("Maze low")
        backdrop_copy("maze low sky", sky("maze sky"), low)
        box("maze low floor", floor, low, -19, 19, -12, 12, -0.6, 0.0)
        box("maze low wall 1", pink, low, -12, -9, -12, -2.5, 0.0, 4.5)
        box("maze low wall 2", blue, low, -6, -3, 1.5, 12, 0.0, 4.5)
        box("maze low wall 3", blue, low, 0, 3, -12, -0.5, 0.0, 4.5)
        box("maze low wall 4", pink, low, 6, 9, 2.5, 12, 0.0, 4.5)
        box("maze low wall 5", blue, low, 10, 12, -12, -3, 0.0, 4.5)
        box("maze low wall end", pink, low, 15, 17, -12, 12, 0.0, 4.0)
        box("maze low monolith", mono, low, 13.2, 14.4, -5.5, -4.3, 0.0, 24.0)
    print("HAM: rooms added:", ", ".join(added) or "nothing, all there")
    if fix_concrete():
        print("HAM: gave the maze walls their concrete texture")
    if not CONCRETE:
        print("HAM: couldn't find assets/concrete_albedo.jpg; open this script from the maze-shooter folder and run it again")


main()
