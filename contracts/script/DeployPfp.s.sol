// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console2} from "forge-std/Script.sol";
import {HamPfp} from "../src/HamPfp.sol";

/// Deploys the HAM PFP on Ethereum, ready for an OpenSea drop.
///
/// forge script script/DeployPfp.s.sol --rpc-url mainnet --broadcast --account <keystore>
/// Env: HAM_PFP_TRAITS_HASH (keccak256 of the 12,288-byte trait table: node design/pfp/generate.mjs traits),
/// optional HAM_PFP_NAME / HAM_PFP_SYMBOL (default "Jordy in HAM" / "JORDY"), HAM_PFP_PLACEHOLDER (the
/// placeholder.json URI) and HAM_PFP_BASE ("ipfs://<metadata CID>/"), both from generate.mjs metadata.
/// The broadcasting account owns it.
///
/// Afterwards, before the drop opens:
///   1. uploadTraits in two parts (out/traits.bin bytes 0-6143, then 6144-12287), then sealTraits().
///      Nothing can mint until it is sealed.
///   2. OpenSea Studio: import the contract, set the price, the wallet cap, dates and the payout
///      address, and open the public drop. The money goes to that payout address.
///   3. Run the reveal bot (scripts/reveal-bot.mjs): each mint is revealed a few blocks later.
/// To end the mint early: setMaxSupply(totalSupply()).
contract DeployPfp is Script {
    address constant SEADROP = 0x00005EA00Ac477B1030CE78506496e8C2dE24bf5; // OpenSea's SeaDrop v1

    function run() external returns (HamPfp pfp) {
        address[] memory seaDrop = new address[](1);
        seaDrop[0] = SEADROP;
        vm.startBroadcast();
        pfp = new HamPfp(
            vm.envOr("HAM_PFP_NAME", string("Jordy in HAM")), vm.envOr("HAM_PFP_SYMBOL", string("JORDY")), seaDrop, vm.envBytes32("HAM_PFP_TRAITS_HASH")
        );
        string memory placeholder = vm.envOr("HAM_PFP_PLACEHOLDER", string(""));
        if (bytes(placeholder).length != 0) pfp.setPlaceholderURI(placeholder);
        string memory base = vm.envOr("HAM_PFP_BASE", string(""));
        if (bytes(base).length != 0) pfp.setBaseURI(base);
        vm.stopBroadcast();
        console2.log("HamPfp", address(pfp));
    }
}
