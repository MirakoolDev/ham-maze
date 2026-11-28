# HAM PFP: 1,024 polaroids

The PFP is 1,024 Blender stills of the runner, framed as polaroids, on Ethereum (contract: `contracts/src/HamPfp.sol`).
You render; the scripts here handle the traits, the on-chain table and the metadata.

## The files

| File | What it is | Who edits it |
|---|---|---|
| `traits.json` | The trait list: 8 traits, their values, and how common each is (`weight`) | You (with me) |
| `generate.mjs` | Picks every polaroid's traits, writes the on-chain table and later the metadata | Nobody, just run it |
| `render_ham.py` | Renders every polaroid in Blender from those picks | Nobody, just run it |
| `out/` | What `generate.mjs` writes: `rows.json`, `traits.bin`, `summary.txt`, `metadata/` | Generated |
| `renders/` | The stills, `0000.png` to `1023.png` | Generated |

The order of the 8 traits is fixed by the contract. Three of them matter to the game: **Skin** unlocks that lobby skin,
**Held** that gun's look, **Perk** a point boost. Every PFP also gives one free run a day. The rest are looks only.

## Steps

1. **Fill in `traits.json`.** Replace the TBD values, set the weights. A higher weight means more common. A value named
   `None` or `Nothing` means nothing from that trait shows. To keep two values apart, add them to `exclude`, e.g.
   `["Headwear:Hood", "Face:Mask"]`.
2. **Pick the traits:** `node design/pfp/generate.mjs traits --seed 1`. Read `out/summary.txt` to see how often each
   value came up. Change weights or the seed and run it again until it looks right.
3. **Set up the .blend.** One scene. Each trait value is a collection named `Trait/Value`, exactly as in `traits.json`
   (`Room/Dusk`, `Skin/Pearl`, `Held/Marker`, ...). The frame, the runner's body, camera and lights stay outside those
   collections. Optional: a World named `Room/Dusk` switches the background light with the room, and a material named
   `Film/Faded` goes on an object named `PhotoFilm` for the print's finish. Check it:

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
