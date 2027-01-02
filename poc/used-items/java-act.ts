// The actions of trials.ts on a Java server, by a bare connection (#2054).
import { expect } from "vitest";
import type { JavaServer } from "@je2be/bridge";
import type { ClickClient } from "../tellraw-click/java-client.ts";
import { above, at, type Trial } from "./trials.ts";

const faces = {up: [1, [0.5, 1, 0.5]], north: [2, [0.5, 0.5, 0]], down: [0, [0.5, 0, 0.5]]} as const;
const fast = "tick rate 400";

/** The functions that `javaActor` calls. */
export const actFunctions = (bot: string): Record<string, string[]> => ({
  "probe:prepare": [
    // A dying mob still blocks what is placed next.
    "tp @e[type=!player] 40 -60 40",
    "kill @e[type=!player]",
    `effect clear ${bot}`,
    // Health does not come back by itself here, and a totem leaves less than an ender pearl takes (#2219).
    `effect give ${bot} instant_health 1 10 true`,
    `$gamemode $(mode) ${bot}`,
    `$tp ${bot} 8.5 -60 5.5 0 $(pitch)`,
    "fill 5 -60 3 11 -56 11 air strict",
    "fill 5 -61 3 11 -61 11 stone strict",
    "$setblock $(position) $(block) strict",
    `clear ${bot}`,
    `effect give ${bot} fire_resistance infinite 0 true`,
    `effect give ${bot} haste infinite 255 true`,
    `$item replace entity ${bot} weapon.mainhand with $(item)`,
  ],
  "probe:mob": ['$summon $(mob) 8.5 -60 7.5 {NoAI:1b,Silent:1b,Tags:["mob"]}'],
});

/** `started` runs when everything is ready for the action. */
export async function javaActor(java: JavaServer, client: ClickClient, bot: string, consumables: readonly string[]) {
  const run = (command: string) => java.exec(command);
  const ticks = async (count: number) => {
    const now = async () => Number(/\d+/.exec(await run("time query gametime"))![0]), end = await now() + count;
    while (await now() < end) await new Promise(resolve => setTimeout(resolve, 5));
  };
  for (const rule of ["block_drops false", "spawn_mobs false", "natural_health_regeneration false", "mob_griefing false"]) await run(`gamerule ${rule}`);
  await run(`attribute ${bot} block_break_speed base set 1024`);
  await run(`attribute ${bot} block_interaction_range base set 16`);
  // The client does not fall. Java throws out a player who floats where a pearl has landed, but not one without gravity (#2219).
  await run(`attribute ${bot} gravity base set 0`);
  // A player who has just joined cannot be hurt.
  await ticks(80);
  await run(fast);
  return async (id: string, trial: Trial, started: () => Promise<unknown>): Promise<void> => {
    const {act, block = "air", face = "up", creative, mob = "pig", arrow, text, hit, pass, twice, early = 12, loadOnly, hungry, worn, command, look} = trial;
    const position = face === "down" ? above : at, pitch = act === "liquid" ? 30 : pass ? 12 : look ?? -90, [side, cursor] = faces[face];
    const uses = () => client.useItem(pitch);
    const sync = () => client.sync().catch(async error => {
      // Java answers nothing that a dead player does.
      const state = [];
      for (const path of ["Health", "Pos", "DeathTime"]) state.push(await run(`data get entity ${bot} ${path}`).catch(String));
      throw new Error(`${id} (${act} ${block}): ${(error as Error).message}. ${state.join("; ")}`, {cause: error});
    });
    const held = id === "name_tag" ? "name_tag[custom_name=a]" : id === "potion" && act === "on" ? "potion[potion_contents={potion:water}]" : worn ? `${id}[damage=${worn}]` : id;
    const prepared = await run(`function probe:prepare {mode:"${creative ? "creative" : "survival"}",pitch:${pitch},position:"${position.join(" ")}",block:"${block}",item:"${held}"}`);
    expect(prepared, id).not.toMatch(/fail|error|unknown/i);
    if (arrow) await run(`give ${bot} arrow`);
    if (text) await run(`data modify block ${position.join(" ")} front_text.messages set value ["a","a","a","a"]`);
    // Java ignores what a player does before the client has confirmed the teleport.
    await sync();
    let target: number[] | undefined;
    if (act === "attack" || act === "entity" || act === "command") {
      await run(`function probe:mob {mob:"${mob}"}`);
      target = [...(await run("data get entity @e[tag=mob,limit=1] UUID")).matchAll(/-?\d+(?=[,\]])/g)].map(Number);
      await sync();
    }
    if (hungry || consumables.includes(id) && !creative && (act === "hold" || act === "release")) {
      await run(`effect give ${bot} hunger 5 255 true`);
      await ticks(60);
    }
    if (act === "release") await run("tick rate 20");
    await started();
    if (act === "attack") client.attack(target!);
    if (act === "entity") client.interact(target!);
    if (act === "command") await run(command!.replaceAll("MOB", "@e[tag=mob,limit=1]").replaceAll("BOT", bot));
    if (act === "air" || act === "liquid" || act === "hold" || act === "release") uses();
    if (act === "on") client.useItemOn(position, side, cursor);
    if (act === "dig") client.startDigging(position);
    if (early) await sync();
    if (pass) { uses(); await sync(); }
    if (twice) {
      await run("tick rate 20");
      await ticks(12);
      uses();
      await sync();
      await run(fast);
    }
    if (act === "hold") await ticks(60);
    if (act === "release") {
      if (early) await ticks(id === "crossbow" ? 30 : early);
      client.releaseItem();
      await sync();
      // A loaded crossbow shoots at the next use.
      if (id === "crossbow" && arrow && !loadOnly) { uses(); await sync(); }
      await run(fast);
    }
    if (hit) await run(`damage ${bot} ${hit} mob_attack at 8.5 -60 9.5`);
  };
}
