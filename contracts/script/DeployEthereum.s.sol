// SPDX-License-Identifier: MIT
pragma solidity 0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {HamPowerUps} from "../src/HamPowerUps.sol";
import {HamPfp} from "../src/HamPfp.sol";

/// Deploys HAM's Ethereum assets: the Power-Up packs (lineup and art uploaded, nothing locked) and,
/// if HAM_PFP_TRAITS_HASH is set, the 1,024-piece PFP with its public mint (closed until setMint opens it).
/// The game itself is on Robinhood Chain (script/DeployRobinhood.s.sol); the referee reads both.
///
/// forge script script/DeployEthereum.s.sol --rpc-url mainnet --broadcast --account <keystore>
/// Env: HAM_OWNER (must be the broadcasting account, so it can add kinds), HAM_KEEPER (the referee's
/// keeper that posts Robinhood runs to the Power-Ups), optional HAM_PFP_TRAITS_HASH (keccak256 of the
/// 8,192-byte trait table), HAM_PFP_PLACEHOLDER (pre-reveal URI), HAM_PFP_NAME / HAM_PFP_SYMBOL,
/// HAM_PFP_PRICE_WEI (about $2 in ETH on the day), HAM_PFP_MAX_PER_WALLET (default 10).
///
/// Afterwards: check the art, then HamPowerUps.lock() (opens sales). For the PFP: uploadTraits in
/// parts, setMint(price, cap, true) to open; once sold out (or endMint), requestReveal(), wait 5
/// blocks, reveal(); then withdraw the mint money.
contract DeployEthereum is Script {
    function run() external returns (HamPowerUps pu, HamPfp pfp) {
        address owner = vm.envAddress("HAM_OWNER");
        address keeper = vm.envAddress("HAM_KEEPER");
        bytes32 traitsHash = vm.envOr("HAM_PFP_TRAITS_HASH", bytes32(0));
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
        if (traitsHash != bytes32(0)) {
            pfp = new HamPfp(
                vm.envOr("HAM_PFP_NAME", string("HAM")),
                vm.envOr("HAM_PFP_SYMBOL", string("HAM")),
                owner,
                traitsHash,
                vm.envOr("HAM_PFP_PLACEHOLDER", string("")),
                vm.envUint("HAM_PFP_PRICE_WEI"),
                vm.envOr("HAM_PFP_MAX_PER_WALLET", uint256(10))
            );
        }
        vm.stopBroadcast();
        console2.log("HamPowerUps", address(pu));
        console2.log("HamPfp", address(pfp));
    }
}
