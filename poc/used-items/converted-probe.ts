// Runs the steps of used-criteria.servers.test.ts in a converted world, beside the runtime (#2054).
import { system, world } from "@minecraft/server";
import { bedrockActor, gameRules, overworld, type BedrockTrial } from "./bedrock-act.ts";
// @ts-expect-error The runtime of the converted pack.
import * as main from "./main.js";

declare const STEPS: {id: string; trial: BedrockTrial}[];
declare const OBJECTIVES: string[];
declare const BOT: string;

system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "probe:used") return;
  void (async () => {
    while (!main.session || !overworld().isChunkLoaded({x: 14, y: -60, z: 14})) await system.waitTicks(1);
    for (const rule of gameRules) overworld().runCommand("gamerule " + rule);
    const {act, player} = await bedrockActor(BOT, {x: 8, z: 5});
    const {scores, storage} = main.session.state, added: Record<string, number>[] = [], events: string[] = [];
    const read = () => OBJECTIVES.map(name => scores.get(BOT, name) as number);
    for (const {id, trial} of STEPS) {
      const before = read();
      events.push(`${trial.name} ${id} ${await act(id, trial)}`);
      await system.waitTicks(4);
      added.push(Object.fromEntries(read().flatMap((value, i) => value === before[i] ? [] : [[OBJECTIVES[i]!, value - before[i]!]])));
    }
    const saved = main.restoreState({get: (key: string) => world.getDynamicProperty(key)}).scores;
    console.log("USED_EVENTS " + JSON.stringify({events}));
    console.log("USED_RESULT " + JSON.stringify({added, phases: storage.get("probe:seen").value.get("phases").value.map((tag: {value: string}) => tag.value),
      total: read(), projected: OBJECTIVES.map(name => world.scoreboard.getObjective(name)!.getScore(player)), persisted: OBJECTIVES.map(name => saved.get(BOT, name)), criteria: OBJECTIVES.map(name => saved.eventCriteria.get(name))}));
  })().catch(e => console.log("USED_FAILED " + e + e.stack));
});
