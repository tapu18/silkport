import { writeFileSync } from "node:fs";
import { JavaServer } from "@je2be/bridge";
import { area, cases, place, samples } from "./cases.ts";

// #1213: node poc/summon-projectiles/record-java.ts writes results.java.json.
const read = (reply: string) => /following entity data: (.*)/s.exec(reply)?.[1] ?? null;
const numbers = (text: string | null) => text && [...text.matchAll(/-?[\d.]+(?:E-?\d+)?/g)].map(match => Math.round(Number(match[0]) * 1000) / 1000);
const java = await JavaServer.start({}), rows: Record<string, unknown> = {};
try {
  for (const command of ["tick freeze", `forceload add 0 0 ${area.x} ${area.z}`, "gamerule spawn_mobs false", 'summon area_effect_cloud 60 100 2 {Tags:["clock"]}']) await java.exec(command);
  for (let x = 0; x <= area.x; x += 50) await java.exec(`fill ${x} -60 0 ${Math.min(x + 49, area.x)} -60 ${area.z} stone`);
  for (const line of ["summon illusioner 90 -59 2", "summon potion 90 -59 2"]) rows[line] = (await java.exec(line)).split("\n")[0];
  await java.exec("kill @e[type=illusioner]");
  const tag = (name: string) => name.replace(" ", ".");
  for (const [i, { name, type, y, motion, victim }] of cases.entries()) {
    const { x, z } = place(i);
    if (victim) await java.exec(`summon pig ${x + victim[0]}.5 ${victim[1]} ${z}.5 {Tags:["v.${tag(name)}"],NoAI:1b}`);
    if (name.endsWith("wall")) await java.exec(`fill ${x + 4} -59 ${z - 1} ${x + 4} -57 ${z + 1} stone`);
    await java.exec(`summon ${type} ${x}.5 ${y} ${z}.5 {Tags:["${tag(name)}"]${motion ? `,Motion:[${motion.map(n => n + "d")}]` : ""}}`);
  }
  const paths: Record<string, Record<number, unknown>> = Object.fromEntries(cases.map(({ name }) => [name, {}]));
  const age = async () => Number(read(await java.exec("data get entity @e[tag=clock,limit=1] Age")));
  let at = 0;
  const start = await age();
  for (const sample of samples) {
    if (sample > at) await java.exec(`tick step ${sample - at}`);
    for (const deadline = Date.now() + 10_000; await age() < start + sample;) { if (Date.now() > deadline) throw Error("the step did not finish"); await new Promise(resolve => setTimeout(resolve, 2)); }
    at = sample;
    for (const [i, { name }] of cases.entries()) {
      if (Object.values(paths[name]!).at(-1) === null) continue;
      const pos = numbers(read(await java.exec(`data get entity @e[tag=${tag(name)},limit=1] Pos`)));
      const { x, z } = place(i);
      paths[name]![sample] = pos && { at: [pos[0]! - x, pos[1], pos[2]! - z].map(n => Math.round(n! * 1000) / 1000), motion: numbers(read(await java.exec(`data get entity @e[tag=${tag(name)},limit=1] Motion`))) };
    }
  }
  for (const [i, { name, victim }] of cases.entries()) {
    const { x, z } = place(i), near = `x=${x},y=-59,z=${z},dx=7,dy=20,dz=1`;
    const left = [...(await java.exec(`execute as @e[${near},type=!pig] run data get entity @s Pos`)).matchAll(/([A-Z][\w ']*) has the following/g)].map(match => match[1]);
    const health = victim && read(await java.exec(`data get entity @e[tag=v.${tag(name)},limit=1] Health`));
    const effects = victim && read(await java.exec(`data get entity @e[tag=v.${tag(name)},limit=1] active_effects`));
    const fire = /passed/.test(await java.exec(`execute if block ${x + 3} -59 ${z} fire`)) || /passed/.test(await java.exec(`execute if block ${x + 3} -58 ${z} fire`));
    const wall = name.endsWith("wall") ? /(\d+)/.exec(await java.exec(`execute if blocks ${x + 4} -59 ${z - 1} ${x + 4} -57 ${z + 1} ${x + 4} -59 ${z - 1} masked`))?.[1] : undefined;
    rows[name] = { path: paths[name], left, ...(victim && { health, effects }), ...(fire && { fire }), ...(wall && { wall: Number(wall) }) };
  }
} finally { await java.stop(); }
writeFileSync(new URL("./results.java.json", import.meta.url), "{\n" + Object.entries(rows).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n") + "\n}\n");
