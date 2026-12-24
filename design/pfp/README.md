# HAM PFP: 1,024 polaroids

The PFP is 1,024 Blender stills of the runner, chest-up portraits framed as polaroids, on Ethereum (contract: `contracts/src/HamPfp.sol`).
You render; the scripts here handle the traits, the on-chain table and the metadata.

## The files

| File | What it is | Who edits it |
|---|---|---|
| `traits.json` | The trait list: up to 12 traits, their values, and how common each is (`weight`) | You (with me) |
| `generate.mjs` | Picks every polaroid's traits, writes the on-chain table and later the metadata | Nobody, just run it |
| `render_ham.py` | Renders every polaroid in Blender from those picks | Nobody, just run it |
| `out/` | What `generate.mjs` writes: `rows.json`, `traits.bin`, `summary.txt`, `metadata/` | Generated |
| `renders/` | The stills, `0000.png` to `1023.png` | Generated |

The order of the 8 traits is fixed by the contract:

| # | Trait | In Blender | In the game |
|---|---|---|---|
| 0 | Room | backdrop material (the site's two-colour gradients, colours in `traits.json`) | looks only |
| 1 | Outfit | her body material, one per lobby skin | unlocks that skin |
| 2 | Back | a rifle behind her (K-7, Blinker; models in `assets/guns/`), collections | unlocks that gun |
| 3 | Hair | hair material (Bald: a fully transparent material) | looks only |
| 4 | Headwear | meshes fitted once to her head, collections | looks only |
| 5 | Face | 2D stickers on planes in front of the face, collections | looks only |
| 6 | Glow | rim lights (collections) + eye material | looks only |
| 7 | Perk | the polaroid card and stamp, drawn after the render by `frame.py` | point boost |

Holding PFPs gives free runs per wallet, not per PFP: 1 a week with any PFP, plus 1 a day with a Home key (the Perk slot). Her pose and the camera never change, so anything fitted to her once fits
all 1,024. Assets to swap between us (stickers, stamps, models) go in `design/pfp/assets/`.

**Stickers and stamps** (`assets/face-*.png`, `assets/perk-*.png`, transparent, 2x) come from `node design/pfp/stickers.mjs`.
In Blender: File > Import > Images as Planes, set the plane's material to Emission or Unlit so lighting doesn't
grey it, put it just in front of her face (a sticker) or on the frame's bottom strip (a stamp), and move it into its
collection (`Face/Band-aid`, `Perk/+15% points`). For Blush strokes, duplicate and mirror the plane for the other cheek.
`face-shapes-2.png` and `face-shapes-3.png` are whole-face layouts drawn in her portrait's framing, kept off her eyes,
nose and mouth: one plane each, just in front of her face, scaled in camera view until the layout sits on her face.

## Steps

1. **Fill in `traits.json`.** Replace the TBD values, set the weights. A higher weight means more common. A value named
   `None` or `Nothing` means nothing from that trait shows. To keep two values apart, add them to `exclude`, e.g.
   `["Headwear:Hood", "Face:Mask"]`.
2. **Pick the traits:** `node design/pfp/generate.mjs traits --seed 1`. Read `out/summary.txt` to see how often each
   value came up. Change weights or the seed and run it again until it looks right.
3. **Set up the .blend.** Things that never change (her, the armature, the camera, the face lattice) go anywhere
   outside the trait collections. Each trait gets a collection with its name (`Room`, `Back`, `Hair`, `Headwear`, `Face`;
   another name works if `traits.json` gives it as `"collection"`). Inside it:
   - one object or sub-collection per value, named after it: `Bald`, `Cap`, `Clear Glasses`, `face-band-aid`. Case,
     dashes and the trait name in front don't matter. If the Blender name is different (`original` is Short hair),
     the value's `"blender"` in `traits.json` says so. Only the picked one shows; its child objects go with it.
   - anything else in there (a lattice, an empty) is left alone. Face stickers can all be children of one lattice.
   - colours are materials. A value with a `"material"` puts its object's faces on that material: Short hair in
     four colours is one object, `original`, in four materials. Outfit paints her body and Glow her eyes (`"on"`).
     `add_skins.py` adds the game's Pearl, Pink glass, Frost glass and Season 1 to her body (Scripting tab > Open >
     Run Script, then save).
   - `add_lashes.py` (run it the same way) cuts her lash cards into strands with a see-through material.
   - **Blender deletes unused materials when you save.** Click the shield ("fake user") on any material that
     isn't on an object right now.

   Check it:

   ```
   blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --check
   ```
4. **Test a few:** `... render_ham.py -- --rows 0-9 --preview` (small, fast; add `--anyway` while values are still
   missing). Then render everything: `... render_ham.py --`. A stopped render picks up where it left off.
   **Then the casing:** `python design/pfp/frame.py --sheet` puts every render in its polaroid in `framed/`. The Perk
   decides the card (bone, pearl, holographic) and the stamp; that's drawn here, not in Blender.
5. **Lock it in.** Once you're happy, `out/rows.json` must not change. Its `hash` (also in `summary.txt`) goes into the
   contract at deploy as `HAM_PFP_TRAITS_HASH`. Upload the `framed/` folder to IPFS.
6. **After the launch and reveal**, read `offset` from the contract on Etherscan, then:

   ```
   node design/pfp/generate.mjs metadata --offset <offset> --image ipfs://<framed CID>/
   ```

   Upload `out/metadata/` and set the contract's base URI to `ipfs://<metadata CID>/`.

**Don't print a number on the polaroid.** Stills are numbered by row, and which token gets which row is only decided
at reveal, so polaroid 0042 won't be token #42.
