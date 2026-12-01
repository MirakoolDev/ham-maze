// SPDX-License-Identifier: MIT
pragma solidity 0.8.38;

import {Script, console2} from "forge-std/Script.sol";
import {HamPfp} from "../src/HamPfp.sol";

/// Deploys the HAM PFP on Ethereum, ready for an OpenSea drop.
///
/// forge script script/DeployPfp.s.sol --rpc-url mainnet --broadcast --account <keystore>
/// Env: HAM_PFP_TRAITS_HASH (keccak256 of the 12,288-byte trait table: node design/pfp/generate.mjs traits),
/// optional HAM_PFP_NAME / HAM_PFP_SYMBOL (default "Jordy in HAM" / "JORDY"), HAM_PFP_PLACEHOLDER (one pre-reveal JSON URI).
/// The broadcasting account owns it.
///
/// Afterwards:
///   1. uploadTraits in two parts (out/traits.bin bytes 0-6143, then 6144-12287).
///   2. OpenSea Studio: import the contract, set the price (about $2), the wallet cap, dates and the
///      payout address, and open the public drop. The money goes to that payout address.
///   3. Once sold out (or setMaxSupply(totalSupply()) to end it early): requestReveal(), wait 5 blocks,
///      reveal(), then generate.mjs metadata --offset <offset()> and setBaseURI("ipfs://<CID>/").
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
        if (bytes(placeholder).length != 0) pfp.setBaseURI(placeholder);
        vm.stopBroadcast();
        console2.log("HamPfp", address(pfp));
    }
}
