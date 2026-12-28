// Which spellings of a number BE's commands read (#1758). Java reads all of them.
import { afterAll, beforeAll, expect, it } from "vitest";
import { bedrockNumbers } from "@je2be/core";
import { BedrockServer } from "./index.ts";

const none = "execute if entity @e[tag=none] run";
const relative = ["~.5", "~-.5", "~1.", "~-1."];
/** A command that ends with the number, or continues after it. Nothing runs that would change the world. */
const slots: { name: string; command(token: string): string; last: boolean; relative: boolean }[] = [
  ["tp x", (n: string) => `tp @e[tag=none] ${n} -50 8`], ["tp z", (n: string) => `tp @e[tag=none] 8 -50 ${n}`],
  ["tp yaw", (n: string) => `tp @e[tag=none] 8 -50 8 ${n} 0`], ["tp pitch", (n: string) => `tp @e[tag=none] 8 -50 8 0 ${n}`],
  ["tp facing z", (n: string) => `tp @e[tag=none] 8 -50 8 facing 8 -50 ${n}`],
  ["summon x", (n: string) => `${none} summon armor_stand ${n} -50 8`], ["summon z", (n: string) => `${none} summon armor_stand 8 -50 ${n}`],
  ["playsound x", (n: string) => `playsound note.bit @a ${n} -59 8`], ["playsound z", (n: string) => `playsound note.bit @a 8 -59 ${n}`],
  ["playsound volume", (n: string) => `playsound note.bit @a 8 -59 8 ${n} 1`, false], ["playsound pitch", (n: string) => `playsound note.bit @a 8 -59 8 1 ${n}`, false],
  ["playsound minimum volume", (n: string) => `playsound note.bit @a 8 -59 8 1 1 ${n}`, false],
  ["particle z", (n: string) => `particle minecraft:basic_flame_particle 8 -50 ${n}`],
  ["execute positioned z", (n: string) => `execute positioned 8 -50 ${n} run testfor @a`],
  ["execute rotated pitch", (n: string) => `execute rotated 0 ${n} run testfor @a`],
  ["execute facing z", (n: string) => `execute facing 0 0 ${n} run testfor @a`],
  ["execute if block z", (n: string) => `execute if block 8 -50 ${n} air run testfor @a`],
  ["setblock z", (n: string) => `${none} setblock 8 -50 ${n} stone`], ["fill z", (n: string) => `${none} fill 8 -50 8 8 -50 ${n} stone`],
  ["setworldspawn z", (n: string) => `${none} setworldspawn 8 -50 ${n}`],
].map(([name, command, relative = true]) => {
  const at = command as (token: string) => string;
  return { name: name as string, command: at, last: at("#").endsWith("#"), relative: relative as boolean };
});

let bds: BedrockServer;
beforeAll(async () => { bds = await BedrockServer.start(); });
afterAll(async () => { await bds?.stop(); });

const reads = async (command: string): Promise<boolean> => {
  const { ok, error } = await bds.exec(command);
  if (!ok) expect(String(error), command).toContain("Syntax error");
  return ok;
};

it("reads neither .5 nor a last 1., and reads what the converter writes instead", async () => {
  await Promise.all(slots.flatMap(({ name, command, last, relative: takesRelative }) => [
    ...[".5", "-.5", "1.", "-1.", ...(takesRelative ? relative : [])].flatMap(async token => {
      expect(await reads(command(token)), `${name} ${token}`).toBe(token !== ".5" && !(last && token.endsWith(".")));
      expect(await reads(command(bedrockNumbers(token))), `${name} ${bedrockNumbers(token)}`).toBe(true);
    }),
  ]));
  for (const [raw, ok] of [["^.5 ^ ^", true], ["^ ^ ^.5", true], ["^1. ^ ^", true], ["^ ^ ^1.", false]] as const) {
    expect(await reads(`tp @e[tag=none] ${raw}`), raw).toBe(ok);
    expect(await reads(`tp @e[tag=none] ${bedrockNumbers(raw)}`), raw).toBe(true);
  }
});

it("reads no exponent in a selector", async () => {
  expect(await reads("testfor @e[r=1e-7]")).toBe(false);
  expect(await reads("testfor @e[r=0.0000001]")).toBe(true);
});
