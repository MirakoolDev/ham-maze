# HAM PFP: 1,024 polaroids

The PFP is 1,024 Blender stills of the runner, chest-up portraits framed as polaroids, on Ethereum (contract: `contracts/src/HamPfp.sol`).
You render; the scripts here handle the traits, the on-chain table and the metadata.

## The files

| File | What it is | Who edits it |
|---|---|---|
| `traits.json` | The trait list: 8 traits, their values, and how common each is (`weight`) | You (with me) |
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
| 7 | Perk | frame finish (material) + a stamp on the bottom strip (collections) | point boost |

Every PFP also gives one free run a day. Her pose and the camera never change, so anything fitted to her once fits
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
3. **Set up the .blend.** One scene. For each trait value, named `Trait/Value` exactly as in `traits.json`:
   - things you show or hide (meshes, lights, stickers) go in a **collection** of that name: `Back/K-7`, `Face/Band-aid`;
   - looks go in a **material** of that name: `Outfit/Pearl`, `Hair/Pink`, `Room/Dusk`. Put any one of a trait's
     materials on the slot it belongs to (`Outfit/Blue glow` on her body slot, `Hair/Black` on the hair slot, `Glow/Cyan`
     on the eyes slot, all on the same mesh is fine), and the script swaps just that slot to each render's pick.
     For the backdrop and the frame, you can instead name the object `Room` / `Perk` and it takes the trait's material
     (for `Perk`, None then puts the frame's own plain material back);
   - a value can have both (`Glow/Pink`: a collection of pink rim lights and a pink eye material). `None` needs nothing.
   - **Blender deletes unused materials when you save.** Click the shield ("fake user") on every trait material that
     isn't on an object right now, or it'll be gone next time you open the file.

   Check it:

   ```
   blender ham_pfp.blend --background --python design/pfp/render_ham.py -- --check
   ```
4. **Test a few:** `... render_ham.py -- --rows 0-9 --preview` (small, fast). Then render everything:
   `... render_ham.py --`. A stopped render picks up where it left off.
5. **Lock it in.** Once you're happy, `out/rows.json` must not change. Its `hash` (also in `summary.txt`) goes into the
   contract at deploy as `HAM_PFP_TRAITS_HASH`. Upload the renders folder to IPFS.
6. **After the launch and reveal**, read `offset` from the contract on Etherscan, then:

   ```
   node design/pfp/generate.mjs metadata --offset <offset> --image ipfs://<renders CID>/
   ```

   Upload `out/metadata/` and set the contract's base URI to `ipfs://<metadata CID>/`.

**Don't print a number on the polaroid.** Stills are numbered by row, and which token gets which row is only decided
at reveal, so polaroid 0042 won't be token #42.
