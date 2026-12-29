import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { expect, it } from "vitest";
import { child, nbtToPlain, readNbt } from "@je2be/core";
import { INIT_LOG_MARK, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { BedrockServer } from "./bedrock.ts";
import { dumpJavaWorld, type JavaDump } from "./java-dump.ts";
import type { JavaServer } from "./java.ts";
import { paths, repoRoot } from "./paths.ts";
import { waitBedrockTicks } from "./poc-kit.ts";
import { rewriteResources } from "./rewrite-resources.ts";
import { readSavedStructure } from "./saved-structure.ts";
import { loadScenarioDatapack, startScenarioJava, type ScenarioJavaVersion } from "./scenario/datapack.ts";
import type { ScenarioDatapack } from "./scenario/types.ts";

/** A world of Java 1.20.1 with the parts a map is made of, through the user's command, against Java 1.20.1 (#1670). */
const add = (name: string) => `scoreboard players add ${name} t 1`;
/** Lines that do nothing in BE. The report has to name each of them, and only them. */
const REPORTED = [
  `execute if data block 12 -60 10 Items[{tag:{Unbreakable:1b}}] run ${add("#vanilla_filter")}`,
  "particle dust 1 0 0 1 20 -58 10",
  "give @a suspicious_stew{Effects:[{EffectId:1}]}",
];
const datapack: ScenarioDatapack = {
  functions: {
    "w:load": [add("#load")],
    "w:tick": ["execute unless score #ticked t matches 1 run scoreboard players set #ticked t 1"],
    "w:five": [add("#five"), add("#five"), add("#five"), add("#five"), add("#five")],
    "w:give": [
      "effect give @e[tag=fast] minecraft:speed infinite 1", "effect give @e[tag=fast] minecraft:strength infinite",
      "effect give @e[tag=slow] minecraft:slowness infinite 3",
    ],
    "w:main": [
      // Without `return`, 1.20.1 answers with the number of commands that ran.
      "execute store result score #result t run function w:five",
      "setblock 30 -60 10 minecraft:grass",
      "execute if block 30 -60 10 #w:plants run " + add("#tag"),
      "execute as @e[tag=mob,nbt={ActiveEffects:[{Id:1}]}] run " + add("#effect"),
      "execute as @e[tag=mob,predicate=w:slow] run " + add("#predicate"),
      `execute if data block 12 -60 10 Items[{id:"minecraft:grass",Count:3b}] run ${add("#chest")}`,
      `execute if data block 12 -60 10 Items[{Slot:4b}].tag.key run ${add("#key")}`,
      `execute if data block 12 -60 10 Items[{tag:{key:1b}}] run ${add("#key_filter")}`,
      'tellraw @a {"text":"a","color":"nocolor"}', add("#after_text"),
      ...REPORTED, add("#end"),
    ],
  },
  functionTags: { "minecraft:load": { values: ["w:load"] }, "minecraft:tick": { values: ["w:tick"] } },
  blockTags: { "w:plants": { values: ["minecraft:grass"] } },
  predicates: { "w:slow": { condition: "minecraft:entity_properties", entity: "this", predicate: { effects: { "minecraft:slowness": {} } } } },
};

const signs = [[16, -60, 10], [18, -60, 10]] as const;
const setup = [
  "gamerule doMobSpawning false", "scoreboard objectives add t dummy", "scoreboard players set #kept t 42",
  "fill 8 -61 8 40 -61 12 minecraft:stone",
  `setblock 12 -60 10 minecraft:chest{Items:[{Slot:0b,id:"minecraft:grass",Count:3b},{Slot:4b,id:"minecraft:stick",Count:2b,tag:{key:1b,display:{Name:'{"text":"Key","color":"red"}',Lore:['{"text":"L1","color":"gold"}']}}},{Slot:26b,id:"minecraft:iron_sword",Count:1b,tag:{Damage:10,Unbreakable:1b}}]}`,
  `setblock 14 -60 10 minecraft:barrel{Items:[{Slot:2b,id:"minecraft:apple",Count:7b}]}`,
  `setblock 16 -60 10 minecraft:oak_sign[rotation=12]{front_text:{messages:['{"text":"Pull"}','{"text":"the lever"}','""','{"text":"now"}']},back_text:{messages:['{"text":"Back"}','""','""','""']},is_waxed:1b}`,
  `setblock 18 -60 10 minecraft:oak_sign{front_text:{messages:['["One"," two"]','""','""','""']}}`,
  "summon pig 22.5 -60 10.5 {Tags:[mob,fast],NoAI:1b,Silent:1b}", "summon pig 26.5 -60 10.5 {Tags:[mob,slow],NoAI:1b,Silent:1b}",
  // Effects in the save do not come over from any version, and the report says so.
  "summon pig 38.5 -60 10.5 {Tags:[saved],NoAI:1b,Silent:1b,ActiveEffects:[{Id:1,Amplifier:1b,Duration:-1}]}",
  'setblock 6 -58 2 command_block[facing=south]{Command:"function w:give"}',
  'setblock 10 -58 2 command_block[facing=south]{Command:"function w:main"}',
  'setblock 20 -58 2 command_block[facing=south]{Command:"scoreboard players add #block t 1"}',
  'setblock 20 -58 3 chain_command_block[facing=south,conditional=true]{auto:1b,Command:"setblock 34 -60 10 minecraft:grass"}',
  'setblock 20 -58 4 chain_command_block[facing=south,conditional=true]{auto:1b,Command:"execute if block 34 -60 10 minecraft:grass run scoreboard players add #chain t 1"}',
];
const presses = ["setblock 6 -58 1 minecraft:redstone_block", "setblock 10 -58 1 minecraft:redstone_block", "setblock 20 -58 1 minecraft:redstone_block"];

const effectIds: Record<number, string> = { 1: "minecraft:speed", 2: "minecraft:slowness", 5: "minecraft:strength" };
const mobs = { fast: ["minecraft:speed", "minecraft:strength", "minecraft:slowness"], slow: ["minecraft:speed", "minecraft:slowness"] };
type Items = { Slot: number; id?: string; Name?: string; Count: number }[];
/** `grass` of 1.20.1 is `short_grass` from 1.20.3 on, in both editions. */
const current = (id: string) => id === "minecraft:grass" ? "minecraft:short_grass" : id;
const slots = (items: Items) => items.filter(item => item.Name !== "").map(item => [item.Slot, current((item.id ?? item.Name)!), item.Count]);

/** Java 1.20.1 saves every line of a sign as an object. */
interface Text { text: string; extra?: Text[] }

function javaState(dump: JavaDump) {
  const block = (x: number) => dump.blocks!.find(({ pos }) => pos[0] === x)!;
  const text = (x: number) => {
    const nbt = block(x).nbt as { front_text: { messages: string[] }; back_text: { messages: string[] }; is_waxed: number };
    const plain = ({ text, extra = [] }: Text): string => text + extra.map(plain).join("");
    const side = ({ messages }: { messages: string[] }) => messages.map(line => plain(JSON.parse(line) as Text)).join("\n").trimEnd();
    return [side(nbt.front_text), side(nbt.back_text), nbt.is_waxed === 1];
  };
  return {
    scores: Object.fromEntries(dump.scores!.find(({ objective }) => objective === "t")!.scores.map(({ participant, score }) => [participant, score])),
    signs: signs.map(([x]) => text(x)),
    chest: slots((block(12).nbt as { Items: Items }).Items),
    barrel: slots((block(14).nbt as { Items: Items }).Items),
    placed: [30, 34].map(x => current(block(x).type)),
    effects: Object.fromEntries(Object.entries(mobs).map(([tag, ids]) => {
      const { ActiveEffects } = dump.entities!.find(({ tags }) => tags.includes(tag))!.nbt as { ActiveEffects: { Id: number; Amplifier: number; Duration: number }[] };
      const found = new Map(ActiveEffects.map(effect => [effectIds[effect.Id], { amplifier: effect.Amplifier, duration: effect.Duration }]));
      return [tag, Object.fromEntries(ids.map(id => [id, found.get(id) ?? null]))];
    })),
  };
}

async function bedrockState(bds: BedrockServer) {
  const read = async <T>(op: string, args: Record<string, unknown> = {}): Promise<T> => {
    const response = await bds.request<T>(op, args);
    if (!response.ok || response.result === undefined) throw new Error(`${op}: ${response.error}`);
    return response.result;
  };
  const scores = await read<{ objective: string; scores: { participant: string; score: number }[] }[]>("scores");
  const texts = await read<Record<string, { text: [string, string, boolean] }>>("signText", { positions: signs });
  const blocks = await read<{ pos: number[]; type: string }[]>("blocks", { from: [30, -60, 10], to: [34, -60, 10] });
  const effects = await read("entityEffects", { probes: Object.fromEntries(Object.entries(mobs).map(([tag, ids]) => [tag, Object.fromEntries(ids.map(id => [id, id]))])) });
  expect((await bds.exec("structure save je2be:containers 12 -60 10 14 -60 10 false disk true")).result?.successCount).toBe(1);
  return {
    scores: Object.fromEntries(scores.find(({ objective }) => objective === "t")!.scores.map(({ participant, score }) => [participant, score])),
    signs: signs.map(pos => { const [front, back, waxed] = texts[pos.join(",")]!.text; return [front.trimEnd(), back.trimEnd(), waxed]; }),
    placed: [30, 34].map(x => blocks.find(({ pos }) => pos[0] === x)!.type),
    effects,
  };
}

/** The items BDS saved in the chest and the barrel. */
function savedContainers(): Record<number, (Items[number] & { tag?: unknown })[]> {
  const structure = child(readNbt(readSavedStructure(join(paths.bedrockServer, "worlds", "je2be-test", "db"), "je2be:containers"), "bedrock").tag, "structure");
  const data = child(child(child(structure, "palette"), "default"), "block_position_data");
  if (data?.type !== "compound") throw new Error("missing structure block positions");
  return Object.fromEntries([...data.value.values()].map(entry => {
    const { x, Items } = nbtToPlain(child(entry, "block_entity_data")!) as { x: number; Items: Items };
    return [x, Items.filter(({ Name }) => Name)];
  }));
}

it("converts a world of Java 1.20.1 with convert:world as Java 1.20.1 plays it", async () => {
  const source = javaGrammarSources().find(({ version }) => version === "1.20.1")!, grammar = await setupJavaGrammar(source);
  const version: ScenarioJavaVersion = {
    runtime: { java: grammar.java, serverDirectory: grammar.serverDirectory }, packFormat: grammar.packFormat, packMinor: grammar.packMinor, functionDirectory: source.functionDirectory,
  };
  await rewriteResources();
  const work = mkdtempSync(join(paths.servers, "world-1-20-1-"));
  try {
    const java: JavaServer = await startScenarioJava({ functions: {} }, version);
    let expected: ReturnType<typeof javaState>;
    try {
      for (const command of setup) expect(await java.exec(command), command).not.toMatch(/Unknown|Incorrect|HERE|Could not|Unable|Expected/);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "source", "map"), { recursive: true });
      // The pack comes after the copy, so that the saved scores do not hold its results.
      await loadScenarioDatapack(java, datapack, [], version);
      cpSync(join(java.worldDirectory, "datapacks"), join(work, "source", "map", "datapacks"), { recursive: true });
      for (const press of presses) { expect(await java.exec(press)).toContain("Changed the block"); await java.waitGameTicks(10); }
      await java.dump({});
      expected = javaState(dumpJavaWorld(java.worldDirectory, { blocks: { from: [12, -60, 10], to: [34, -60, 10] }, scores: true, entities: true }));
    } finally { await java.stop(); }
    // What the world is for: Java itself reached every part.
    expect(expected.scores).toEqual({
      "#kept": 42, "#load": 1, "#ticked": 1, "#five": 5, "#result": 5, "#tag": 1, "#effect": 1, "#predicate": 1, "#chest": 1, "#key": 1, "#key_filter": 1, "#vanilla_filter": 1, "#after_text": 1, "#end": 1, "#block": 1, "#chain": 1,
    });
    expect(expected.placed).toEqual(["minecraft:short_grass", "minecraft:short_grass"]);

    const zip = join(work, "map.zip"), world = join(work, "world");
    const distribution = new AdmZip();
    distribution.addLocalFolder(join(work, "source"));
    distribution.writeZip(zip);
    const result = JSON.parse(execFileSync("npm", ["run", "--silent", "convert:world", "--", zip], { cwd: repoRoot, encoding: "utf8", timeout: 300_000 })) as { report: string; markdown: string; output: string };
    const report = JSON.parse(readFileSync(result.report, "utf8")) as { datapacks: { diagnostics: { path: string }[] }; entities: { fields: { field: string; pos: { x: number } }[] } };
    const lines = REPORTED.map(line => `data/w/functions/main.mcfunction:${datapack.functions["w:main"]!.indexOf(line) + 1}`);
    expect(report.datapacks.diagnostics.map(({ path }) => path).sort()).toEqual([...lines].sort());
    expect(report.entities.fields.filter(({ field }) => field === "active_effects")).toMatchObject([{ type: "minecraft:pig", pos: { x: 38.5 } }]);
    const markdown = readFileSync(result.markdown, "utf8");
    for (const text of [...lines, "active_effects"]) expect(markdown).toContain(text);

    mkdirSync(world);
    execFileSync("unzip", ["-q", result.output, "-d", world]);
    const bds = await BedrockServer.start({ world, worldSettings: "preserve" });
    let actual: Awaited<ReturnType<typeof bedrockState>>;
    try {
      await bds.waitForLog(entry => entry.includes(INIT_LOG_MARK), 30_000, "init pack");
      await waitBedrockTicks(bds, 40);
      for (const press of presses) { expect((await bds.exec(press)).result?.successCount, press).toBe(1); await waitBedrockTicks(bds, 20); }
      actual = await bedrockState(bds);
    } finally { await bds.stop(); }
    const { chest, barrel, ...rest } = expected;
    const { "#vanilla_filter": _reported, ...scores } = expected.scores;
    expect(actual).toEqual({ ...rest, scores });
    const saved = savedContainers();
    expect({ chest: slots(saved[12]!), barrel: slots(saved[14]!) }).toEqual({ chest, barrel });
    expect(saved[12]!.find(({ Slot }) => Slot === 4)!.tag).toMatchObject({ display: { Name: "§cKey", Lore: expect.arrayContaining([expect.stringContaining("§6L1")]) } });
    expect(saved[12]!.find(({ Slot }) => Slot === 26)!.tag).toMatchObject({ Damage: 10, Unbreakable: 1 });
  } finally { rmSync(work, { recursive: true, force: true }); }
});
