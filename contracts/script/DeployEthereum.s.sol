// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {HamPowerUps} from "../src/HamPowerUps.sol";

/// Deploys HAM's Power-Up packs on Ethereum (lineup and art uploaded, nothing locked). The PFP has its own
/// script (script/DeployPfp.s.sol), as it builds with SeaDrop's newer compiler. The game itself is on
/// Robinhood Chain (script/DeployRobinhood.s.sol); the referee reads both.
///
/// forge script script/DeployEthereum.s.sol --rpc-url mainnet --broadcast --account <keystore>
/// Env: HAM_OWNER (must be the broadcasting account, so it can add kinds), HAM_KEEPER (the referee's
/// keeper that posts Robinhood runs to the Power-Ups).
///
/// Afterwards: check the art, then HamPowerUps.lock() (opens sales).
contract DeployEthereum is Script {
    function run() external returns (HamPowerUps pu) {
        address owner = vm.envAddress("HAM_OWNER");
        address keeper = vm.envAddress("HAM_KEEPER");
        string[5] memory keys = ["marker", "frost", "pulse", "blinker", "snare"];
        string[5] memory names = ["Marker", "Freeze", "Pulse", "Blinker", "Snare"];
        string[5] memory rarity = ["COMMON", "RARE", "RARE", "EPIC", "EPIC"];
        uint32[5] memory caps = [uint32(4000), 2000, 2000, 1000, 1000];

        vm.startBroadcast();
        pu = new HamPowerUps(owner);
        pu.setGame(keeper, true);
        pu.setArt(0, bytes(vm.readFile("./art/pack.head.svg")), bytes(vm.readFile("./art/pack.tail.svg")));
        for (uint256 i; i < 5; ++i) {
            uint256 kind = pu.addKind(names[i], rarity[i], caps[i]);
            pu.setArt(
                kind,
                bytes(vm.readFile(string.concat("./art/", keys[i], ".head.svg"))),
                bytes(vm.readFile(string.concat("./art/", keys[i], ".tail.svg")))
            );
        }
        vm.stopBroadcast();
        console2.log("HamPowerUps", address(pu));
    }
}
