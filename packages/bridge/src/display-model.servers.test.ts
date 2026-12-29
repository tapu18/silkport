import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { collectWarnings, convertWorld, javaGrammarSources, JavaWorld, setupJavaGrammar } from "@je2be/converter";
import { child, CommandParser, deserializeStorage, displayModelProperty, prepareDisplay, serializeCommandIR, toCommandIR, type CommandTreeNode } from "@je2be/core";
import { BedrockServer } from "./bedrock.ts";
import { paths } from "./paths.ts";
import { probe } from "./runtime-probe.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";

const config = JSON.parse(readFileSync(new URL("../../../tools/servers.json", import.meta.url), "utf8")) as {chunker: {version: string}; java: {version: string}};
const chunkerJar = join(paths.servers, "tools", `chunker-cli-${config.chunker.version}.jar`);
const functionCommand = "function display:spawn";
const changeCommand = "function display:change", hideCommand = "function display:hide";
const pickCommand = "function display:pick", clearCommand = "function display:clear";
const summoned = [
  'execute positioned 8 -50 8 run summon block_display ~ ~ ~ {Tags:["upper"],block_state:{id:"minecraft:oak_slab",properties:{type:"top",waterlogged:"false"}},transformation:{translation:[0.25f,0.5f,0f],scale:[1f,2f,1f],left_rotation:[0f,1f,0f,0f],right_rotation:[0f,0f,0f,1f]}}',
  'summon item_display 12 -50 8 {Tags:["unsupported"],item:{id:"minecraft:shield",count:1}}',
];
const placed = [
  'summon item_display 2 -50 8 {Tags:["as_apple"],item:{id:"minecraft:shield",count:1,components:{"minecraft:item_model":"minecraft:apple"}}}',
  'summon item_display 4 -50 8 {Tags:["sword"],item:{id:"minecraft:diamond_sword",count:1,components:{"minecraft:custom_data":{probe:7s},"minecraft:custom_model_data":{floats:[1f]}}}}',
  'summon block_display 6 -50 8 {Tags:["log"],block_state:{id:"minecraft:oak_log",properties:{axis:"x"}}}',
  // Empty until a command copies an item from storage (#1905).
  'summon item_display 14 -50 8 {Tags:["slot"],transformation:{translation:[0f,0f,0f],scale:[0.5f,0.5f,0.5f],left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f]}}',
];

// The Bedrock texture of each concrete, from Mojang's bedrock-samples (#1906).
const concrete: Record<string, string> = {
  white: "white", orange: "orange", magenta: "magenta", light_blue: "light_blue", yellow: "yellow", lime: "lime", pink: "pink", gray: "gray",
  light_gray: "silver", cyan: "cyan", purple: "purple", blue: "blue", brown: "brown", green: "green", red: "red", black: "black",
};
const concreteTags = Object.keys(concrete).map(color => `concrete_${color}`);
placed.push(...Object.keys(concrete).map((color, i) =>
  `summon item_display ${i % 8 * 2} -50 ${i < 8 ? 4 : 12} {Tags:["concrete_${color}"],item:{id:"minecraft:${color}_concrete",count:1},transformation:{translation:[0f,0f,0f],scale:[0.5f,0.5f,0.125f],left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f]}}`));
const contentErrors = (bds: BedrockServer) =>
  bds.log.filter(line => /^\[[^\]]+ ERROR\]\s+\[[^\]]+\]/.test(line) || /^\[[^\]]+\]\s*\[error\]/i.test(line));

interface Snapshot { id: string; tag: string; type: string; model: number | null; nbt: string }

it("converts saved and summoned display models and reads back model selections and typed NBT after BDS restart", async () => {
  const datapack = {functions: {"display:spawn": [...summoned, "return 1"],
    "display:change": [
      'data modify entity @e[tag=as_apple,limit=1] item set value {id:"minecraft:iron_ingot",count:1}',
      'data modify entity @e[tag=log,limit=1] block_state set value {id:"minecraft:stone"}',
      'data modify entity @e[tag=sword,limit=1] item.id set value "minecraft:shield"',
      'data modify entity @e[tag=sword,limit=1] item.id set value "minecraft:diamond_sword"',
      'data modify entity @e[tag=sword,limit=1] transformation.translation set value [0f,1f,0f]',
      "return 1",
    ],
    "display:hide": ['data remove entity @e[tag=as_apple,limit=1] item', "return 1"],
    "display:pick": [
      'data modify storage display:q all set value [{part:{id:"minecraft:iron_ingot"}},{part:{id:"minecraft:diamond"}},{part:{id:"minecraft:stick"}}]',
      "execute store result storage display:q pick.index int 1 run random value 0..2",
      "function display:show with storage display:q pick",
      "return 1",
    ],
    "display:show": ["$data modify entity @e[tag=slot,limit=1] item set from storage display:q all[$(index)].part"],
    "display:clear": ["data modify entity @e[tag=slot,limit=1] item set value {}", "return 1"],
  }};
  const dir = mkdtempSync(join(paths.servers, "display-model-"));
  let bds: BedrockServer | undefined;
  try {
    const grammar = javaGrammarSources().find(source => source.version === config.java.version);
    if (!grammar) throw Error("fixed Java grammar source missing");
    await setupJavaGrammar(grammar);
    const java = await startScenarioJava(datapack);
    const worldDir = java.worldDirectory;
    const normalized = new Map<string, ReturnType<typeof prepareDisplay>>();
    try {
      await loadScenarioDatapack(java, datapack, []);
      for (const command of placed) expect(await java.exec(command)).toContain("Summoned");
      expect(await java.exec(functionCommand)).toContain("Running function");
      await java.dump({});
      for (const entity of new JavaWorld(worldDir).entities("minecraft:overworld")) {
        const type = child(entity, "id");
        const tags = child(entity, "Tags");
        const first = tags?.type === "list" ? tags.value[0] : undefined;
        if (type?.type === "string" && first?.type === "string" && type.value.endsWith("_display")) {
          normalized.set(first.value, prepareDisplay(type.value, entity));
        }
      }
      expect([...normalized.keys()].sort()).toEqual([...concreteTags, "as_apple", "log", "slot", "sword", "unsupported", "upper"].sort());
      for (const tag of ["upper", "unsupported"]) expect(await java.exec(`kill @e[tag=${tag}]`)).toContain("Killed");
      expect(await java.exec(`setblock 10 -60 8 minecraft:command_block{Command:'summon block_display ~ ~ ~ {block_state:"minecraft:dirt"}'}`))
        .toContain("Changed the block");
    } finally { await java.stop(); }

    const out = join(dir, "converted");
    const report = convertWorld(worldDir, out, {java: paths.java, chunkerJar,
      rewrite: {commandsJson: paths.commandsReport, blocksJson: paths.blocksReport, mappingsJson: paths.mappings},
    });
    const warnings = collectWarnings(report);
    expect(warnings).toEqual(expect.arrayContaining([
      expect.objectContaining({code: "CMD_DISPLAY_MODEL", detail: expect.stringContaining("minecraft:shield")}),
      expect.objectContaining({code: "CMD_DISPLAY_MODEL", detail: expect.stringContaining("transformation.left_rotation")}),
      expect.objectContaining({code: "ENTITY_DISPLAY_APPEARANCE", detail: expect.stringContaining("minecraft:custom_model_data")}),
    ]));
    const resource = join(out, "resource_packs", "je2be_display");
    const manifest = JSON.parse(readFileSync(join(resource, "manifest.json"), "utf8"));
    expect(JSON.parse(readFileSync(join(out, "world_resource_packs.json"), "utf8")))
      .toContainEqual({pack_id: manifest.header.uuid, version: manifest.header.version});

    const pack = join(out, "behavior_packs", "je2be_init");
    const bpManifestPath = join(pack, "manifest.json");
    const bpManifest = JSON.parse(readFileSync(bpManifestPath, "utf8"));
    expect(bpManifest.dependencies).toContainEqual({uuid: manifest.header.uuid, version: manifest.header.version});
    bpManifest.modules[0].entry = "scripts/probe.js";
    writeFileSync(bpManifestPath, JSON.stringify(bpManifest));

    const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
    const runs = Object.fromEntries([functionCommand, changeCommand, hideCommand, pickCommand, clearCommand].map(command => {
      const parsed = parser.parse(command);
      if (!parsed.ok) throw Error(parsed.error.message);
      return [command, serializeCommandIR({grammarVersion: config.java.version, textFormat: "snbt", ir: toCommandIR(command, parsed.nodes)})];
    }));
    writeFileSync(join(pack, "scripts", "probe.js"), `
import { session, deserializeCommandIR } from "./main.js";
import { system, world } from "@minecraft/server";
system.afterEvents.scriptEventReceive.subscribe(event => {
  if (event.id !== "je2be:probe") return;
  const req = JSON.parse(event.message);
  try {
    const result = req.op === "run" ? session.execute(deserializeCommandIR(${JSON.stringify(runs)}[req.command]).document.ir).core
      : world.getDimension("overworld").getEntities().filter(e => /^je2be:(block|item)_display$/.test(e.typeId)).map(e => ({
        id: e.id, tag: e.getTags()[0], type: e.typeId, model: e.getProperty(${JSON.stringify(displayModelProperty)}) ?? null,
        nbt: e.getDynamicProperty("je2be:display_nbt"),
      })).sort((a, b) => a.tag.localeCompare(b.tag));
    console.warn("JE2BE_PROBE " + JSON.stringify({id: req.id, ok: true, result}));
  } catch (error) {
    console.warn("JE2BE_PROBE " + JSON.stringify({id: req.id, ok: false, error: String(error)}));
  }
});`);

    bds = await BedrockServer.start({world: out, worldSettings: "preserve", betaApis: false});
    await bds.waitForLog(line => line.includes("[je2be] initialized"), 30_000, "converted world initialized");
    expect(await probe(bds, "run", {command: functionCommand})).toMatchObject({success: true});
    const all = await probe<Snapshot[]>(bds, "snapshot");
    const slabs = all.filter(({tag}) => concreteTags.includes(tag)), before = all.filter(saved => !slabs.includes(saved));
    expect(before.map(({tag, type}) => [tag, type])).toEqual([
      ["as_apple", "je2be:item_display"], ["log", "je2be:block_display"], ["slot", "je2be:item_display"], ["sword", "je2be:item_display"],
      ["unsupported", "je2be:item_display"], ["upper", "je2be:block_display"],
    ]);
    const client = (kind: string) => JSON.parse(readFileSync(join(resource, "entity", `${kind}.entity.json`), "utf8"))["minecraft:client_entity"].description;
    const refs = (kind: string) => client(kind).textures;
    const [apple, log, slot, sword, unsupported, upper] = before as [Snapshot, Snapshot, Snapshot, Snapshot, Snapshot, Snapshot];
    expect(refs("item_display")[`model_${apple.model}`]).toBe("textures/items/apple");
    expect(refs("block_display")[`model_${log.model}`]).toBe("textures/blocks/log_oak");
    expect(refs("block_display")[`model_${log.model}_1`]).toBe("textures/blocks/log_oak_top");
    expect(refs("item_display")[`model_${sword.model}`]).toBe("textures/items/diamond_sword");
    expect(refs("block_display")[`model_${upper.model}`]).toBe("textures/blocks/planks_oak");
    expect(Object.values(refs("block_display"))).toContain("textures/blocks/dirt");
    const cubesOf = (kind: string, key: string) => JSON.parse(readFileSync(join(resource, `models/entity/${kind}.geo.json`), "utf8"))["minecraft:geometry"]
      .find((g: {description: {identifier: string}}) => g.description.identifier === client(kind).geometry[key]).bones[0].cubes;
    const cubes = (key: string) => cubesOf("block_display", key);
    expect(Object.keys(cubes(`model_${log.model}_1`)[0].uv)).toEqual(["east", "west"]);
    expect(cubes(`model_${upper.model}`)).toMatchObject([{origin: [-20, 24, 0], size: [16, 16, 16]}]);
    expect(slabs.map(({tag}) => tag).sort()).toEqual([...concreteTags].sort());
    for (const {tag, model} of slabs) {
      expect(model, tag).toBeGreaterThan(0);
      expect(refs("item_display")[`model_${model}`], tag).toBe(`textures/blocks/concrete_${concrete[tag.replace("concrete_", "")]}`);
      expect(cubesOf("item_display", `model_${model}`), tag).toMatchObject([{origin: [-4, -4, -1], size: [8, 8, 2]}]);
    }
    expect(unsupported.model).toBe(0);
    expect(slot.model).toBe(0);
    for (const saved of all) expect(deserializeStorage(saved.nbt), saved.tag).toEqual(normalized.get(saved.tag));

    // Writes select the models collected from the written values (#890).
    expect(await probe(bds, "run", {command: changeCommand})).toMatchObject({success: true});
    const changed = await probe<Snapshot[]>(bds, "snapshot");
    const model = (tag: string) => changed.find(saved => saved.tag === tag)!.model;
    expect(refs("item_display")[`model_${model("as_apple")}`]).toBe("textures/items/iron_ingot");
    expect(refs("block_display")[`model_${model("log")}`]).toBe("textures/blocks/stone");
    // Written away and back in one tick. No model was generated for its transformation, so the untransformed one stays.
    expect(model("sword")).toBe(sword.model);

    // The item that a macro picks at random from storage has a model of the display's own size (#1905).
    for (let round = 0; round < 6; round++) {
      expect(await probe(bds, "run", {command: pickCommand})).toMatchObject({success: true});
      const shown = (await probe<Snapshot[]>(bds, "snapshot")).find(saved => saved.tag === "slot")!;
      const item = child(deserializeStorage(shown.nbt), "item"), id = child(item, "id")?.value as string;
      expect(["minecraft:iron_ingot", "minecraft:diamond", "minecraft:stick"]).toContain(id);
      expect(refs("item_display")[`model_${shown.model}`]).toBe(id.replace("minecraft:", "textures/items/"));
      expect(cubesOf("item_display", `model_${shown.model}`)).toMatchObject([{origin: [-4, -4, 0], size: [8, 8, 0]}]);
      expect(await probe(bds, "run", {command: clearCommand})).toMatchObject({success: true});
      expect((await probe<Snapshot[]>(bds, "snapshot")).find(saved => saved.tag === "slot")!.model).toBe(0);
    }

    expect(contentErrors(bds)).toEqual([]);
    bds = await bds.restart();
    await expect.poll(() => probe(bds!, "snapshot"), {timeout: 30_000}).toEqual(changed);
    expect(await probe(bds, "run", {command: hideCommand})).toMatchObject({success: true});
    expect((await probe<Snapshot[]>(bds, "snapshot")).find(saved => saved.tag === "as_apple")!.model).toBe(0);
    expect(contentErrors(bds)).toEqual([]);
  } finally {
    await bds?.stop();
    rmSync(dir, {recursive: true, force: true});
  }
}, 180_000);
