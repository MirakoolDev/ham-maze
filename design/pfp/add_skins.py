"""HAM PFP: adds the game's body skins to the open .blend as materials, and puts them on her body as extra slots.

In Blender: Scripting tab > Open > design/pfp/add_skins.py > Run Script (the play button). Then save.
Safe to run again: it only adds what's missing. It doesn't change what her body shows now.

The skins, matching the game's lobby (src/runner.js LOOKS, src/lobby.js SKINS):
  Pearl        pale translucent body, white rim               (game: pearl)
  Pink glass   translucent pink body, pink rim                (game: pink)
  Frost glass  icy translucent body, cyan rim                 (game: frost)
  Season 1     your dark rim body, the rim shifting teal, lilac, orange up her body  (game: season)
Blue glow is your own "glow blue". The glass ones are built like your glow materials (a Layer Weight
rim into the emission) but on a see-through body, so the rim is much softer (strength 6, not 50).
"""
import bpy


def lin(hexc):
    """'#ff6fa3' -> linear RGBA, the way Blender stores colours."""
    out = []
    for i in (1, 3, 5):
        c = int(hexc[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (*out, 1.0)


def rim_material(name, base, stops, strength, blend=0.27, glass=None, holo=None):
    """Principled body + a Layer Weight (Facing) -> Color Ramp rim into the emission, like "glow body"."""
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_fake_user = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = lin(base)
    bsdf.inputs["Emission Strength"].default_value = strength
    if glass:
        bsdf.inputs["Metallic"].default_value = 0.0
        bsdf.inputs["Roughness"].default_value = 0.22
        bsdf.inputs["Transmission Weight"].default_value = glass["transmission"]
        bsdf.inputs["IOR"].default_value = 1.3
        bsdf.inputs["Coat Weight"].default_value = 1.0
        bsdf.inputs["Coat Roughness"].default_value = 0.12
        bsdf.inputs["Sheen Weight"].default_value = 0.25
        bsdf.inputs["Sheen Tint"].default_value = lin(glass["sheen"])
    else:
        bsdf.inputs["Metallic"].default_value = 0.8
        bsdf.inputs["Roughness"].default_value = 0.5
    lw = nt.nodes.new("ShaderNodeLayerWeight")
    lw.inputs["Blend"].default_value = blend
    lw.location = (-700, 0)
    ramp = nt.nodes.new("ShaderNodeValToRGB")
    ramp.location = (-450, 0)
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = stops[0][0], lin(stops[0][1])
    els[1].position, els[1].color = stops[-1][0], lin(stops[-1][1])
    for pos, col in stops[1:-1]:
        e = els.new(pos)
        e.color = lin(col)
    nt.links.new(lw.outputs["Facing"], ramp.inputs["Fac"])
    if not holo:
        nt.links.new(ramp.outputs["Color"], bsdf.inputs["Emission Color"])
        return m
    # holo: the rim is a white mask, coloured by a gradient running up her body (world height), so every
    # height of the outline is a different colour of the season's three
    geo = nt.nodes.new("ShaderNodeNewGeometry"); geo.location = (-1150, -300)
    xyz = nt.nodes.new("ShaderNodeSeparateXYZ"); xyz.location = (-950, -300)
    rng = nt.nodes.new("ShaderNodeMapRange"); rng.location = (-750, -300)   # world height, feet 0 to head 1
    lo, hi = holo_span()
    rng.inputs["From Min"].default_value, rng.inputs["From Max"].default_value = lo, hi
    band = nt.nodes.new("ShaderNodeValToRGB"); band.location = (-450, -300)
    be = band.color_ramp.elements
    be[0].position, be[0].color = holo[0][0], lin(holo[0][1])
    be[1].position, be[1].color = holo[-1][0], lin(holo[-1][1])
    for pos, col in holo[1:-1]:
        e = be.new(pos)
        e.color = lin(col)
    mix = nt.nodes.new("ShaderNodeMix"); mix.data_type = "RGBA"; mix.blend_type = "MULTIPLY"; mix.location = (-150, -150)
    mix.inputs["Factor"].default_value = 1.0
    nt.links.new(geo.outputs["Position"], xyz.inputs["Vector"])
    nt.links.new(xyz.outputs["Z"], rng.inputs["Value"])
    nt.links.new(rng.outputs["Result"], band.inputs["Fac"])
    nt.links.new(ramp.outputs["Color"], mix.inputs["A"])
    nt.links.new(band.outputs["Color"], mix.inputs["B"])
    nt.links.new(mix.outputs["Result"], bsdf.inputs["Emission Color"])
    return m


SKINS = {
    "Pearl": lambda n: rim_material(n, "#cfcadc", [(0.5, "#000000"), (1.0, "#e6efff")], 6, glass={"transmission": 0.55, "sheen": "#ffffff"}),
    "Pink glass": lambda n: rim_material(n, "#e8bccb", [(0.5, "#000000"), (1.0, "#ff6fa3")], 6, glass={"transmission": 0.55, "sheen": "#ffe6ee"}),
    "Frost glass": lambda n: rim_material(n, "#c9dcea", [(0.5, "#000000"), (1.0, "#5fd0ff")], 6, glass={"transmission": 0.75, "sheen": "#dff6ff"}),
    "Season 1": lambda n: rim_material(n, "#000000", [(0.44, "#000000"), (1.0, "#ffffff")], 14,
                                       holo=[(0.78, "#58b8b0"), (0.84, "#cdb0ff"), (0.89, "#ff9a5c"), (0.95, "#ff6f24")]),
}


def holo_span():
    """Her lowest and highest point in the world (metres), so the holo gradient runs feet to head."""
    import mathutils
    b = body()
    if not b:
        return 0.0, 1.8
    zs = [(b.matrix_world @ mathutils.Vector(c)).z for c in b.bound_box]
    return min(zs), max(zs)


def body():
    for o in bpy.data.objects:
        if o.type == "MESH" and o.name.startswith("female_generic"):
            return o
    return None


def main():
    b = body()
    added = []
    for name, make in SKINS.items():
        m = bpy.data.materials.get(name) or make(name)
        m.use_fake_user = True
        if b and name not in [s.material.name for s in b.material_slots if s.material]:
            b.data.materials.append(m)
            added.append(name)
    print("HAM: skins on", b.name if b else "(no female_generic body found)", "- added:", ", ".join(added) or "nothing, all there")


main()
