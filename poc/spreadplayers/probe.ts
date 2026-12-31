// `scriptevent probe:run` を受けて spreadplayers を BE で試す（#1941）。変換後のランタイムと同じく Script の runCommand で実行する。
import { system, world, type Entity } from "@minecraft/server";
import { groups, summarize, type At, type Case } from "./cases.ts";

const dim = () => world.getDimension("overworld");
const run = (command: string): number | string => {
  try { return dim().runCommand(command).successCount; } catch (e) { return String(e).replace(/^CommandError: (Error occurred with parsing command params: )?/, "").trim().slice(0, 160); }
};
const say = (key: string, value: unknown) => console.log(`SPREAD ${JSON.stringify({ key, value })}`);

function* probe(): Generator<void, void> {
  const pigs: Entity[] = [];
  for (let i = 0; i < 100; i++) {
    const pig = dim().spawnEntity("minecraft:pig", { x: 4.5, y: -60, z: 4.5 });
    pigs.push(pig);
  }
  for (const [group, cases] of Object.entries(groups) as [string, Case[]][]) {
    const out: Record<string, unknown> = {};
    for (const test of cases) {
      const [cx, cz] = test.center ?? ["32", "32"];
      for (const [y, java, bedrock] of test.layers ?? []) { const placed = run(`fill 12 ${y} 12 52 ${y} 52 ${bedrock ?? java}`); if (placed !== 1) say("fill failed", [test.key, placed]); }
      for (const pig of pigs) pig.removeTag("spread");
      const used = pigs.slice(0, test.pigs);
      for (const pig of used) pig.addTag("spread");
      const runs = Array.from({ length: test.repeat ?? 1 }, () => {
        for (const pig of used) pig.teleport({ x: 4.5, y: -60, z: 4.5 });
        const ok = run(`spreadplayers ${cx} ${cz} ${test.distance} ${test.range} @e[tag=spread]${test.under === undefined ? "" : ` ${test.under}`}`);
        return { ok, at: used.map(({ location: { x, y, z } }): At => [x, y, z]) };
      });
      out[test.key] = summarize(test, runs);
      for (const pig of used) pig.teleport({ x: 4.5, y: -60, z: 4.5 });
      if (test.layers) { run("fill 12 -60 12 52 -50 52 air"); run("fill 12 -61 12 52 -61 52 grass_block"); }
      yield;
    }
    say(group, out);
  }
  for (const pig of pigs) pig.removeTag("spread");
  pigs[0]!.addTag("spread");
  const far = run("spreadplayers 5000 5000 0 5 @e[tag=spread]");
  say("far", far);
  console.log("SPREAD_DONE");
}
system.afterEvents.scriptEventReceive.subscribe(({ id }) => { if (id === "probe:run") system.runJob(probe()); });
