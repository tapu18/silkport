import type { JavaServer } from "@je2be/bridge";
import { nbtToPlain, parseSnbt } from "@je2be/core";
import { functions, lookAt, playerBlock, playerPhases, players, rows, starts, timeline, watches, type Run, type Vec } from "./layout.ts";

const key = (tag: string) => `"${tag}"`;
const seeEntity = (tag: string): string[] => {
  const one = `@e[tag=${tag},limit=1]`, to = `data modify storage p:o e.${key(tag)}`;
  return [`${to}.at set from entity ${one} Pos`, `${to}.health set from entity ${one} Health`, `${to}.motion set from entity ${one} Motion`, `${to}.fire set from entity ${one} Fire`,
    `execute as ${one} on vehicle run ${to}.riding set value 1b`,
    ...["the_nether", "the_end"].map(id => `execute in ${id} positioned 0 0 0 if entity @e[tag=${tag},distance=0..] run ${to}.dimension set value "${id}"`)];
};
const holding: Record<string, string> = {place: "stone", fish: "fishing_rod"};
const verbs: Record<string, string> = {button: "use", dig: "attack", place: "use", fish: "use"};
const tagsOf = (row: string) => Object.keys(starts).filter(tag => tag.startsWith(`${row}.`) || tag.startsWith(`${row}_other.`));
const javaFunctions: Record<string, string[]> = {
  "p:watch": watches.map(({tag, at, java, idle}) => `execute if block ${at.join(" ")} ${java} unless block ${at.join(" ")} ${java}${idle} run data modify storage p:o w.${key(tag)} set value 1b`),
  "p:clear": ["data merge storage p:o {w:{},e:{}}", "data remove storage p:o w", "data remove storage p:o e"],
  ...Object.fromEntries([...Object.keys(rows), ...playerPhases].map(row => [`p:see_${row}`, tagsOf(row).flatMap(seeEntity)])),
};
for (const phase of playerPhases) {
  javaFunctions[`p:hold_${phase}`] = players.flatMap(({name, at}) => [`tp ${name} ${at.join(" ")} 0 0`, `item replace entity ${name} weapon.mainhand with ${holding[phase] ?? "air"}`]);
  const [dx, dy, dz] = lookAt[phase]!;
  javaFunctions[`p:look_${phase}`] = players.map(({name, at: [x, y, z]}) => `player ${name} look at ${x + dx} ${y + dy} ${z + dz}`);
  if (verbs[phase]) javaFunctions[`p:do_${phase}`] = players.map(({name}) => `player ${name} ${verbs[phase]} once`);
}
export const javaDatapack = {functions: {...functions, ...javaFunctions}, functionTags: {"minecraft:tick": {values: ["p:watch"]}}};

const fixed = (at: number[]) => at.map(n => Number(n.toFixed(2)) + 0) as Vec;
export async function runJava(java: JavaServer): Promise<Run> {
  const run: Run = {entities: {}, changed: [], sculk: {}, hunted: {}, players: {}, notes: []};
  const read = async <T>(path: string): Promise<T | undefined> => {
    const text = /contents: (.*)$/s.exec(await java.exec(`data get storage p:o ${path}`))?.[1];
    return text === undefined ? undefined : nbtToPlain(parseSnbt(text)) as T;
  };
  const changed = async () => Object.keys(await read<Record<string, number>>("w") ?? {});
  const see = async (row: string) => {
    await java.exec(`function p:see_${row}`);
    for (const tag of tagsOf(row)) {
      const found = await read<{at?: number[]; health?: number; fire?: number; riding?: number; motion?: number[]; dimension?: string}>(`e.${key(tag)}`);
      run.entities[tag] = found?.at ? {at: fixed(found.at), ...(found.dimension && {dimension: found.dimension}), ...(found.health !== undefined && {health: Number(found.health.toFixed(1))}),
        ...((found.fire ?? 0) > 0 && {burning: true as const}), ...(found.riding && {riding: true as const}),
        // Java keeps the pull of gravity (0.08) in the motion of an entity on the ground.
        ...(found.motion && Math.hypot(...found.motion) > 0.1 && {moving: true as const})} : null;
    }
  };
  const time = async () => Number(/(\d+)/.exec(await java.exec("time query gametime"))?.[1]);
  const start = await time();
  let hunting = false;
  const hunt = async () => {
    for (const mob of ["iron_golem", "snow_golem", "zombie", "skeleton", "wither"]) {
      const answer = await java.exec(`execute as @e[tag=mob.${mob}] on target run data get entity @s Tags`);
      const tag = new RegExp(`target_${mob}\\.(\\w+)`).exec(answer);
      if (!tag || run.hunted[mob]?.includes(tag[1]!)) continue;
      (run.hunted[mob] ??= []).push(tag[1]!);
      if (tag[1] !== "prey") await java.exec(`kill @e[tag=${tag[0]}]`);
    }
  };
  for (const [tick, step] of timeline) {
    while (await time() < start + tick) {
      if (hunting) await hunt();
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const [verb, name = ""] = step.split(" ") as [string, string?];
    if (verb === "run" || verb === "java") await java.exec(`function p:${name}`);
    else if (verb === "clear" || verb === "clear_sculk") { if (verb === "clear_sculk") run.changed = [...new Set([...run.changed, ...await changed()])]; await java.exec("function p:clear"); }
    else if (verb === "sculk") run.sculk[name] = (await changed()).filter(tag => tag.startsWith("sculk.")).map(tag => tag.slice(6)).sort();
    else if (verb === "native") continue;
    else if (verb === "hunt" || verb === "hunted") hunting = verb === "hunt";
    else if (verb === "hold" || verb === "look" || verb === "do") await java.exec(`function p:${verb}_${name}`);
    else if (verb === "see" && name === "grid") for (const row of Object.keys(rows)) await see(row);
    else if (verb === "see") {
      await see(name);
      if (!playerPhases.includes(name)) continue;
      const moved: Record<string, Vec> = {}, done: string[] = [];
      for (const {kind, name: player, at} of players) {
        const pos = nbtToPlain(parseSnbt(/data: (.*)$/s.exec(await java.exec(`data get entity ${player} Pos`))![1]!)) as number[];
        const by = fixed(pos.map((n, i) => n - at[i]!));
        if (Math.hypot(...by) > 0.05) moved[kind] = by;
        if (name === "dig" || name === "place") {
          const found = await java.exec(`execute if block ${playerBlock(name, at).join(" ")} ${name === "dig" ? "air" : "stone"}`);
          if (/passed/i.test(found)) done.push(kind);
        }
      }
      if (name === "button") done.push(...(await changed()).filter(tag => tag.startsWith("button.")).map(tag => tag.slice(7)));
      run.players[name] = {moved, done: done.sort()};
    }
  }
  run.changed = [...new Set([...run.changed, ...await changed()])].filter(tag => !/^(sculk|button)\./.test(tag)).sort();
  return run;
}
