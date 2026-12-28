import { system } from "@minecraft/server";
import type { ProbeConfigs } from "../../../bridge/src/probe-contract.ts";
import { probeHooks, session } from "../main.js";
import { closureCounts } from "./closure-counts.ts";

// 関数を解釈で動かすように戻すか（on: false）、既定のクロージャのまま件数だけを答える（#1627、#1718）。
declare const PROBE_CONFIG: ProbeConfigs["closures"];
const {on, counts, request} = PROBE_CONFIG;

if (!on) probeHooks.closures = false;
system.afterEvents.scriptEventReceive.subscribe(({id}) => { if (id === request) console.warn(counts + JSON.stringify(closureCounts(session?.state))); });
