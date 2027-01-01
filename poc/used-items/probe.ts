// `scriptevent probe:used` tries every action with every item and reports the events that BDS sends (#2054).
import { system } from "@minecraft/server";
import { bedrockActor, gameRules, overworld, type BedrockTrial } from "./bedrock-act.ts";

/** Bedrock item IDs without the namespace. */
export interface ProbeTrial extends BedrockTrial { tried: string[] }
export interface Row { trial: string; id: string; events: string; error?: string }
declare const TRIALS: ProbeTrial[];

/** One player tries its share of each trial in its own area. */
async function work(index: number, count: number): Promise<void> {
  const {act} = await bedrockActor("Used" + index, {x: (index % 8) * 10 + 5, z: Math.floor(index / 8) * 10 + 5});
  for (const trial of TRIALS) for (const [at, id] of trial.tried.entries()) {
    if (at % count !== index) continue;
    let row: Row;
    try { row = {trial: trial.name, id, events: await act(id, trial)}; } catch (e) { row = {trial: trial.name, id, events: "", error: String(e)}; }
    console.log("USED_ROW " + JSON.stringify(row));
  }
}

system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "probe:used") return;
  const count = 48;
  void (async () => {
    while (!Array.from({length: 6 * 4}, (_, i) => overworld().isChunkLoaded({x: (i % 6) * 16, y: -60, z: Math.floor(i / 6) * 16})).every(Boolean)) await system.waitTicks(1);
    for (const rule of gameRules) overworld().runCommand("gamerule " + rule);
    await Promise.all(Array.from({length: count}, (_, i) => work(i, count)));
    console.log("USED_DONE");
  })().catch(e => console.log("USED_FAILED " + e + e.stack));
});
