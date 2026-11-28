// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {HamScoreArt} from "../src/HamScoreArt.sol";

/// Deploys the Score renderer on Robinhood Chain, beside the game. It does not lock it: check the
/// art on a marketplace first, then call HamRobinhood.setScoreArt(art) and lockScoreArt() yourself.
/// (The Power-Ups and the PFP are Ethereum assets: script/DeployEthereum.s.sol.)
///
/// forge script script/DeployArt.s.sol --rpc-url robinhood --broadcast --account <keystore>
contract DeployArt is Script {
    function run() external returns (HamScoreArt art) {
        vm.startBroadcast();
        art = new HamScoreArt();
        vm.stopBroadcast();
        console2.log("HamScoreArt", address(art));
        console2.log("Next: HamRobinhood.setScoreArt(art) from its owner");
    }
}
