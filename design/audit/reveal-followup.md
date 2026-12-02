# HAM: follow-up audit, HamPfp per-mint reveal

The final audit (on 878818e) came back clean. Since then one contract changed: `contracts/src/HamPfp.sol`.
The reveal used to wait for the whole mint to end and then shift every token by one random offset. Holders
need their traits while they play, during the mint, so each PFP is now revealed a few blocks after it is minted.
Nothing else changed (HamRobinhood, HamPoints, HamScoreArt, HamPowerUps, HamPassArt are as audited).
`forge test`: 160 pass, 19 of them in `test/HamPfp.t.sol`.

## How it works now

- The trait table (1,024 rows x 12 bytes) is uploaded and **sealed** (`sealTraits` checks it against
  `traitsHash`, fixed at deploy) before anything can mint: `_beforeTokenTransfers` refuses mints until then.
- Every mint call pushes a `Batch {first, count, drawBlock = block.number + 5}`.
- `reveal(max)` (anyone) walks batches in mint order. For each token `id` of a batch whose draw block has
  passed: `j = keccak(blockhash(drawBlock), id) % left`, where `left` is how many rows are still in the deck;
  the token gets the row in slot `j`, and the last slot moves into `j` (swap-remove, lazily initialised).
  So rows are dealt from a fixed deck: every row at most once, rarities exactly as in the table.
- If a batch's hash aged out (> 256 blocks), `reveal` gives that batch a new draw block 5 ahead and stops;
  later batches wait behind it, so order is kept.
- `tokenURI`: `placeholderURI` until revealed, then `baseURI + row + ".json"`.
- Removed: `requestReveal`, `revealBlock`, `revealed`, `offset`, `SupplyLocked`. Max supply can still be
  lowered to what was minted to end the mint early.

## Please look hard at

1. Can a minter, the owner, a SeaDrop minter or a reveal caller influence which row a token gets?
   (Choosing when to mint, choosing reveal `max` to split calls, calling during `onERC721Received`,
   letting a hash age out on purpose.)
2. Deck correctness: `_slot`, `_deck`, the swap-remove; can a row be dealt twice or skipped?
3. Batch bookkeeping: `nextBatch`, `revealedCount`, partially revealed batches, `drawBlockOf`, `revealable`.
4. The `_beforeTokenTransfers` override alongside SeaDrop's own (transfer validator) hook.

## Known points (our view)

- **Aged-out hash = re-draw.** Once a draw block has passed, anyone can compute that batch's rows before they
  are revealed. A holder who dislikes theirs gains a new draw only if nobody at all calls `reveal` for 256
  blocks. We run a reveal bot (`scripts/reveal-bot.mjs`, every ~2 blocks), and anyone who likes their own
  draw can reveal too, which reveals everything before it.
- **Block proposers.** The proposer of a draw block could withhold it to re-roll (losing the block reward);
  accepted for a ~$2 PFP. VRF would remove it at the cost of a subscription and a callback.
- **Deck is public.** The table is on chain before the mint, so anyone can see which rows are left. Minting
  later doesn't help: the draw still uses a future hash.
- **Gas.** ~56k per PFP revealed (paid by whoever calls `reveal`; our bot), one extra storage slot per mint call.
