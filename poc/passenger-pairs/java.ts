import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { cellCommands, forms, nameOf, pairs, phases, size, start, type Pair, type Vec } from "./layout.ts";

const all: Pair[] = [...pairs, ...Object.keys(forms).flatMap(vehicle => ["text_display", "shulker"].map(rider => ({vehicle, riders: [rider]})))];
const base = (vehicle: string) => vehicle in forms ? vehicle.replace(/^[a-z]+_/, "") : vehicle;
/** `at`: from the vehicle, or with a stack from the one below. */
export interface JavaRider { at: Vec | null; yaw: number | null; onVehicle: boolean; onPassengers: boolean }
export type JavaRow = Record<string, JavaRider[]>;

function summon(pair: Pair, n: number): string {
  const nbt = (k: number): string => {
    const own = k < 0 ? `Tags:["probe","vehicle","v${n}"]${forms[pair.vehicle] ? "," + forms[pair.vehicle] : ""}` : `id:"minecraft:${pair.riders[k]}",Tags:["probe","r${n}_${k}"]`;
    const next = pair.stack ? (k + 1 < pair.riders.length ? [k + 1] : []) : k < 0 ? pair.riders.map((_, i) => i) : [];
    return `{${own},PersistenceRequired:1b${next.length ? `,Passengers:[${next.map(nbt).join()}]` : ""}}`;
  };
  const {x, y, z} = start(n);
  return `summon ${base(pair.vehicle)} ${x} ${y} ${z} ${nbt(-1)}`;
}

function record(): string {
  return all.flatMap((pair, n) => [
    `$data modify storage ride:out $(p).v${n} set from entity @e[tag=v${n},limit=1] Pos`,
    ...pair.riders.flatMap((_, k) => {
      const tag = `r${n}_${k}`, below = pair.stack && k ? `r${n}_${k - 1}` : `v${n}`;
      return [
        `$data modify storage ride:out $(p).${tag} set from entity @e[tag=${tag},limit=1] Pos`,
        `$data modify storage ride:out $(p).yaw_${tag} set from entity @e[tag=${tag},limit=1] Rotation[0]`,
        `$execute as @e[tag=${tag}] on vehicle if entity @s[tag=${below}] run data modify storage ride:out $(p).vehicle_${tag} set value 1b`,
        `$execute as @e[tag=${below}] on passengers if entity @s[tag=${tag}] run data modify storage ride:out $(p).passenger_${tag} set value 1b`,
      ];
    }),
  ]).join("\n");
}

export async function runJava(): Promise<Record<string, JavaRow>> {
  const pack = mkdtempSync(join(tmpdir(), "je2be-ride-"));
  const functions = join(pack, "data/ride/function");
  mkdirSync(functions, {recursive: true});
  writeFileSync(join(pack, "pack.mcmeta"), JSON.stringify({pack: {description: "#2050", min_format: 88, max_format: 9999}}));
  const at = (phase: string) => `function ride:record {p:"${phase}"}`;
  for (const [name, text] of Object.entries({
    record: record(), summon: [...all.map(summon), at("summoned")].join("\n"),
    move: `execute as @e[tag=vehicle] at @s run tp @s ~1 ~0.5 ~ 90 0\n${at("moved")}`, kill: `kill @e[tag=vehicle]\n${at("killed")}`,
  })) writeFileSync(join(functions, `${name}.mcfunction`), text + "\n");
  let java = await JavaServer.start({datapacks: [pack], forceload: [0, 0, size.x - 1, size.z - 1]});
  try {
    const gameTime = async () => Number(/(\d+)/.exec(await java.exec("time query gametime"))![1]);
    const step = async (ticks: number) => {
      const target = await gameTime() + ticks;
      await java.exec(`tick step ${ticks}`);
      await expect.poll(gameTime, {timeout: 20_000, interval: 10}).toBe(target);
    };
    await java.exec("tick freeze");
    for (const command of ["gamerule spawn_mobs false", "gamerule mob_griefing false", "gamerule mob_drops false", "time set midnight"]) await java.exec(command);
    for (const command of cellCommands(all.map(pair => base(pair.vehicle)))) expect(await java.exec(command), command).toContain("Successfully filled");
    const run = async (name: string) => { const reply = await java.exec(`function ride:${name}`); if (/Unknown|error|fail/i.test(reply)) throw Error(`${name}: ${reply}`); };
    const note = async (phase: string) => { await java.exec(at(phase)); };
    await run("summon");
    await step(1); await note("next");
    await step(phases.settle); await note("settled");
    for (let i = 0; i < 10; i++) { await step(phases.watch / 10); await note(`watch${i}`); }
    await run("move");
    await step(1); await note("moved_next");
    await step(phases.later); await note("moved_later");
    java = await java.restart();
    await java.exec("tick freeze");
    // A loaded shulker is in the middle of a block until its first tick, which may or may not have passed.
    await step(1);
    await note("restarted");
    await run("kill");
    await step(1); await note("killed_next");
    await step(phases.dead); await note("killed_later");
    const out = (await java.dump({storage: true})).storage!["ride:out"] as Record<string, Record<string, any>>;
    if (process.env.RIDE_RAW) writeFileSync(`${process.env.RIDE_RAW}.java.json`, JSON.stringify(out));
    return Object.fromEntries(all.map((pair, n) => [nameOf(pair), Object.fromEntries(Object.entries(out).map(([phase, seen]) => [phase, pair.riders.map((_, k): JavaRider => {
      const tag = `r${n}_${k}`, own = seen[tag] as Vec | undefined;
      // A killed vehicle is compared with where it was before.
      const below = (pair.stack && k ? seen[`r${n}_${k - 1}`] : seen[`v${n}`] ?? (phase.startsWith("killed") ? out.restarted![`v${n}`] : undefined)) as Vec | undefined;
      return {at: own && below ? own.map((v, i) => Number((v - below[i]!).toFixed(3)) + 0) as Vec : null, yaw: seen[`yaw_${tag}`] ?? null, onVehicle: !!seen[`vehicle_${tag}`], onPassengers: !!seen[`passenger_${tag}`]};
    })])) as JavaRow]));
  } finally { await java.stop(); rmSync(pack, {recursive: true, force: true}); }
}
