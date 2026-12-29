import { system } from "@minecraft/server";
import type { ProbeConfigs, SkipAnswer } from "../../../bridge/src/probe-contract.ts";
import { probeHooks, session } from "../main.js";

// 何も変えない関数の行も動かすように戻すか（off）、飛ばすはずの行を動かして比べるか（check）、既定のまま件数だけを答える（skip）（#1593、#1881）。
declare const PROBE_CONFIG: ProbeConfigs["skip-lines"];
const {mode, mismatch, counts, request} = PROBE_CONFIG;

let reports = 0;
if (mode === "off") probeHooks.skips = false;
if (mode === "check") probeHooks.skips = {mode, report: message => { if (reports++ < 20) console.warn(mismatch + message); }};
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== request) return;
  const skips = session?.skips, answer: SkipAnswer = {on: !!skips, ...skips?.result()};
  console.warn(counts + JSON.stringify(answer));
});
