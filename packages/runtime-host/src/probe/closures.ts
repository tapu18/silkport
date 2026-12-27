import { system } from "@minecraft/server";
import type { ProbeConfigs } from "../../../bridge/src/probe-contract.ts";
import { probeHooks, session } from "../main.js";
import { closureCounts } from "./closure-counts.ts";

// 関数の行をクロージャに組み立てる切り替え（#1627）を入れる。中身は製品のランタイムにあり、既定では使わない。
declare const PROBE_CONFIG: ProbeConfigs["closures"];
const {counts, request} = PROBE_CONFIG;

probeHooks.closures = true;
system.afterEvents.scriptEventReceive.subscribe(({id}) => { if (id === request) console.warn(counts + JSON.stringify(closureCounts(session?.state))); });
