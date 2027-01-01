// pack.mcmeta の filter でバニラの進捗とレシピを遮断したパックを Java で記録し、変換したワールドの BDS と比べる（#1719）。
import { randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import { BedrockServer, JavaServer, paths } from "@je2be/bridge";
import { fixedJavaVersion, collectWarnings, convertWorld, javaGrammarSources, setupJavaGrammar } from "@je2be/converter";
import { SCRIPT_API_VERSION } from "../../packages/converter/src/bedrock-target.ts";
import { createDataPack, waitBedrockTicks } from "../../packages/bridge/src/poc-kit.ts";
import { bedrockRecipeIdsFile, readBedrockRecipeIds } from "../../tools/bedrock-recipe-ids.ts";

const write = (file: string, content: string | object) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof content === "string" ? content : JSON.stringify(content)); };

type Machine = { block: "crafter" | "furnace" | "brewing_stand"; /** [slot, Bedrock item with data after `@`, Java item if it differs] */ items: [slot: number, bedrock: string, java?: string][] };
const crafter = (...items: Machine["items"]): Machine => ({ block: "crafter", items });
const square = (id: string) => crafter(...[0, 1, 3, 4].map((slot): [number, string] => [slot, id]));
/** Every one works in both editions without the filter. */
const machines: Record<string, Machine> = {
  table: square("oak_planks"),
  table_birch: square("birch_planks"),
  table_crimson: square("crimson_planks"),
  planks: crafter([0, "oak_log"]),
  stick: crafter([0, "oak_planks"], [3, "oak_planks"]),
  ingots: crafter([0, "iron_block"]),
  iron: { block: "furnace", items: [[0, "iron_ore"], [1, "coal"]] },
  beef: { block: "furnace", items: [[0, "beef"], [1, "coal"]] },
  strength: { block: "brewing_stand", items: [[0, "blaze_powder"], [1, "potion@4", "potion[potion_contents=awkward]"], [4, "blaze_powder"]] },
  // The recipe of the pack, from the grid of a vanilla one.
  own: crafter([0, "gold_block"]),
};
/** Built into BE. No recipe file replaces these, but the filter blocks them in Java. */
const builtIn: Record<string, Machine> = {
  firework: crafter([0, "paper"], [1, "gunpowder"]),
  repair: crafter([0, "iron_sword@100", "iron_sword[damage=100]"], [1, "iron_sword@100", "iron_sword[damage=100]"]),
};
const all = Object.entries({ ...machines, ...builtIn });
const at = (index: number) => [1 + (index % 7) * 2, 1 + Math.floor(index / 7) * 3] as const;
const outputs = (machine: Machine) => machine.block === "crafter" ? { dz: 1, slot: 0 } : { dz: 0, slot: machine.block === "furnace" ? 2 : 1 };
/** Longer than brewing (400 ticks) and smelting (200). */
const ticks = 440;

function writePack(pack: string, filter?: object[]): void {
  write(join(pack, "pack.mcmeta"), { pack: { description: "", min_format: 101, max_format: 999 }, ...(filter && { filter: { block: filter } }) });
  write(join(pack, "data/demo/recipe/own.json"), { type: "minecraft:crafting_shapeless", ingredients: ["minecraft:gold_block"], result: { id: "minecraft:emerald" } });
}

/** Which machines made something else than what they were given, and what a player's first cobblestone and the advancement command do. */
async function runJava(pack: string): Promise<{ made: Record<string, string | null>; advancements: string[]; grant: string; world: string }> {
  const java = await JavaServer.startCarpet({ datapacks: [pack] });
  try {
    await java.spawnFakePlayer("P1", [8.5, -59, 14.5]);
    for (const [index, [, { block, items }]] of all.entries()) {
      const [x, z] = at(index);
      await java.exec(`setblock ${x} -59 ${z} ${block}${block === "crafter" ? "[orientation=south_up]" : ""}`);
      if (block === "crafter") await java.exec(`setblock ${x} -59 ${z + 1} chest`);
      // Java's ingredient is in slot 3 of a brewing stand, and its bottles come first.
      for (const [slot, id, own] of items) await java.exec(`item replace block ${x} -59 ${z} container.${block === "brewing_stand" ? [3, 0, 1, 2, 4][slot] : slot} with ${own ?? id}`);
      if (block === "crafter") await java.exec(`setblock ${x} -58 ${z} redstone_block`);
    }
    await java.exec("give P1 cobblestone");
    await java.exec("give P1 crafting_table");
    await java.exec("scoreboard objectives add t dummy");
    const start = Number(/(\d+)/.exec(await java.exec("time query gametime"))?.[1]);
    await java.exec(`tick sprint ${ticks + 20}`);
    await expect.poll(async () => Number(/(\d+)/.exec(await java.exec("time query gametime"))?.[1]), { timeout: 60_000 }).toBeGreaterThan(start + ticks);
    const made: Record<string, string | null> = {};
    for (const [index, [name, machine]] of all.entries()) {
      const [x, z] = at(index), { dz, slot } = outputs(machine);
      const data = await java.exec(`data get block ${x} -59 ${z + dz} Items[{Slot:${machine.block === "brewing_stand" ? 0 : slot}b}]`);
      made[name] = /potion: "([^"]+)"/.exec(data)?.[1] ?? /id: "([^"]+)"/.exec(data)?.[1] ?? null;
    }
    const grant = await java.exec("advancement grant P1 only minecraft:story/root");
    const advancements = java.log.filter(line => line.includes("has made the advancement")).map(line => /\[([^\]]+)\]$/.exec(line.trim())?.[1] ?? line);
    await java.exec("fill 0 -59 0 15 -58 15 air");
    await java.exec("kill @e[type=item]");
    await java.dump({});
    return { made, advancements, grant, world: java.worldDirectory };
  } finally { await java.stop(); }
}

function createInspector(): string {
  const pack = createDataPack();
  const manifest = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
  manifest.modules.push({ type: "script", language: "javascript", entry: "scripts/main.js", uuid: randomUUID(), version: [0, 1, 0] });
  manifest.dependencies = [{ module_name: "@minecraft/server", version: SCRIPT_API_VERSION }];
  write(join(pack, "manifest.json"), manifest);
  const cells = all.map(([name, machine], index) => { const [x, z] = at(index), { dz, slot } = outputs(machine); return [name, x, z + dz, slot]; });
  write(join(pack, "scripts/main.js"), `
import { system, world } from "@minecraft/server";
system.afterEvents.scriptEventReceive.subscribe(({ id }) => {
  if (id !== "je2be:made") return;
  const dimension = world.getDimension("overworld");
  console.log("MADE " + JSON.stringify(Object.fromEntries(${JSON.stringify(cells)}.map(([name, x, z, slot]) => {
    const item = dimension.getBlock({ x, y: -59, z }).getComponent("minecraft:inventory").container.getItem(slot);
    return [name, item ? (item.typeId === "minecraft:potion" ? item.localizationKey : item.typeId) : null];
  }))));
});
`);
  return pack;
}

async function runBedrock(world?: string): Promise<{ made: Record<string, string | null>; log: readonly string[]; advancement: string | undefined }> {
  const inspector = createInspector();
  let bds: BedrockServer | undefined;
  try {
    const server = bds = await BedrockServer.start({ behaviorPacks: [inspector], betaApis: true, ...(world && { world, worldSettings: "preserve" as const }) });
    const run = async (command: string) => {
      const reply = await server.exec(command);
      expect(reply.result?.successCount, `${command}: ${reply.error}`).toBe(1);
    };
    for (const [index, [, { block, items }]] of all.entries()) {
      const [x, z] = at(index);
      await run(`setblock ${x} -59 ${z} ${block}${block === "crafter" ? ' ["orientation"="south_up"]' : ""}`);
      if (block === "crafter") await run(`setblock ${x} -59 ${z + 1} chest`);
      for (const [slot, item] of items) {
        const [id, data = 0] = item.split("@");
        await run(`replaceitem block ${x} -59 ${z} slot.container ${slot} ${id} 1 ${data}`);
      }
      if (block === "crafter") await run(`setblock ${x} -58 ${z} redstone_block`);
    }
    await waitBedrockTicks(server, ticks);
    const { error } = await server.exec("advancement grant @a everything");
    server.console("scriptevent je2be:made x");
    const line = await server.waitForLog(one => one.includes("MADE {"), 10_000, "MADE");
    return { made: JSON.parse(line.slice(line.indexOf("MADE ") + 5)), log: [...server.log], advancement: error };
  } finally {
    await bds?.stop();
    rmSync(inspector, { recursive: true, force: true });
  }
}

it("lists the recipes of the installed BDS", () => {
  // After a BDS update: node tools/bedrock-recipe-ids.ts
  expect(JSON.parse(readFileSync(bedrockRecipeIdsFile, "utf8"))).toEqual(readBedrockRecipeIds());
});

it("takes away the vanilla recipes and advancements that a filter blocks, as Java does", async () => {
  await setupJavaGrammar(javaGrammarSources().find(source => source.version === fixedJavaVersion)!);
  const work = mkdtempSync(join(tmpdir(), "je2be-filter-"));
  try {
    const open = join(work, "open"), closed = join(work, "closed");
    writePack(open);
    writePack(closed, [{ namespace: "minecraft", path: "^recipe/" }, { namespace: "minecraft", path: "^advancement/" }]);

    const free = await runJava(open);
    expect(Object.entries(free.made).filter(([, item]) => !item)).toEqual([]);
    expect(free.made).toMatchObject({ table: "minecraft:crafting_table", iron: "minecraft:iron_ingot", strength: "minecraft:strength", firework: "minecraft:firework_rocket" });
    expect(free.advancements).toEqual(expect.arrayContaining(["Stone Age"]));
    const blocked = await runJava(closed);
    expect(blocked.made).toEqual({ ...Object.fromEntries(all.map(([name]) => [name, null])), own: "minecraft:emerald", strength: "minecraft:awkward" });
    expect(blocked.advancements).toEqual([]);
    expect(blocked.grant).toContain("Can't find element 'minecraft:story/root' of type 'minecraft:advancement'");

    const out = join(work, "bedrock"), input = join(work, "java");
    cpSync(blocked.world, input, { recursive: true });
    const { chunker } = JSON.parse(readFileSync(new URL("../../tools/servers.json", import.meta.url), "utf8")) as { chunker: { version: string } };
    const report = convertWorld(input, out, {
      java: paths.java, chunkerJar: join(paths.servers, "tools", `chunker-cli-${chunker.version}.jar`),
      rewrite: { commandsJson: paths.commandsReport, blocksJson: paths.blocksReport, mappingsJson: paths.mappings },
    });
    expect(collectWarnings(report).filter(({ code }) => /FILTER|RECIPE/.test(code)).map(({ code, severity, detail }) => [code, severity, detail!.split(": ")[0]])).toEqual([
      ["DP_FILTER_RECIPE", "caution", expect.stringContaining("クラフト")], ["DP_FILTER_ADVANCEMENT", "info", "バニラの進捗"]]);
    expect(report.datapacks.recipes).toEqual({ converted: ["demo:own"], unsupported: 0 });

    const plain = await runBedrock();
    expect(Object.entries(plain.made).filter(([, item]) => !item)).toEqual([]);
    expect(plain.made).toMatchObject({ table: "minecraft:crafting_table", iron: "minecraft:iron_ingot", strength: "%potion.damageBoost.name", own: "minecraft:gold_ingot" });
    const { made, log, advancement } = await runBedrock(out);
    const stays = Object.fromEntries(Object.keys(builtIn).map(name => [name, plain.made[name]]));
    expect(made).toEqual({ ...blocked.made, strength: "%potion.awkward.name", ...stays });
    expect(log.filter(line => /\[(Recipes|Item)\]/.test(line))).toEqual([]);
    expect(advancement).toContain('Unexpected "advancement"');
  } finally { rmSync(work, { recursive: true, force: true }); }
}, 280_000);
