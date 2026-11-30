"""HAM PFP: cuts her eyelashes into strands (they're MakeHuman cards made for a texture she doesn't have, so
they render as solid bands).

In Blender: Scripting tab > Open > design/pfp/add_lashes.py > Run Script. Then save.
Safe to run again. It:
  - works out, for every point of the lash cards, how far along the lid it is (lash_s, 0..1) and how far from
    the root to the tip (lash_t, 0 at the lid, 1 at the tip), and stores them on the mesh. These go with it
    through the armature, so the pose doesn't matter;
  - makes "lashes cutout": a copy of your "glow body lashes" (same glow) whose Alpha cuts the card into ~55
    tapering strands per lid, each its own length, thick at the lid;
  - puts it on the lashes. "glow body lashes" stays in the file (fake user) if you want it back.
Tweak in the material: "Strands" (how many per lid), "Thickness" and "Shortest" (the shortest lash, 0..1).
"""
import bpy
import bmesh
import mathutils
import mathutils.kdtree

SRC, NEW = "glow body lashes", "lashes cutout"


def find(prefix):
    return next((o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith(prefix)), None)


def coords(lashes, body):
    """lash_s along the lid and lash_t root (0) to tip (1), per vertex, from the shape of each card."""
    me = lashes.data
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.verts.ensure_lookup_table()
    uv = bm.loops.layers.uv.active
    # her skin around the eyes, in the lashes' space: a lash's root sits on the lid, its tip stands off it
    to_l = lashes.matrix_world.inverted() @ body.matrix_world
    lo_b = mathutils.Vector([min(v.co[i] for v in bm.verts) for i in range(3)]) - mathutils.Vector((0.05, 0.05, 0.05))
    hi_b = mathutils.Vector([max(v.co[i] for v in bm.verts) for i in range(3)]) + mathutils.Vector((0.05, 0.05, 0.05))
    near = [p for p in (to_l @ v.co for v in body.data.vertices) if all(lo_b[i] <= p[i] <= hi_b[i] for i in range(3))]
    skin = mathutils.kdtree.KDTree(max(1, len(near)))
    for i, p in enumerate(near):
        skin.insert(p, i)
    skin.balance()
    s = [0.0] * len(bm.verts)
    t = [0.0] * len(bm.verts)
    seen = set()
    for v0 in bm.verts:
        if v0.index in seen:
            continue
        stack, card = [v0], []
        while stack:                                   # one card = one connected piece
            x = stack.pop()
            if x.index in seen:
                continue
            seen.add(x.index)
            card.append(x)
            stack += [e.other_vert(x) for e in x.link_edges]
        u = {x.index: x.link_loops[0][uv].uv.x for x in card}   # U runs along the lid
        lo, hi = min(u.values()), max(u.values())
        d = {x.index: skin.find(x.co)[2] for x in card}       # root on the eyelid skin, tip away from it
        bins = {}
        for x in card:
            bins.setdefault(min(15, int((u[x.index] - lo) / max(1e-6, hi - lo) * 16)), []).append(x.index)
        for idx in bins.values():
            a, b = min(d[i] for i in idx), max(d[i] for i in idx)
            for i in idx:
                t[i] = (d[i] - a) / max(1e-6, b - a)
        for x in card:
            s[x.index] = (u[x.index] - lo) / max(1e-6, hi - lo)
    bm.free()
    for name, vals in (("lash_s", s), ("lash_t", t)):
        a = me.attributes.get(name) or me.attributes.new(name, "FLOAT", "POINT")
        a.data.foreach_set("value", vals)


def material():
    src = bpy.data.materials.get(SRC)
    m = bpy.data.materials.get(NEW)
    if m:
        return m
    m = src.copy() if src else bpy.data.materials.new(NEW)
    m.name = NEW
    m.use_nodes = True
    m.use_fake_user = True
    if src:
        src.use_fake_user = True
    nt = m.node_tree
    N, L = nt.nodes, nt.links
    bsdf = next(n for n in N if n.type == "BSDF_PRINCIPLED")

    def node(kind, x, y, **kw):
        n = N.new(kind)
        n.location = (x, y)
        for k, v in kw.items():
            setattr(n, k, v)
        return n

    def math(op, x, y, a=None, b=None, label=None):
        n = node("ShaderNodeMath", x, y, operation=op)
        for i, val in ((0, a), (1, b)):
            if isinstance(val, (int, float)):
                n.inputs[i].default_value = val
            elif val is not None:
                L.new(val, n.inputs[i])
        if label:
            n.label = label
        return n.outputs[0]

    def value(name, v, x, y):
        n = node("ShaderNodeValue", x, y)
        n.label = name
        n.outputs[0].default_value = v
        return n.outputs[0]

    X = -1900
    sa = node("ShaderNodeAttribute", X, 200, attribute_name="lash_s").outputs["Fac"]
    ta = node("ShaderNodeAttribute", X, -100, attribute_name="lash_t").outputs["Fac"]
    strands = value("Strands", 55.0, X, 400)
    thick = value("Thickness", 0.95, X, 500)
    short = value("Shortest", 0.65, X, 600)
    k = math("MULTIPLY", X + 200, 250, sa, strands)
    idx = math("FLOOR", X + 400, 300, k)
    frac = math("FRACT", X + 400, 200, k)
    rnd = node("ShaderNodeTexWhiteNoise", X + 600, 350, noise_dimensions="1D")
    L.new(idx, rnd.inputs["W"])
    # each strand's length: Shortest .. 1
    span = math("SUBTRACT", X + 800, 450, 1.0, short)
    ln = math("MULTIPLY_ADD", X + 1000, 400, rnd.outputs["Value"], span)
    L.new(short, ln.node.inputs[2])
    # half width, tapering to nothing at the strand's own tip
    rel = math("DIVIDE", X + 1000, 100, ta, ln)
    taper = math("SUBTRACT", X + 1200, 100, 1.0, rel)
    taper = math("MAXIMUM", X + 1400, 100, taper, 0.0)
    half = math("MULTIPLY", X + 1400, 250, taper, thick)
    half = math("MULTIPLY", X + 1600, 250, half, 0.5)
    off = math("SUBTRACT", X + 600, 150, frac, 0.5)
    off = math("ABSOLUTE", X + 800, 150, off)
    strand = math("LESS_THAN", X + 1800, 200, off, half, label="strand")
    lid = math("LESS_THAN", X + 1800, 0, ta, 0.08, label="lid line")
    alpha = math("MAXIMUM", X + 2000, 100, strand, lid, label="alpha")
    L.new(alpha, bsdf.inputs["Alpha"])
    return m


def main():
    lashes, body = find("eyelashes"), find("female_generic")
    if not lashes or not body:
        print("HAM: lashes or body not found (looking for objects named eyelashes... and female_generic...)")
        return
    coords(lashes, body)
    m = material()
    for slot in lashes.material_slots:
        if slot.material is None or slot.material.name == SRC:
            slot.material = m
    lashes.data.update()
    print("HAM: lashes cut into strands with", m.name)


main()
