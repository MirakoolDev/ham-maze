"""HAM PFP: trims the ends of the lash cards that run past the outer corner of each eye. Those ends sit on
the temple, apart from the lid, so the lash line looks like it stops and starts again.
Runs in memory before render_ham.py and never saves the .blend:
  blender <file>.blend --background --python design/pfp/trim_lashes.py --python design/pfp/render_ham.py -- ...
LASH_CUT (default 0.022) is how far from the eyeball a lash face may sit before it goes."""
import bpy, bmesh, os
from mathutils.bvhtree import BVHTree
dg = bpy.context.evaluated_depsgraph_get()
lash = bpy.data.objects["eyelashes02.obj.001"]
eye = bpy.data.objects["high-poly.obj.001"]
em = eye.evaluated_get(dg).to_mesh()
bvh = BVHTree.FromPolygons([eye.matrix_world @ v.co for v in em.vertices], [tuple(p.vertices) for p in em.polygons])
le = lash.evaluated_get(dg).to_mesh()
d = [bvh.find_nearest(lash.matrix_world @ v.co)[3] for v in le.vertices]
cut = float(os.environ.get("LASH_CUT", "0.022"))
s = sorted(d)
print("lash_fix: dist to eyeball p50 %.3f p75 %.3f p90 %.3f max %.3f" % (s[len(s)//2], s[int(len(s)*.75)], s[int(len(s)*.9)], s[-1]))
if cut:
    bm = bmesh.new(); bm.from_mesh(lash.data); bm.faces.ensure_lookup_table()
    kill = [f for f in bm.faces if min(d[v.index] for v in f.verts) > cut]
    bmesh.ops.delete(bm, geom=kill, context="FACES")
    bm.to_mesh(lash.data); lash.data.update()
    print("lash_fix: removed", len(kill), "of", len(le.polygons), "lash faces beyond", cut)
