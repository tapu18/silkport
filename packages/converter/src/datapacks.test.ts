import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { frameStructures } from "./frame-structures.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import AdmZip from "adm-zip";
import { zipSync } from "fflate";
import { autoUpdateLoss, CommandParser, damageTypeUnsupported, defaultExecutionContext, loadDatapacks, deserializeCommandIR, executeCommand, frameStructureId, mapLook, MappingLookup, nbt, nbtToPlain, numberFormatLoss, readNbt, readSnbtCompound, plainFrameItem, renderTypeLoss, StringReader, RuntimeState, toCommandIR, type CommandIR, rewriteNativeCommand, writeNbt, type NbtTag, type PlacedEntity } from "@je2be/core";
import { clickText } from "@je2be/core/host";
import { describe, expect, it, vi } from "vitest";
import { collectDatapacks } from "./datapacks.ts";
import { classifyReason, collectWarnings } from "./convert-report.ts";
import type { ConvertReport } from "./convert.ts";
import { readDatapackDirectory, readDatapackZip, ZIP_MAX_BYTES } from "./zip.ts";

vi.mock("@je2be/core", async (importOriginal) => {
  const core = await importOriginal<typeof import("@je2be/core")>();
  return { ...core, rewriteNativeCommand: vi.fn(core.rewriteNativeCommand) };
});
vi.mock("./vanilla-recipes.ts", () => ({ loadVanillaRecipes: () => ({ recipes: new Map(), itemTags: new Map(), files: ["advancement/story/root.json"] }) }));
vi.mock("./block-defaults.ts", () => ({ loadBlockDefaults: () => () => undefined }));
vi.mock("./entity-type-tags.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("./entity-type-tags.ts")>(),
  collectEntityTypeTags: () => undefined,
}));
vi.mock("./block-tags.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("./block-tags.ts")>(),
  readBlockTags: () => ({ error: "タグを読み取れない" }),
}));
vi.mock("./java-grammars.ts", async (importOriginal) => ({
  ...await importOriginal<typeof import("./java-grammars.ts")>(),
  fixedJavaDataVersion: 1,
  loadJavaGrammars: () => [
    { version: "test", dataVersion: 1, packFormat: 42, textFormat: "json", source: { functionDirectory: "function" } },
    { version: "1.20.4", dataVersion: 3700, packFormat: 26, textFormat: "json", commandsPath: "/grammars/1.20.4/commands.json", source: { functionDirectory: "functions" } },
    { version: "1.21.4", dataVersion: 4189, packFormat: 61, textFormat: "json", commandsPath: "/grammars/1.21.4/commands.json", source: { functionDirectory: "function" } },
    { version: "1.21.5", dataVersion: 4325, packFormat: 71, textFormat: "snbt", commandsPath: "/grammars/1.21.5/commands.json", source: { functionDirectory: "function" } },
  ],
  loadGrammarTree: () => ({ type: "root", children: {
    scoreboard: {type: "literal", children: {players: {type: "literal", children: {display: {type: "literal", children: {name: {type: "literal", children: {
      targets: {type: "argument", parser: "minecraft:score_holder", children: {objective: {type: "argument", parser: "minecraft:objective", children: {
        name: {type: "argument", parser: "minecraft:component", executable: true},
      }}}},
    }}, numberformat: {type: "literal", children: {
      targets: {type: "argument", parser: "minecraft:score_holder", children: {objective: {type: "argument", parser: "minecraft:objective", executable: true, children: {
        blank: {type: "literal", executable: true},
      }}}},
    }}}},
    list: {type: "literal", children: {target: {type: "argument", parser: "minecraft:score_holder", executable: true}}},
    reset: {type: "literal", children: {targets: {type: "argument", parser: "minecraft:score_holder", executable: true, children: {
      objective: {type: "argument", parser: "minecraft:objective", executable: true},
    }}}},
    operation: {type: "literal", children: {targets: {type: "argument", parser: "minecraft:score_holder", children: {targetObjective: {type: "argument", parser: "minecraft:objective", children: {
      operation: {type: "argument", parser: "minecraft:operation", children: {source: {type: "argument", parser: "minecraft:score_holder", children: {
        sourceObjective: {type: "argument", parser: "minecraft:objective", executable: true},
      }}}},
    }}}}}},
    }}, objectives: {type: "literal", children: {add: {type: "literal", children: {objective: {type: "argument", parser: "brigadier:string", properties: {type: "word"}, children: {
      criteria: {type: "argument", parser: "minecraft:objective_criteria", executable: true, children: {displayName: {type: "argument", parser: "minecraft:component", executable: true}}},
    }}}}, modify: {type: "literal", children: {objective: {type: "argument", parser: "minecraft:objective", children: {numberformat: {type: "literal", children: {
      blank: {type: "literal", executable: true},
      fixed: {type: "literal", children: {contents: {type: "argument", parser: "minecraft:component", executable: true}}},
      styled: {type: "literal", children: {style: {type: "argument", parser: "minecraft:style", executable: true}}},
    }}, rendertype: {type: "literal", children: {hearts: {type: "literal", executable: true}}},
    displayautoupdate: {type: "literal", children: {value: {type: "argument", parser: "brigadier:bool", executable: true}}}}}}}}}}},
    function: {type: "literal", children: {name: {type: "argument", parser: "minecraft:function", executable: true}}},
    attribute: {type: "literal", children: {target: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "single"}, children: {
      attribute: {type: "argument", parser: "minecraft:resource", properties: {registry: "minecraft:attribute"}, children: {
        base: {type: "literal", children: {set: {type: "literal", children: {value: {type: "argument", parser: "brigadier:double", executable: true}}}, reset: {type: "literal", executable: true}}},
        modifier: {type: "literal", children: {remove: {type: "literal", children: {id: {type: "argument", parser: "minecraft:resource_location", executable: true}}}}},
      }},
    }}}},
    bossbar: {type: "literal", children: {
      add: {type: "literal", children: {id: {type: "argument", parser: "minecraft:resource_location", children: {name: {type: "argument", parser: "minecraft:component", executable: true}}}}},
      set: {type: "literal", children: {id: {type: "argument", parser: "minecraft:resource_location", children: {value: {type: "literal", children: {value: {type: "argument", parser: "brigadier:integer", executable: true}}}}}}},
    }},
    effect: {type: "literal", children: {
      give: {type: "literal", children: {targets: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "multiple"}, children: {
        effect: {type: "argument", parser: "minecraft:resource", properties: {registry: "minecraft:mob_effect"}, executable: true, children: {seconds: {type: "argument", parser: "brigadier:integer", executable: true, children: {
          amplifier: {type: "argument", parser: "brigadier:integer", executable: true, children: {hideParticles: {type: "argument", parser: "brigadier:bool", executable: true}}},
        }}}},
      }}}},
      clear: {type: "literal", executable: true, children: {targets: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "multiple"}, executable: true, children: {
        effect: {type: "argument", parser: "minecraft:resource", properties: {registry: "minecraft:mob_effect"}, executable: true},
      }}}},
    }},
    team: {type: "literal", children: {list: {type: "literal", children: {team: {type: "argument", parser: "minecraft:team", executable: true}}}}},
    setblock: {type: "literal", children: {pos: {type: "argument", parser: "minecraft:block_pos", children: {block: {type: "argument", parser: "minecraft:block_state", executable: true}}}}},
    data: {type: "literal", children: {merge: {type: "literal", children: {entity: {type: "literal", children: {target: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "single"}, children: {
      nbt: {type: "argument", parser: "minecraft:nbt_compound_tag", executable: true},
    }}}}}}, modify: {type: "literal", children: {storage: {type: "literal", children: {target: {type: "argument", parser: "minecraft:resource_location", children: {
      targetPath: {type: "argument", parser: "minecraft:nbt_path", children: {set: {type: "literal", children: {value: {type: "literal", children: {
        value: {type: "argument", parser: "minecraft:nbt_tag", executable: true},
      }}}}}},
    }}}}, block: {type: "literal", children: {targetPos: {type: "argument", parser: "minecraft:block_pos", children: {
      targetPath: {type: "argument", parser: "minecraft:nbt_path", children: {set: {type: "literal", children: {value: {type: "literal", children: {
        value: {type: "argument", parser: "minecraft:nbt_tag", executable: true},
      }}}}}},
    }}}}, entity: {type: "literal", children: {target: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "single"}, children: {
      targetPath: {type: "argument", parser: "minecraft:nbt_path", children: {set: {type: "literal", children: {value: {type: "literal", children: {
        value: {type: "argument", parser: "minecraft:nbt_tag", executable: true},
      }}, from: {type: "literal", children: {
        entity: {type: "literal", children: {source: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "single"}, executable: true, children: {sourcePath: {type: "argument", parser: "minecraft:nbt_path", executable: true}}}}},
        storage: {type: "literal", children: {source: {type: "argument", parser: "minecraft:resource_location", children: {sourcePath: {type: "argument", parser: "minecraft:nbt_path", executable: true}}}}},
      }}}}}},
    }}}}}}}},
    kill: {type: "literal", executable: true, children: {targets: {type: "argument", parser: "minecraft:entity", properties: {type: "entities", amount: "multiple"}, executable: true}}},
    summon: {type: "literal", children: {entity: {type: "argument", parser: "minecraft:resource_location", executable: true, children: {
      pos: {type: "argument", parser: "minecraft:vec3", children: {nbt: {type: "argument", parser: "minecraft:nbt_compound_tag", executable: true}}},
    }}}},
    execute: { type: "literal", children: {
      run: { type: "literal" },
      as: { type: "literal", children: { targets: { type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "multiple" }, redirect: ["execute"] } } },
      at: { type: "literal", children: { targets: { type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "multiple" }, redirect: ["execute"] } } },
      positioned: { type: "literal", children: { over: { type: "literal", children: { heightmap: { type: "argument", parser: "minecraft:heightmap", redirect: ["execute"] } } } } },
      summon: { type: "literal", children: { entity: { type: "argument", parser: "minecraft:resource", properties: { registry: "minecraft:entity_type" }, redirect: ["execute"] } } },
      in: { type: "literal", children: { dimension: { type: "argument", parser: "minecraft:dimension", redirect: ["execute"] } } },
      unless: { type: "literal", children: { block: { type: "literal", children: { pos: { type: "argument", parser: "minecraft:block_pos", children: { block: { type: "argument", parser: "minecraft:block_predicate", executable: true, redirect: ["execute"] } } } } }, dimension: { type: "literal", children: { dimension: { type: "argument", parser: "minecraft:dimension", executable: true, redirect: ["execute"] } } } } },
      if: { type: "literal", children: { entity: { type: "literal", children: { entities: { type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "multiple" }, executable: true, redirect: ["execute"] } } }, dimension: { type: "literal", children: { dimension: { type: "argument", parser: "minecraft:dimension", executable: true, redirect: ["execute"] } } }, data: { type: "literal", children: { entity: { type: "literal", children: { source: {
        type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "single" },
        children: { path: { type: "argument", executable: true, parser: "minecraft:nbt_path", redirect: ["execute"] } },
      } } } } } } },
    } },
    place: {type: "literal", children: {template: {type: "literal", children: {
      template: {type: "argument", parser: "minecraft:resource_location", executable: true, children: {
        pos: {type: "argument", parser: "minecraft:block_pos", executable: true, children: {
          rotation: {type: "argument", parser: "minecraft:template_rotation", executable: true, children: {
            mirror: {type: "argument", parser: "minecraft:template_mirror", executable: true, children: {
              integrity: {type: "argument", parser: "brigadier:float", properties: {min: 0, max: 1}, executable: true, children: {
                seed: {type: "argument", parser: "brigadier:integer", executable: true, children: {
                  strict: {type: "literal", executable: true},
                }},
              }},
            }},
          }},
        }},
      }},
    }}}},
    say: { type: "literal", executable: true },
    return: { type: "literal", children: { run: { type: "literal" } } },
    particle: {type: "literal", children: {name: {type: "argument", parser: "minecraft:particle", executable: true, children: {pos: {type: "argument", parser: "minecraft:vec3", executable: true}}}}},
    fill: {type: "literal", children: {from: {type: "argument", parser: "minecraft:block_pos", children: {to: {type: "argument", parser: "minecraft:block_pos", children: {
      block: {type: "argument", parser: "minecraft:block_state", children: {replace: {type: "literal", children: {filter: {type: "argument", parser: "minecraft:block_predicate", executable: true}}}}},
    }}}}}},
    recipe: {type: "literal", children: Object.fromEntries(["give", "take"].map(action => [action, {type: "literal", children: {targets: {type: "argument", parser: "minecraft:entity", properties: {type: "players", amount: "multiple"}, children: {
      "*": {type: "literal", executable: true}, recipe: {type: "argument", parser: "minecraft:resource_key", properties: {registry: "minecraft:recipe"}, executable: true},
    }}}}]))},
    clear: {type: "literal", children: {targets: {type: "argument", parser: "minecraft:entity", children: {
      item: {type: "argument", parser: "minecraft:item_predicate", executable: true},
    }}}},
    weather: { type: "literal", children: { rain: { type: "literal", executable: true } } },
    forceload: { type: "literal", children: {
      add: { type: "literal", children: { from: { type: "argument", parser: "minecraft:column_pos", executable: true, children: { to: { type: "argument", parser: "minecraft:column_pos", executable: true } } } } },
      remove: { type: "literal", children: { all: { type: "literal", executable: true }, from: { type: "argument", parser: "minecraft:column_pos", executable: true, children: { to: { type: "argument", parser: "minecraft:column_pos", executable: true } } } } },
      query: { type: "literal", executable: true },
    } },
    spawnpoint: { type: "literal", children: { targets: { type: "argument", parser: "minecraft:entity", properties: { type: "players", amount: "multiple" }, children: {
      pos: { type: "argument", parser: "minecraft:block_pos", executable: true, children: { rotation: { type: "argument", parser: "minecraft:rotation", executable: true } } },
    } } } },
    spectate: { type: "literal", executable: true, children: { target: { type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "single" }, executable: true } } },
    damage: { type: "literal", children: { target: { type: "argument", parser: "minecraft:entity", properties: { type: "entities", amount: "single" }, children: { amount: { type: "argument", parser: "brigadier:float", properties: { min: 0 }, executable: true, children: { damageType: { type: "argument", parser: "minecraft:resource", properties: { registry: "minecraft:damage_type" }, executable: true } } } } } } },
    swing: { type: "literal", executable: true },
    tellraw: { type: "literal", children: { targets: {
      type: "argument", parser: "minecraft:entity", children: { message: { type: "argument", parser: "minecraft:component", executable: true } },
    } } },
    loot: { type: "literal", children: { replace: { type: "literal", children: { entity: { type: "literal", children: { entities: { type: "argument", parser: "minecraft:entity", children: { slot: { type: "argument", parser: "minecraft:item_slot", children: {
      loot: { type: "literal", children: { loot_table: { type: "argument", parser: "minecraft:loot_table", executable: true } } },
    } } } } } } } }, spawn: { type: "literal", children: { pos: { type: "argument", parser: "minecraft:vec3", children: {
      loot: { type: "literal", children: { loot_table: { type: "argument", parser: "minecraft:loot_table", executable: true } } },
      kill: { type: "literal", children: { target: { type: "argument", parser: "minecraft:entity", executable: true } } },
    } } } } } },
    give: { type: "literal", children: { targets: {
      type: "argument", parser: "minecraft:entity", children: { item: { type: "argument", parser: "minecraft:item_stack", executable: true } },
    } } },
  } }),
}));

it("collects enabled folder and zip functions and tags in saved order and reports omissions", () => {
  const world = mkdtempSync(join(tmpdir(), "je2be-packs-"));
  try {
    const strings = (values: string[]): NbtTag => ({ type: "list", elementType: "string", value: values.map(value => ({ type: "string", value })) });
    const compound = (entries: [string, NbtTag][]): NbtTag & { type: "compound" } => ({ type: "compound", value: new Map(entries) });
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: compound([["Data", compound([["DataVersion", { type: "int", value: 4189 }], ["DataPacks", compound([["Enabled", strings(["vanilla", "file/one", "file/two.zip"])], ["Disabled", strings(["file/off"])]] )]])]]) }, "java")));
    const folder = join(world, "datapacks", "one");
    mkdirSync(join(folder, "data", "demo", "function"), { recursive: true });
    mkdirSync(join(folder, "data", "minecraft", "tags", "function"), { recursive: true });
    mkdirSync(join(folder, "data", "demo", "advancement"), { recursive: true });
    writeFileSync(join(folder, "pack.mcmeta"), JSON.stringify({ pack: { min_format: 42, max_format: 42 } }));
    writeFileSync(join(folder, "data", "demo", "function", "a.mcfunction"), "# comment\nsay\n");
    writeFileSync(join(folder, "data", "minecraft", "tags", "function", "load.json"), JSON.stringify({ values: ["demo:a"] }));
    writeFileSync(join(folder, "data", "demo", "advancement", "a.json"), '{"criteria":{"first":{"trigger":"minecraft:impossible"}}}');
    writeFileSync(join(folder, "data", "demo", "advancement", "bad.json"), "{}");
    mkdirSync(join(folder, "data", "demo", "predicate"), {recursive: true});
    writeFileSync(join(folder, "data", "demo", "predicate", "a.json"), '{"condition":"minecraft:random_chance","chance":1}');
    writeFileSync(join(folder, "data", "demo", "predicate", "bad.json"), '{"condition":"minecraft:inverted","term":{"condition":"minecraft:weather_check","raining":true}}');
    const zip = new AdmZip();
    zip.addFile("pack.mcmeta", Buffer.from(JSON.stringify({
      pack: { pack_format: 42 },
      overlays: { entries: [{ directory: "extra", formats: 61 }] },
      filter: { block: [{ namespace: "minecraft", path: "^advancements?/.*" }] },
    })));
    zip.addFile("data/demo/function/b.mcfunction", Buffer.from("invalid\n"));
    zip.addFile("extra/data/demo/function/b.mcfunction", Buffer.from("say\n"));
    zip.addFile("data/minecraft/tags/function/tick.json", Buffer.from('{"replace":true,"values":["demo:b"]}'));
    zip.addFile("data/demo/advancement/a.json", Buffer.from('{"criteria":{"second":{"trigger":"minecraft:impossible"}},"rewards":{"function":"demo:b"}}'));
    zip.addFile("data/demo/predicate/a.json", Buffer.from('{"type":"minecraft:random_chance","chance":0}'));
    zip.writeZip(join(world, "datapacks", "two.zip"));
    const result = collectDatapacks(world);
    expect(result.report).toEqual({ functions: 2, omitted: [], nativeLines: { delegated: 0, undelegated: 0 }, diagnostics: [
      {pack: "one", path: "data/demo/advancement/bad.json", reason: "invalid advancement definition"},
      {pack: "one", path: "data/demo/predicate/bad.json", reason: "predicate unsupported", error: "unsupported condition minecraft:weather_check"},
      {pack: "two.zip", path: "pack.mcmeta", reason: "pack filter vanilla advancements", error: 'バニラの進捗: 遮断ルール [{"namespace":"minecraft","path":"^advancements?/.*"}]'},
    ] });
    expect(result.packs.map(p => p.name)).toEqual(["one", "two.zip"]);
    // demo:a starts with a comment; demo:b has its command on the first line (#905).
    expect(result.packs.map(p => p.functionLines)).toEqual([{"demo:a": [[0, 2]]}, undefined]);
    expect(result.packs[0]!.advancements?.["demo:a"]).toEqual({criteria: ["first"], requirements: [["first"]]});
    expect(result.packs[1]!.advancements?.["demo:a"]).toEqual({criteria: ["second"], requirements: [["second"]], reward: "demo:b"});
    const predicateState = new RuntimeState();
    loadDatapacks(predicateState, JSON.parse(JSON.stringify({schemaVersion: 1, packs: result.packs})));
    expect(predicateState.predicates.evaluate("demo:a", defaultExecutionContext())).toBe(false);
    expect(predicateState.predicates.evaluate("demo:bad", defaultExecutionContext())).toContain("unsupported condition");
    expect(result.packs[0]!.tags["minecraft:load"]).toEqual({ values: ["demo:a"] });
    expect(result.packs[1]!.tags["minecraft:tick"]).toEqual({ replace: true, values: ["demo:b"] });
    expect(deserializeCommandIR(result.packs[0]!.functions["demo:a"]![0]!)).toMatchObject({ ok: true, document: { grammarVersion: "1.21.4", ir: { source: "say" } } });
    const blocksJson = join(world, "blocks.json");
    writeFileSync(blocksJson, "{}");
    const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: []});
    expect(collectDatapacks(world, {mappings, blocksJson}).nativeCommands).toEqual([["say", "say"]]);
    // Java reads the pack with the world's version whatever pack.mcmeta declares (#629).
    writeFileSync(join(folder, "pack.mcmeta"), JSON.stringify({ pack: { pack_format: 999 } }));
    const unknown = collectDatapacks(world);
    expect(unknown.packs[0]).toMatchObject({ grammar: "1.21.4", functions: { "demo:a": [expect.any(String)] } });
    expect(unknown.report.diagnostics.filter(d => d.pack === "one" && d.path === "pack.mcmeta")).toEqual([]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("selects 1.20.4 for a saved world and its legacy data pack", () => {
  const world = mkdtempSync(join(tmpdir(), "je2be-1204-"));
  try {
    const compound = (entries: [string, NbtTag][]): NbtTag & { type: "compound" } => ({ type: "compound", value: new Map(entries) });
    const enabled: NbtTag = { type: "list", elementType: "string", value: [{ type: "string", value: "file/old" }] };
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: compound([["Data", compound([["DataVersion", { type: "int", value: 3700 }], ["DataPacks", compound([["Enabled", enabled], ["Disabled", { type: "list", elementType: "string", value: [] }]])]])]]) }, "java")));
    const pack = join(world, "datapacks", "old");
    mkdirSync(join(pack, "data", "demo", "functions"), { recursive: true });
    const advancements = join(pack, "data", "demo", "advancements");
    mkdirSync(advancements);
    mkdirSync(join(pack, "data", "demo", "predicates"));
    writeFileSync(join(pack, "data", "demo", "predicates", "legacy.json"), '[{"condition":"minecraft:random_chance","chance":1}]');
    writeFileSync(join(advancements, "legacy.json"), '{"criteria":{"flag":{"trigger":"minecraft:impossible"}}}');
    writeFileSync(join(pack, "pack.mcmeta"), JSON.stringify({ pack: { pack_format: 26 } }));
    const dir = join(pack, "data", "demo", "functions");
    writeFileSync(join(dir, "a.mcfunction"), "give @s stick{foo:1b}\n");
    writeFileSync(join(dir, "unsupported.mcfunction"), "  give @s stick{RepairCost:1}\n");
    const result = collectDatapacks(world);
    expect(result.packs[0]!.predicates?.["demo:legacy"]).toEqual({kind: "all", terms: [{kind: "random", chance: 1}]});
    expect(result.packs[0]).toMatchObject({ grammar: "1.20.4", advancements: {"demo:legacy": {criteria: ["flag"], requirements: [["flag"]]}} });
    const decoded = deserializeCommandIR(result.packs[0]!.functions["demo:a"]![0]!);
    expect(decoded).toMatchObject({ ok: true, document: { grammarVersion: "1.20.4", ir: { command: { nodes: [
      expect.anything(), { value: { kind: "item", components: [{ key: "minecraft:custom_data" }] } },
    ] } } } });
    if (decoded.ok) expect(decoded.document.ir.command?.nodes[1]?.value).not.toHaveProperty("legacyTag");
    // Java reads the line, so the function stays and only this line fails (#1384).
    expect(result.packs[0]!.functions["demo:unsupported"]).toHaveLength(1);
    expect(result.report.diagnostics).toEqual([{
      pack: "old", path: "data/demo/functions/unsupported.mcfunction:1",
      reason: expect.stringContaining("1.20.4 → 1.20.5"), start: 10, end: 29, command: "give @s stick{RepairCost:1}",
    }]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: []});
const strings = (values: string[]): NbtTag => ({ type: "list", elementType: "string", value: values.map(value => ({ type: "string", value })) });
const compound = (entries: [string, NbtTag][]): NbtTag & { type: "compound" } => ({ type: "compound", value: new Map(entries) });
/**
 * A world with enabled folder packs: name → [pack_format, function directory, files]. Without a DataVersion
 * each pack's grammar falls back to its own pack_format (#629).
 */
function packWorld(packs: [string, number, string, Record<string, string>][], dataVersion: number | null = 1): string {
  const world = mkdtempSync(join(tmpdir(), "je2be-native-"));
  writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: compound([["Data", compound([...(dataVersion === null ? [] : [["DataVersion", { type: "int", value: dataVersion }] as [string, NbtTag]]), ["DataPacks", compound([["Enabled", strings([...new Set(packs.map(([name]) => `file/${name}`))])], ["Disabled", strings([])]])]])]]) }, "java")));
  for (const [name, format, directory, files] of packs) {
    const dir = join(world, "datapacks", name, "data", "demo", directory);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(world, "datapacks", name, "pack.mcmeta"), JSON.stringify({ pack: { pack_format: format } }));
    for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  }
  return world;
}

it.each([
  {version: 1, format: 42, dir: "function", structures: "structure"},
  {version: 3700, format: 26, dir: "functions", structures: "structures"},
])("selects the last enabled pack structure and reports failed place template lines ($structures)", ({version, format, dir, structures}) => {
  const place = "place template demo:room";
  const lines = [place, "place template demo:missing", "place template demo:invalid",
    `${place} ~ ~ ~ none none 0.5`, `${place} ~ ~ ~ none none 1 123 strict`];
  const world = packWorld([["base", format, dir, {"a.mcfunction": lines.join("\n")}]], version);
  const template = (palette: string, block = "{pos:[0,0,0],state:0}", entities = "[]") =>
    gzipSync(writeNbt({name: "", tag: readSnbtCompound(new StringReader(
      `{size:[1,1,1],palette:[${palette}],blocks:[${block}],entities:${entities}}`,
    ))}, "java"));
  try {
    const folder = join(world, "datapacks", "base", "data", "demo", structures);
    mkdirSync(folder);
    writeFileSync(join(folder, "room.nbt"), template('{Name:"demo:unknown"}'));
    writeFileSync(join(folder, "invalid.nbt"), template('{Name:"demo:unknown",Properties:{state:"unknown"}}',
      '{pos:[0,0,0],state:0,nbt:{}}', "[{}]"));

    const zip = new AdmZip();
    zip.addFile("pack.mcmeta", Buffer.from(JSON.stringify({pack: {pack_format: format}})));
    zip.addFile(`data/demo/${structures}/room.nbt`, template('{id:"minecraft:iron_block"}'));
    zip.writeZip(join(world, "datapacks", "override.zip"));
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({name: "", tag: nbt.compound({Data: nbt.compound({
      DataVersion: nbt.int(version),
      DataPacks: nbt.compound({Enabled: strings(["vanilla", "file/base", "file/override.zip"]), Disabled: strings([])}),
    })})}, "java")));
    const withIron = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}},
      blocks: [{java: {id: "minecraft:iron_block", states: {}}, bedrock: {id: "minecraft:iron_block", states: {}}}], items: []});
    const result = collectDatapacks(world, {mappings: withIron, blocksJson: ""});
    const assets = [...result.templates!.assets];
    expect(assets).toHaveLength(1);
    const [[name, bytes]] = assets as [[string, Uint8Array]];
    expect(nbtToPlain(readNbt(bytes, "bedrock").tag)).toMatchObject({
      size: [1, 1, 1], structure: {palette: {default: {block_palette: [{name: "minecraft:iron_block"}]}}},
    });
    expect(result.nativeCommands).toEqual([[place, `execute positioned ~ ~ ~ run structure load ${name} ~ ~ ~ 0_degrees none`]]);
    const details = result.report.diagnostics.map(d => d.error);
    expect(details).toEqual([
      expect.stringContaining("構造物ファイルがない: demo:missing"), expect.stringContaining("構造物内エンティティ"),
      expect.stringContaining("integrity < 1.0"), expect.stringContaining("strict"),
    ]);
    expect(details[1]).toContain("ブロックエンティティの NBT は未対応");
    expect(details[1]).toContain('demo:unknown {"state":"unknown"}');
    expect(result.report.omitted).toEqual([]);
    const warnings = collectWarnings({
      scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report,
    } as unknown as ConvertReport);
    expect(warnings.map(warning => warning.detail)).toEqual(details);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it.each([
  { name: "absent", filter: undefined, expected: undefined },
  { name: "empty", filter: { block: [] }, expected: undefined },
  { name: "nonempty", filter: { block: [{ namespace: "minecraft", path: "^advancements?/.*" }] },
    expected: 'バニラの進捗: 遮断ルール [{"namespace":"minecraft","path":"^advancements?/.*"}]' },
])("reports only nonempty pack filters from directory packs ($name)", ({ filter, expected }) => {
  const world = packWorld([["one", 42, "function", {}]]);
  try {
    writeFileSync(join(world, "datapacks", "one", "pack.mcmeta"), JSON.stringify({ pack: { pack_format: 42 }, filter }));
    expect(collectDatapacks(world).report.diagnostics).toEqual(expected === undefined ? [] : [
      { pack: "one", path: "pack.mcmeta", reason: "pack filter vanilla advancements", error: expected },
    ]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports function lines whose terminal command has no BE rewrite, per site, and keeps the function", () => {
  const world = packWorld([["one", 42, "function", { "a.mcfunction": "say\n  swing\n", "b.mcfunction": "swing\n" }]]);
  try {
    const result = collectDatapacks(world, { mappings, blocksJson: "" });
    expect(Object.keys(result.packs[0]!.functions)).toEqual(["demo:a", "demo:b"]);
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(2);
    expect(result.nativeCommands).toEqual([["say", "say"]]);
    const site = (path: string, start: number) => ({ pack: "one", path, reason: "native rewrite unsupported", start, end: start + 5, command: "swing", error: "swing の書き換えは未対応" });
    expect(result.report.diagnostics).toEqual([site("data/demo/function/a.mcfunction:2", 2), site("data/demo/function/b.mcfunction:1", 0)]);
    expect(result.report.nativeLines).toEqual({ delegated: 1, undelegated: 2 });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports the limits of forceload lines of functions (#684)", () => {
  const lines = ["forceload add ~ ~", "execute as @a run forceload remove ~ ~ ~20 ~", "forceload add 0 0 159 159", "$forceload add ~$(x) ~", "forceload query", "forceload add 0 0", "forceload remove all"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": lines.join("\n") }]]);
  try {
    const {report} = collectDatapacks(world, { mappings, blocksJson: "" });
    const loss = expect.stringContaining("最大10領域");
    const rows = report.diagnostics.map(({ path, reason, error }) => [path!.split(":")[1], reason, error]);
    expect(rows.sort(([a], [b]) => Number(a) - Number(b))).toEqual([
      ["1", "native rewrite changed", loss], ["2", "native rewrite changed", loss], ["3", "native rewrite changed", expect.stringMatching(/2領域に分ける$/)],
      ["4", "native rewrite changed", loss], ["5", "native rewrite unsupported", expect.stringContaining("query")],
      ["6", "native rewrite changed", loss], ["7", "native rewrite changed", expect.stringContaining("remove_all")],
    ]);
    expect(report.nativeLines).toEqual({ delegated: 0, undelegated: 1 });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports the differences left in delegated lines per site and still delegates them (#835)", () => {
  const touch = expect.stringMatching(/^Java は選択箱（dx・dy・dz）の面に接するだけのエンティティを選ばないが、BE は選ぶ/);
  const text = '{"text":"hi"}';
  // `start` is the first argument of the delegated command, as in the other native line diagnostics.
  const cases: [command: string, start: number, code: string, error: unknown][] = [
    [`tellraw @a[limit=1] ${text}`, 8, "DP_REWRITE_CHANGED", expect.stringContaining("limit=1 の選び方が変わる")],
    [`tellraw @a[x=1,y=2,z=3,dx=0,dy=0,dz=0] ${text}`, 8, "DP_SELECTOR_VOLUME_TOUCH", touch],
    ["spawnpoint @s 1 2 3 90 0", 11, "DP_REWRITE_CHANGED", expect.stringContaining("向きを落とした")],
    ["weather rain", 8, "DP_REWRITE_CHANGED", expect.stringContaining("継続時間")],
    // Only the delegated terminal is rewritten; the runtime evaluates the execute frames itself.
    ["execute as @e[limit=1] run weather rain", 35, "DP_REWRITE_CHANGED", expect.stringContaining("継続時間")],
  ];
  const lines = [...cases.map(([command]) => command), "say"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": lines.join("\n"), "b.mcfunction": "  weather rain\n" }]]);
  try {
    const result = collectDatapacks(world, { mappings, blocksJson: "" });
    const site = (file: string, line: number, indent: number, [command, start, , error]: typeof cases[number]) => ({
      pack: "one", path: `data/demo/function/${file}.mcfunction:${line}`, reason: "native rewrite changed",
      start: indent + start, end: indent + command.length, command, error,
    });
    expect(result.report.diagnostics).toEqual([...cases.map((one, i) => site("a", i + 1, 0, one)), site("b", 1, 2, cases[3]!)]);
    expect(result.report.nativeLines).toEqual({ delegated: lines.length + 1, undelegated: 0 });
    expect(result.nativeCommands.map(([line]) => line)).toEqual(lines);
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(lines.length);
    const warnings = collectWarnings({ scores: { skipped: [] }, entities: { skipped: [], fields: [] }, storage: { errors: [] }, datapacks: result.report } as unknown as ConvertReport);
    expect(warnings.map(w => [w.code, w.severity, w.what, w.detail])).toEqual([...cases, cases[3]!].map(([command, , code, error]) => [code, "caution", command, error]));
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports lines whose BE rewrite differs across pack grammar versions", () => {
  vi.mocked(rewriteNativeCommand).mockImplementation((line, ctx) => ({ status: "rewritten", command: `${line} ${ctx.parser.options.version}`, issues: [{ severity: "warning", message: "委譲しない行の差は出さない" }] }));
  // Grammars differ per pack only when the world has no DataVersion.
  const world = packWorld([["new", 42, "function", { "a.mcfunction": "say\n" }], ["old", 26, "functions", { "a.mcfunction": "say\n" }]], null);
  try {
    const result = collectDatapacks(world, { mappings, blocksJson: "" });
    expect(result.packs.map(pack => Object.keys(pack.functions))).toEqual([["demo:a"], ["demo:a"]]);
    expect(result.nativeCommands).toEqual([]);
    const site = (pack: string, path: string) => ({ pack, path, reason: "native rewrite differs across grammar versions", start: 0, end: 3, command: "say", error: "test: say test; 1.20.4: say 1.20.4" });
    expect(result.report.diagnostics).toEqual([site("new", "data/demo/function/a.mcfunction:1"), site("old", "data/demo/functions/a.mcfunction:1")]);
    expect(result.report.nativeLines).toEqual({ delegated: 0, undelegated: 2 });
  } finally {
    vi.mocked(rewriteNativeCommand).mockRestore();
    rmSync(world, { recursive: true, force: true });
  }
});

it("reads macro lines of a 1.21.4 pack with its JSON text grammar and runs the filled text as JSON", () => {
  const files = { "m.mcfunction": '$tellraw @a {"text":"$(message)"}\n', "snbt.mcfunction": '$tellraw @a {text:"$(message)"}\n' };
  const world = packWorld([["old", 61, "function", files], ["new", 71, "function", files]], null);
  try {
    const result = collectDatapacks(world);
    expect(result.packs.map(pack => [pack.name, pack.grammar, Object.keys(pack.functions)])).toEqual([
      // The old pack keeps the line for diagnostics when its JSON grammar cannot compile the template.
      ["old", "1.21.4", ["demo:m", "demo:snbt"]],
      ["new", "1.21.5", ["demo:m", "demo:snbt"]],
    ]);
    expect(result.report.diagnostics).toEqual([expect.objectContaining({ pack: "old", path: "data/demo/function/snbt.mcfunction:1" })]);
    const decoded = deserializeCommandIR(result.packs[0]!.functions["demo:m"]![0]!);
    if (!decoded.ok) throw Error(decoded.diagnostic);
    expect(decoded.document).toMatchObject({ grammarVersion: "1.21.4", textFormat: "json", ir: { macro: { version: "1.21.4", textFormat: "json" } } });
    expect(deserializeCommandIR(result.packs[1]!.functions["demo:m"]![0]!)).toMatchObject({ ok: true, document: { grammarVersion: "1.21.5", textFormat: "snbt" } });
    const executed: NonNullable<CommandIR["command"]>[] = [];
    const state = new RuntimeState({
      entities: () => [], readBlock: () => undefined,
      runNative(command) { executed.push(command); return { success: true, result: 1 }; },
    });
    state.functions.set("demo:m", [decoded.document.ir]);
    // `\/` is a JSON escape; SNBT would keep the backslash.
    const call = String.raw`function demo:m {message:'a\\/b'}`;
    const parsed = new CommandParser({ type: "root", children: { function: { type: "literal", children: { name: {
      type: "argument", parser: "minecraft:function", executable: true, children: { arguments: { type: "argument", parser: "minecraft:nbt_compound_tag", executable: true } },
    } } } } }, { textFormat: "snbt" }).parse(call);
    if (!parsed.ok) throw Error(parsed.error.message);
    expect(executeCommand(state, toCommandIR(call, parsed.nodes))).toEqual({ success: false, error: "no result" });
    const message = executed[0]?.nodes[1]?.value;
    expect(message).toMatchObject({ kind: "text", format: "json" });
    expect(message?.kind === "text" && nbtToPlain(message.value)).toEqual({ text: "a/b" });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("keeps functions with unsupported selector NBT and warns at the source line", () => {
  const command = "tellraw @a[nbt=!{Brain:{}}] {\"text\":\"hello\"}";
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `say\n${command}\n` }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(2);
    expect(result.nativeCommands).toEqual([["say", "say"]]);
    expect(result.report.diagnostics).toEqual([{
      pack: "one", path: "data/demo/function/a.mcfunction:2", reason: "entity NBT selector unsupported", command,
      error: "unsupported entity NBT: nbt= cannot read Brain. Supported fields are Item, SelectedItem, player Inventory, equipment and XpLevel, dropped item PickupDelay, Age, OnGround, fall_distance, FallDistance, player SleepTimer, armor stand NoGravity, data, falling block BlockState and the id of active_effects",
    }]);
    expect(classifyReason("datapack", result.report.diagnostics[0]!.reason)).toMatchObject({code: "DP_ENTITY_NBT_SELECTOR"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("keeps functions with execute steps the function host cannot run and warns at each line (#624)", () => {
  const lines = ["execute summon minecraft:item run say", "execute if data entity @s Brain run say"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `say\n${lines.join("\n")}\n` }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(3);
    expect(result.nativeCommands).toEqual([["say", "say"]]);
    expect(result.report.diagnostics).toEqual([
      {pack: "one", path: "data/demo/function/a.mcfunction:2", reason: "execute step unsupported", command: lines[0], error: "unsupported execute step: execute summon minecraft:item (BE で召喚できない種類)"},
      {pack: "one", path: "data/demo/function/a.mcfunction:3", reason: "entity NBT unsupported", command: lines[1], error: expect.stringMatching(/^unsupported entity NBT: /)},
    ]);
    expect(result.report.diagnostics.map(d => classifyReason("datapack", d.reason)?.code)).toEqual(["DP_EXECUTE_STEP", "DP_ENTITY_NBT"]);
    // A chain reports the same text for its block (#963).
    expect(classifyReason("chain", result.report.diagnostics[0]!.error!)).toMatchObject({code: "CHAIN_UNSUPPORTED"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports what the substitutes of execute summon do not reproduce (#963)", () => {
  const lines = ["execute summon minecraft:marker run say", "execute summon minecraft:text_display run say", "execute summon minecraft:interaction run say"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `say\n${lines.join("\n")}\n` }]]);
  try {
    const {diagnostics} = collectDatapacks(world, {mappings, blocksJson: ""}).report;
    expect(diagnostics.map(d => [d.path.split(":")[1], d.reason])).toEqual([["3", "summon NBT approximated"], ["3", "summon NBT approximated"], ["4", "summon NBT approximated"]]);
    expect(diagnostics.at(-1)!.error).toMatch(/^summon NBT 未対応キー: response/);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports the 1.20.4 item counts that the runtime cannot read or write (#1524)", () => {
  const stand = "@e[type=armor_stand,limit=1]";
  const lines = [
    `execute if data entity ${stand} HandItems[{id:"minecraft:paper"}].Count run say`,
    `execute if data entity ${stand} HandItems[0].Count run say`,
    "execute if data entity @e[type=chest_minecart,limit=1] Items[0].Count run say",
    `data modify entity ${stand} HandItems[0].Count set value 2b`,
    "data modify entity @e[type=item,limit=1] Item.Count set value 2b",
    "data modify entity @a[limit=1] SelectedItem.Count set value 2b",
    "execute if data entity @e[type=zombie,limit=1] HandItems[0].Count run say",
  ];
  const world = packWorld([["one", 26, "functions", { "a.mcfunction": `${lines.join("\n")}\n` }]], 3700);
  try {
    const {diagnostics} = collectDatapacks(world, {mappings, blocksJson: ""}).report;
    const reported = diagnostics.filter(({reason}) => reason.startsWith("entity NBT") || reason.startsWith("entity equipment"));
    expect(reported.map(({path, error}) => [path.split(":")[1], error])).toEqual([
      ["3", expect.stringContaining("entity NBT path Items is not supported")],
      ["4", expect.stringContaining("takes a whole stack at an index")],
      ["6", expect.stringContaining("Java player NBT cannot be modified")],
      ["7", expect.stringContaining("HandItems: without a filter with the item id")],
    ]);
    expect(classifyReason("chain", reported[3]!.error!)).toMatchObject({code: "CHAIN_ENTITY_EQUIPMENT_TARGET"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports a summoned tool of Java 1.20.4 as an action only when its blocks are lost (#1606)", () => {
  const summon = (tag: string, type = "item") => `summon ${type} ~ ~ ~ {Item:{id:"minecraft:stick",Count:1b,tag:{${tag}}}}`;
  const lines = [summon("key:1b,display:{Name:'\"Key\"'}"), summon('CanDestroy:["#minecraft:logs"]'), summon('CanPlaceOn:["chest{Lock:\'a\'}"]', "item_frame"), summon("RepairCost:1")];
  const withStick = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [],
    items: [{javaId: "minecraft:stick", bedrockId: "minecraft:stick"}]});
  const world = packWorld([["one", 26, "functions", { "a.mcfunction": `${lines.join("\n")}\n` }]], 3700);
  try {
    const { report } = collectDatapacks(world, { mappings: withStick, blocksJson: "" });
    const warnings = collectWarnings({ datapacks: report, entities: { skipped: [], fields: [] }, scores: { skipped: [] }, storage: { errors: [] } } as unknown as ConvertReport);
    expect(warnings.map(w => [w.what, w.code, w.severity])).toEqual([[lines[1], "DP_SUMMON_ITEM_ADVENTURE", "action"], [lines[2], "DP_SUMMON_ITEM_ADVENTURE", "action"], [lines[3], "DP_SUMMON_NBT", "caution"]]);
    expect(warnings.map(w => /Item\.\S+/.exec(w.detail!)?.[0])).toEqual(["Item.components.minecraft:can_break", "Item.tag.CanPlaceOn", "Item.tag.RepairCost"]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports the hands and armor of 1.20.4 that the runtime cannot write or show (#1571)", () => {
  const stand = "@e[type=armor_stand,limit=1]", stick = '{id:"minecraft:stick",Count:1b}';
  const lines = [
    `data merge entity ${stand} {HandItems:[${stick},{}]}`,
    `data merge entity ${stand} {HandItems:[${stick},${stick}]}`,
    `data merge entity ${stand} {HandItems:[{id:"minecraft:stick",Count:1b,tag:{foo:1b}},{}]}`,
    `data merge entity @e[type=cow,limit=1] {HandItems:[${stick},{}]}`,
    `data merge entity ${stand} {HandItems:[${stick},{}],NoGravity:1b}`,
    `data modify entity ${stand} HandItems[0] set value {id:"minecraft:stick",Count:1b,tag:{RepairCost:1}}`,
    `tellraw @a {"nbt":"HandItems[{id:\\"minecraft:stick\\"}].Count","entity":"${stand}"}`,
    `tellraw @a {"nbt":"HandItems[0].Count","entity":"${stand}"}`,
    'tellraw @a {"nbt":"Items[0].Count","entity":"@e[type=chest_minecart,limit=1]"}',
    `summon zombie ~ ~ ~ {HandItems:[${stick},{}]}`,
    'summon zombie ~ ~ ~ {HandItems:[{id:"minecraft:stick",Count:1b,tag:{foo:1b}},{}]}',
  ];
  const world = packWorld([["one", 26, "functions", { "a.mcfunction": `${lines.join("\n")}\n` }]], 3700);
  try {
    const {diagnostics} = collectDatapacks(world, {mappings, blocksJson: ""}).report;
    expect(diagnostics.map(({path, error}) => [path.split(":")[1], error])).toEqual([
      ["2", expect.stringContaining("HandItems: only one slot can change")],
      ["4", expect.stringContaining("HandItems: the runtime has no slots to write on minecraft:cow")],
      ["5", expect.stringContaining("mixed-field item merges")],
      ["6", expect.stringContaining("HandItems: only the id, the count, custom_data")],
      ["9", expect.stringContaining("entity NBT path Items[0].Count is not supported")],
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("judges equipment conditions by the target's type and warns when the type is open (#1180)", () => {
  const components = 'equipment.mainhand.components."minecraft:custom_data"{id:"memo"}', probe = 'equipment.mainhand{id:"minecraft:paper"}.count';
  const lines = [
    `execute as @e[type=copper_golem] if data entity @s ${components} run say`,
    `execute if data entity @e[type=zombie,limit=1] ${components} run say`,
    `execute as @a if data entity @s ${components} run say`,
    `execute if data entity @e[type=copper_golem,limit=1] ${probe} run say`,
    `execute if data entity @s ${components} run say`,
    `execute if data entity @s ${probe} run say`,
  ];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(lines.length);
    const {diagnostics} = result.report;
    const at = (line: number, reason: string, error: string) => ({pack: "one", path: `data/demo/function/a.mcfunction:${line}`, reason, command: lines[line - 1], error});
    expect(diagnostics).toEqual([
      at(1, "entity equipment target unchecked", "equipment: the runtime reads more than the id and the count only of items that the conversion or a command equipped; the line fails when the slot holds another item"),
      at(2, "entity equipment target unchecked", "equipment: the runtime reads more than the id and the count only of items that the conversion or a command equipped; the line fails when the slot holds another item"),
      at(5, "entity equipment target unchecked", "equipment: the runtime reads this path only when the target is a player or one of armor_stand, zombie, skeleton, piglin, villager, copper_golem; the line fails for other entities"),
      at(6, "entity equipment target unchecked", "equipment: the runtime reads this path only when the target is a player or one of armor_stand, zombie, skeleton, piglin, villager, copper_golem; the line fails for other entities"),
    ]);
    const warnings = collectWarnings({datapacks: result.report, entities: {skipped: [], fields: []}, scores: {skipped: []}, storage: {errors: []}} as unknown as ConvertReport);
    expect(warnings.map(w => [w.code, w.severity])).toEqual([
      ["DP_ENTITY_EQUIPMENT_TARGET", "action"], ["DP_ENTITY_EQUIPMENT_TARGET", "action"], ["DP_ENTITY_EQUIPMENT_TARGET", "action"], ["DP_ENTITY_EQUIPMENT_TARGET", "action"],
    ]);
    // Command blocks report the same sentence as the chain's unresolved block.
    expect(classifyReason("chain", diagnostics[2]!.error!)).toMatchObject({code: "CHAIN_ENTITY_EQUIPMENT_TARGET"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports item components the runtime cannot read and accepts the readable ones (#1190)", () => {
  const lines = [
    'execute as @a if data entity @s equipment.head.components."minecraft:trim".pattern run say',
    'execute as @a if data entity @s SelectedItem.components."minecraft:lore" run say',
    'execute as @a if data entity @s Inventory[{components:{"minecraft:trim":{}}}] run say',
    'execute as @a if data entity @s Inventory[0].components."minecraft:trim" run say',
    'execute as @a if data entity @s SelectedItem.components."minecraft:custom_data".memo run say',
    'execute as @a if data entity @s Inventory[{components:{"minecraft:damage":3}}] run say',
    'execute as @a if data entity @s SelectedItem.components."minecraft:custom_model_data" run say',
  ];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    const at = (line: number, error: string) => ({pack: "one", path: `data/demo/function/a.mcfunction:${line}`, reason: "entity NBT unsupported", command: lines[line - 1], error});
    expect(result.report.diagnostics).toEqual([
      at(1, "unsupported entity NBT: item component minecraft:trim cannot be read"),
      at(2, "unsupported entity NBT: item component minecraft:lore cannot be read"),
      at(3, "unsupported entity NBT: item predicate refers to an unavailable component"),
      at(4, "unsupported entity NBT: item component minecraft:trim cannot be read"),
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("warns about the selector argument at fault, not the execute subcommand, and about block tags that cannot be read (#783, #1275)", () => {
  const lines = [
    "execute as @e[gamemode=hardcore] run say", "execute if entity @e[sort=sideways] run say", "execute unless block ~ ~ ~ #minecraft:logs run say",
    // Evaluated by the runtime since #581.
    "execute if entity @e[x_rotation=0..90,y_rotation=0..90] run say", "execute as @e[type=#minecraft:skeletons] run say",
  ];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const {diagnostics} = collectDatapacks(world, {mappings, blocksJson: ""}).report;
    expect(diagnostics).toEqual([
      {pack: "one", path: "data/demo/function/a.mcfunction:1", reason: "selector argument unsupported", command: lines[0], error: "unsupported selector argument: gamemode (execute as)"},
      {pack: "one", path: "data/demo/function/a.mcfunction:2", reason: "selector argument unsupported", command: lines[1], error: "unsupported selector argument: sort (execute if entity)"},
      {pack: "one", path: "data/demo/function/a.mcfunction:3", reason: "block tag condition unsupported", command: lines[2], error: "unsupported block tag: #minecraft:logs (タグを読み取れない)"},
    ]);
    expect(diagnostics.map(d => classifyReason("datapack", d.reason)?.code)).toEqual(["DP_SELECTOR_ARGUMENT", "DP_SELECTOR_ARGUMENT", "DP_BLOCK_TAG"]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("warns at each line that names a dimension BE does not have, including macros (#656)", () => {
  const lines = [
    "execute in demo:room run say", "execute in minecraft:the_nether run say", "execute if dimension demo:room run say",
    "execute unless dimension overworld run say", "execute unless dimension demo:room in demo:hall run say",
    "$execute in demo:room run tellraw @a \"$(x)\"", "$execute in $(dimension) run say",
  ];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(lines.length);
    expect(result.nativeCommands.map(([line]) => line)).toEqual([lines[1], lines[2], lines[3]]);
    const site = (line: number, reason: string, error: string) => ({pack: "one", path: `data/demo/function/a.mcfunction:${line}`, reason, command: lines[line - 1], error});
    const diagnostics = result.report.diagnostics;
    expect(diagnostics).toEqual([
      site(1, "custom dimension unsupported", "unsupported dimension: demo:room"),
      site(3, "custom dimension condition never matches", "demo:room"),
      site(5, "custom dimension condition never matches", "demo:room"),
      site(5, "custom dimension unsupported", "unsupported dimension: demo:hall"),
      site(6, "custom dimension unsupported", "unsupported dimension: demo:room"),
    ]);
    expect(diagnostics.map(d => classifyReason("datapack", d.reason)?.code)).toEqual([
      "DP_CUSTOM_DIMENSION", "DP_CUSTOM_DIMENSION_CONDITION", "DP_CUSTOM_DIMENSION_CONDITION", "DP_CUSTOM_DIMENSION", "DP_CUSTOM_DIMENSION",
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("keeps the click choices of a macro tellraw whose holes are outside the text (#910)", () => {
  const text = (command: string) => `[{"text":"count: "},{"text":"add","clickEvent":{"action":"run_command","value":"${command}"}},{"nbt":"count","storage":"demo:s"}]`;
  const lines = [
    `$execute as @e[tag=$(tag)] run tellraw @s ${text("/function demo:add")}`,
    `$execute as @e[tag=$(tag)] run tellraw @s ${text("/op @s")}`,
    `$tellraw @s ${text("/function demo:add {by:$(tag)}")}`,
  ];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": `${lines.join("\n")}\n`}]]);
  try {
    const result = collectDatapacks(world, {mappings: new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: []}), blocksJson: ""});
    expect(result.report.diagnostics).toEqual([
      expect.objectContaining({path: "data/demo/function/a.mcfunction:2", reason: "click event unsupported", error: expect.stringContaining("権限")}),
    ]);
    const choices = result.packs[0]!.functions["demo:a"]!.map(line => {
      const decoded = deserializeCommandIR(line);
      if (!decoded.ok) throw Error(decoded.diagnostic);
      let ir = decoded.document.ir;
      while (ir.command?.run) ir = ir.command.run;
      return clickText(ir)?.choices.map(({label, permission}) => [label, permission]);
    });
    expect(choices).toEqual([[["add", "operator"]], [], []]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports clicks that need a value or storage and that BE cannot offer (#1116)", () => {
  const text = (command: string) => `[{"text":"$(label)","clickEvent":{"action":"run_command","value":"${command}"}}]`;
  const stored = (command: string) => `data modify storage demo:s line set value '{"text":"x","clickEvent":{"action":"run_command","value":"${command}"}}'`;
  const supported = [
    `$tellraw @s ${text("/trigger t set $(v)")}`, `$tellraw @s ${text("/function demo:add {by:$(v)}")}`, `$tellraw @s ${text("/function demo:$(v)")}`,
    `$tellraw @s ${text("/setblock ~ ~ ~ stone")}`, `$${stored("/trigger t set $(v)")}`, stored("/function demo:add"), `$data modify storage demo:s line set value {text:'$(v)'}`,
  ];
  const reported = [
    `$tellraw @s ${text("/setblock ~ ~$(v) ~ stone")}`, `$tellraw @s ${text("/$(v)")}`, `$tellraw @s ${text("/op @s")}`,
    `$tellraw @s [{"keybind":"key.jump"},{"text":"$(v)","clickEvent":{"action":"run_command","value":"/function demo:add"}}]`,
    `$${stored("/give @s $(v)")}`, stored("/setblock ~ ~ ~ stone"),
    `data modify storage demo:s line set value {text:'x',clickEvent:{action:'open_url',value:'https://example.org'}}`,
  ];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": `${[...supported, ...reported].join("\n")}\n`, "add.mcfunction": "say a\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings: new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: []}), blocksJson: ""});
    const clicks = result.report.diagnostics.filter(({reason}) => reason === "click event unsupported");
    expect(clicks.map(({path, error}) => [Number(path!.split(":").at(-1)) - supported.length, error])).toEqual([
      [1, expect.stringContaining("マクロの値")], [2, expect.stringContaining("マクロの値")], [3, expect.stringContaining("権限")],
      [4, expect.stringContaining("rawtext")], [5, expect.stringContaining("storage")], [6, expect.stringContaining("storage")], [7, expect.stringContaining("open_url")],
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("warns at macro lines that fail for every value of their holes, and not at the others (#808)", () => {
  const reported: [string, string, string][] = [
    ["$execute as @e[tag=$(tag)] summon minecraft:item run say", "execute step unsupported", "DP_EXECUTE_STEP"],
    ["$execute if data entity @e[tag=$(tag),limit=1] Brain run say", "entity NBT unsupported", "DP_ENTITY_NBT"],
    ["$execute as @e[tag=$(tag),nbt={Inventory:[]}] run say", "entity NBT selector unsupported", "DP_ENTITY_NBT_SELECTOR"],
    ["$data merge entity $(uuid) {start_interpolation:0,text:'$(text)'}", "entity NBT unsupported", "DP_ENTITY_NBT"],
    ["$data modify entity @s HandItems[$(i)] set value {}", "entity NBT unsupported", "DP_ENTITY_NBT"],
    ["$team list $(team)", "native rewrite unsupported", "DP_NATIVE_UNSUPPORTED"],
    ["$setblock $(x) $(y) $(z) demo:unknown", "native rewrite unsupported", "DP_NATIVE_UNSUPPORTED"],
    ["$scoreboard players list $(holder)", "runtime command unsupported", "DP_RUNTIME_COMMAND"],
    ["$summon pig ~ ~ ~ {Silent:$(silent)b,Tags:['$(tag)']}", "summon NBT approximated", "DP_SUMMON_NBT"],
  ];
  const silent = [
    "$execute positioned over world_surface as @e[tag=$(tag)] run say", "$setblock $(x) $(y) $(z) stone", "$data modify storage demo:a k set value $(v)", "$data modify entity @s $(path) set value 1",
    "$data merge entity @s $(nbt)", "$execute in $(dimension) run say", "$kill @e[type=$(type)]", "$summon pig ~ ~ ~ $(nbt)",
    "$scoreboard players reset * $(objective)",
  ];
  const lines = [...reported.map(([line]) => line), ...silent];
  const stone = {java: {id: "minecraft:stone", states: {}}, bedrock: {id: "minecraft:stone", states: {}}};
  const world = packWorld([["one", 42, "function", {"a.mcfunction": `${lines.join("\n")}\n`}]]);
  try {
    const withStone = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [stone], items: []});
    const result = collectDatapacks(world, {mappings: withStone, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(lines.length);
    expect(result.report.nativeLines).toEqual({delegated: 0, undelegated: 0});
    expect(result.report.diagnostics).toEqual(reported.map(([command, reason], i) =>
      ({pack: "one", path: `data/demo/function/a.mcfunction:${i + 1}`, reason, command, error: expect.any(String)})));
    expect(result.report.diagnostics.map(d => classifyReason("datapack", d.reason)?.code)).toEqual(reported.map(([, , code]) => code));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("prepares the falling block of macro lines that fix it, and reports the lines whose holes decide it (#1584)", () => {
  const fixed = [
    '$summon falling_block $(x).5 ~ ~ {BlockState:"minecraft:gold_block"}',
    '$execute as @e[tag=$(tag)] run summon falling_block ~ ~ ~ {Tags:["$(tag)"],BlockState:{id:"gold_block"}}',
    '$summon falling_block $(x).5 ~ ~ {Tags:["$(tag)"]}',
  ];
  const open = [
    '$summon falling_block ~ ~ ~ {BlockState:"$(block)"}', '$summon falling_block ~ ~ ~ {BlockState:{id:"gold_block",properties:{axis:"$(axis)"}}}',
    "$summon falling_block ~ ~ ~ $(nbt)", "$summon falling_block ~ ~ ~ {$(key):1b}",
  ];
  const unmapped = '$summon falling_block $(x).5 ~ ~ {BlockState:"minecraft:dirt"}';
  const gold = {java: {id: "minecraft:gold_block", states: {}}, bedrock: {id: "minecraft:gold_block", states: {}}};
  const world = packWorld([["one", 42, "function", {"a.mcfunction": [...fixed, ...open, unmapped].join("\n")}]]);
  try {
    const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [gold], items: []});
    const {packs, report} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(report.diagnostics.map(({command, reason}) => [command, classifyReason("datapack", reason)?.code])).toEqual([
      ...open.map(line => [line, "DP_MACRO_ARGUMENT_TYPE"]), [unmapped, "DP_NATIVE_UNSUPPORTED"],
    ]);
    expect(report.diagnostics[0]!.reason).toContain("BlockState にマクロの値が入る");
    expect(report.diagnostics.at(-1)!.error).toContain("minecraft:dirt");
    const attached = packs[0]!.functions["demo:a"]!.map(line => line.includes("fallingBlock"));
    expect(attached).toEqual([true, true, false, false, false, false, false, false]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports what items written to containers lose like give (#1059)", () => {
  const item = (components: string) => `{Slot:0b,id:"minecraft:iron_sword",components:{${components}}}`;
  const looks = item('"minecraft:custom_data":{key:1b},"minecraft:enchantment_glint_override":1b,"minecraft:unbreakable":{}');
  const world = packWorld([["one", 42, "function", {"a.mcfunction": [
    `data modify block 0 0 0 Items set value [${looks}]`,
    `data modify block 0 0 0 Items set value [${item('"minecraft:food":{nutrition:1,saturation:1f}')}]`,
    `$data modify block $(x) 0 0 Items set value [${looks}]`,
    `data modify block 0 0 0 Items set value [${item('"minecraft:entity_data":{id:"pig"}')}]`,
  ].join("\n")}]]);
  try {
    const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: [{javaId: "minecraft:iron_sword", bedrockId: "minecraft:iron_sword"}]});
    const {report} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(report.diagnostics.map(({path, reason}) => [Number(path.split(":").at(-1)), classifyReason("datapack", reason)?.code]).sort()).toEqual([
      [1, "DP_ITEM_APPEARANCE"], [2, "DP_ITEM_EFFECT"], [3, "DP_ITEM_APPEARANCE"], [4, "DP_BLOCK_NBT"],
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("keeps 1.20.4 functions with particle options and runs their other lines (#1158)", () => {
  const particles = ["dust 1 0 0 1", "block oak_log[axis=x]", "item stick{HideFlags:1}", "vibration 1 2 3 20"].map(particle => `particle ${particle} ~ ~ ~`);
  const macro = "$particle dust $(r) 0 0 1 ~ ~ ~";
  const world = packWorld([["old", 26, "functions", {
    "a.mcfunction": ["say", ...particles, macro, "say"].join("\n"),
    "invalid.mcfunction": "say\nparticle dust 1 0 0 ~ ~ ~\n",
  }]], 3700);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(Object.keys(result.packs[0]!.functions)).toEqual(["demo:a"]);
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(particles.length + 3);
    // Every particle line is still reported as unsupported on its own.
    expect(result.report.diagnostics.filter(d => d.path.includes("/a.mcfunction")).map(d => [d.command, d.reason === "command parse failed"]))
      .toEqual(expect.arrayContaining([...particles, macro].map(command => [command, false])));
    const invalid = result.report.diagnostics.filter(d => d.path.includes("/invalid.mcfunction"));
    expect(invalid).toMatchObject([{reason: "command parse failed"}]);
    // The report shows what the lines fail to show; Java drops the other function whole (#1798).
    const shown = new Map(result.report.diagnostics.map(d => [d.command, d.effectOnly?.id]));
    expect([...particles, macro].map(command => shown.get(command))).toEqual(["dust", "block", "item", "vibration", "dust"].map(id => `minecraft:${id}`));
    expect(invalid[0]).not.toHaveProperty("effectOnly");

    const ran: string[] = [];
    const unsupportedLine = vi.fn();
    const state = new RuntimeState({entities: () => [], readBlock: () => undefined, unsupportedLine, runNative(command) {
      ran.push(command.name);
      return command.name === "particle" ? {success: false, error: "unsupported"} : {success: true, result: 1};
    }});
    loadDatapacks(state, {schemaVersion: 1, packs: result.packs});
    const source = "function demo:a";
    executeCommand(state, {source, context: [], command: {name: "function", nodes: [
      {kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id: "demo:a", tag: false}},
    ]}});
    expect(unsupportedLine).toHaveBeenCalledTimes(particles.length + 1);
    expect(ran).toEqual(["say", ...particles.map(() => "particle"), "say"]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("keeps functions with lines that have no current form, and fails only those lines (#1384)", () => {
  const old = "give @s stick{RepairCost:1}";
  const world = packWorld([["old", 26, "functions", {
    "a.mcfunction": `say\n${old}\nsay\nfunction demo:returns\nsay\n`,
    "returns.mcfunction": `return run ${old}\nsay\n`,
    "invalid.mcfunction": `say\n${old}\ninvalid\n`,
  }]], 3700);
  try {
    const result = collectDatapacks(world);
    expect(Object.keys(result.packs[0]!.functions).sort()).toEqual(["demo:a", "demo:returns"]);
    expect([...result.omittedFunctions]).toEqual(["demo:invalid"]);
    const unsupportedLine = vi.fn(), runNative = vi.fn(() => ({success: true as const, result: 1}));
    const state = new RuntimeState({entities: () => [], readBlock: () => undefined, unsupportedLine, runNative});
    loadDatapacks(state, {schemaVersion: 1, packs: result.packs});
    const source = "function demo:a";
    executeCommand(state, {source, context: [], command: {name: "function", nodes: [
      {kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id: "demo:a", tag: false}},
    ]}});
    // `return run` ends its function even though its command fails.
    expect(runNative).toHaveBeenCalledTimes(3);
    expect(unsupportedLine.mock.calls).toEqual([
      ["unsupported execute step", old, {function: "demo:a", line: 2}],
      ["unsupported execute step", `return run ${old}`, {function: "demo:returns", line: 1}],
    ]);
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport);
    expect(warnings.find(({where}) => where?.includes("/a.mcfunction:2"))).toMatchObject({code: "CMD_VERSION_UPGRADE", what: old, message: expect.stringContaining("この行だけが実行時に失敗し、関数の残りは動く")});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("bundles functions with unsupported macro lines and keeps their diagnostics (#1027, #1057)", () => {
  const supported = '$clear @s book[custom_data~{id:"$(id)"}]';
  const unsupported = '$clear @s $(item)[custom_data~{id:"$(id)"}]';
  const dynamicShape = "$$(command) hello";
  const world = packWorld([["one", 42, "function", {
    "a.mcfunction": `say\n${supported}\n`,
    "b.mcfunction": `say\n# comment\n${unsupported}\n${dynamicShape}\nsay\n`,
  }]]);
  try {
    const result = collectDatapacks(world);
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(2);
    const functionFailure = vi.fn();
    const runNative = vi.fn(() => ({success: true as const, result: 1}));
    const state = new RuntimeState({entities: () => [], readBlock: () => undefined, functionFailure, runNative});
    loadDatapacks(state, {schemaVersion: 1, packs: result.packs});
    const source = "function demo:b";
    expect(executeCommand(state, {source, context: [], command: {name: "function", nodes: [
      {kind: "argument", name: "name", start: 9, end: source.length, value: {kind: "resource", id: "demo:b", tag: false}},
    ]}})).toEqual({success: false, error: "no result"});
    expect(runNative).toHaveBeenCalledTimes(2);
    expect(functionFailure.mock.calls).toEqual([
      ["demo:b", 3, "skipped: unsupported macro template", unsupported],
      ["demo:b", 4, "skipped: unsupported macro template", dynamicShape],
    ]);
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport);
    expect(warnings).toEqual([
      expect.objectContaining({
        code: "DP_MACRO_ARGUMENT_TYPE", where: expect.stringContaining("data/demo/function/b.mcfunction:3"),
        what: unsupported, detail: expect.stringContaining("a dynamic item ID requires an ID mapping"),
      }),
      expect.objectContaining({code: "DP_MACRO_SHAPE", where: expect.stringContaining("data/demo/function/b.mcfunction:4"), what: dynamicShape}),
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("grades recipe lines by what BE can do with the recipe (#896)", () => {
  const lines = ["recipe give @a demo:plate", "recipe take @a demo:plate", "$recipe give @a demo:$(id)", "recipe give @a stick", "recipe take @a *", "$recipe give @a $(id)"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": `${lines.join("\n")}\n`}]], 4189);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.nativeCommands).toEqual([["recipe give @a stick", "recipe give @a minecraft:stick"], ["recipe take @a *", "recipe take @a *"]]);
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: {omitted: [], diagnostics: result.report.diagnostics}} as unknown as ConvertReport);
    const graded = warnings.map(({code, severity, what}) => [what, code, severity]);
    expect(graded).toHaveLength(5);
    expect(graded).toEqual(expect.arrayContaining([
      [lines[0], "DP_RECIPE_GIVE", "action"], [lines[1], "DP_RECIPE_TAKE", "caution"], [lines[2], "DP_RECIPE_GIVE", "action"],
      [lines[3], "DP_REWRITE_CHANGED", "caution"], [lines[4], "DP_REWRITE_CHANGED", "caution"],
    ]));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("delegates lines for converted recipes and reports lines for the others (#1043)", () => {
  const recipe = (...ingredients: string[]) => JSON.stringify({type: "minecraft:crafting_shapeless", ingredients, result: {id: "minecraft:stick"}});
  const lines = ["recipe give @a demo:tools/axe", "recipe take @a demo:plate", "recipe take @a demo:cook", "$recipe give @a demo:$(id)", "$recipe give @a demo:p$(id)", "$recipe give @a demo:c$(id)", "recipe give @a other:gone"];
  const world = packWorld([
    ["one", 42, "recipe", {"plate.json": "{}", "cook.json": recipe("minecraft:stick")}],
    ["two", 42, "function", {"a.mcfunction": `${lines.join("\n")}\n`}],
    ["two", 42, "recipe", {"plate.json": recipe("minecraft:flint"), "cook.json": JSON.stringify({type: "minecraft:smelting"})}],
    ["two", 42, "recipe/tools", {"axe.json": recipe("minecraft:stick", "minecraft:flint")}],
  ], 4189);
  try {
    const known = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [],
      items: ["stick", "flint"].map(id => ({javaId: `minecraft:${id}`, bedrockId: `minecraft:${id}`}))});
    const result = collectDatapacks(world, {mappings: known, blocksJson: ""});
    expect(result.recipes?.known).toEqual({"demo:cook": false, "demo:plate": true, "demo:tools/axe": true});
    expect(result.report.recipes).toEqual({converted: ["demo:plate", "demo:tools/axe"], unsupported: 1});
    expect(result.report.omitted).not.toContain("recipe");
    expect(result.nativeCommands).toEqual([[lines[0], 'recipe give @a "demo:tools/axe"'], [lines[1], lines[1]]]);
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport);
    const graded = warnings.map(({code, severity, what}) => [what, code, severity]);
    expect(graded).toHaveLength(5);
    expect(graded).toEqual(expect.arrayContaining([
      [undefined, "DP_RECIPE_UNSUPPORTED", "action"], [lines[2], "DP_RECIPE_UNCONVERTED", "action"], [lines[3], "DP_RECIPE_UNCONVERTED", "action"],
      [lines[5], "DP_RECIPE_UNCONVERTED", "action"], [lines[6], "DP_RECIPE_GIVE", "action"],
    ]));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("leaves out a function that names an unknown recipe, as Java 26.4 does (#2191)", () => {
  const gone = "recipe give @a demo:gone", macro = "$recipe give @a demo:g$(id)";
  const world = packWorld([
    ["one", 42, "recipe", {"plate.json": "{}"}],
    ["one", 42, "function", {"a.mcfunction": `function demo:b\n${gone}\n`, "b.mcfunction": "recipe give @a demo:plate\n", "c.mcfunction": `${gone}\n`}],
    ["two", 42, "function", {"c.mcfunction": "function demo:a\n", "m.mcfunction": `${macro}\n`}],
    ["two", 42, "tags/function", {"both.json": JSON.stringify({values: ["demo:a", "demo:b"]})}],
  ]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    // Only the top-most definition counts, so `demo:c` stays.
    expect(result.packs.map(pack => Object.keys(pack.functions))).toEqual([["demo:b", "demo:c"], ["demo:c", "demo:m"]]);
    expect([...result.omittedFunctions]).toEqual([]);
    expect(result.macroReferences).toEqual({recipes: []});
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport);
    const graded = warnings.map(({code, severity, what, where}) => [code, severity, what ?? where]);
    expect(graded).toEqual(expect.arrayContaining([
      ["DP_FUNCTION_UNLOADED", "caution", gone], ["DP_FUNCTION_MISSING", "caution", "function demo:a"],
    ]));
    expect(graded.filter(([code]) => code === "DP_FUNCTION_UNLOADED")).toHaveLength(1);
    expect(warnings.map(({code}) => code)).toContain("DP_TAG_NOT_LOADED");
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("keeps the converted recipes that an advancement unlocks and reports the others (#1097)", () => {
  const recipe = (ingredient: string) => JSON.stringify({type: "minecraft:crafting_shapeless", ingredients: [ingredient], result: {id: "minecraft:stick"}});
  const advancement = (...recipes: string[]) => JSON.stringify({criteria: {a: {trigger: "minecraft:impossible"}}, rewards: {recipes}});
  const world = packWorld([
    // Java passes over a recipe that does not exist. Bedrock unlocks its own.
    ["one", 42, "advancement", {"some.json": advancement("demo:plate", "demo:cook", "demo:gone", "stick", "minecraft:torch"), "none.json": advancement("demo:cook"), "vanilla.json": advancement("minecraft:stick")}],
    // A later pack's recipes count too.
    ["two", 42, "recipe", {"plate.json": recipe("minecraft:flint"), "cook.json": JSON.stringify({type: "minecraft:smelting"})}],
  ]);
  try {
    const known = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [],
      items: ["stick", "flint"].map(id => ({javaId: `minecraft:${id}`, bedrockId: `minecraft:${id}`}))});
    const read = (rewrite?: Parameters<typeof collectDatapacks>[1]) => {
      const {packs, report} = collectDatapacks(world, rewrite);
      const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: report} as unknown as ConvertReport);
      return {recipes: Object.fromEntries(packs.flatMap(pack => Object.entries(pack.advancements ?? {}).map(([id, {recipes}]) => [id, recipes]))),
        warned: warnings.filter(({code}) => code === "DP_RECIPE_REWARD").map(({where, severity, detail}) => [where, severity, detail])};
    };
    expect(read({mappings: known, blocksJson: ""})).toEqual({
      recipes: {"demo:some": ["demo:plate"], "demo:none": undefined, "demo:vanilla": undefined},
      warned: expect.arrayContaining([["one demo:some", "action", "demo:cook"], ["one demo:none", "action", "demo:cook"]]),
    });
    // Without the mappings, no recipe is converted.
    expect(read().recipes).toEqual({"demo:some": undefined, "demo:none": undefined, "demo:vanilla": undefined});
    expect(read().warned).toContainEqual(["one demo:some", "action", "demo:plate, demo:cook, demo:gone"]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("separates item components that only look different from those that work differently (#895)", () => {
  const lines = ["give @s stick[tooltip_display={}]", "give @s stick[food={nutrition:1,saturation:1}]", "give @s stick[entity_data={id:'pig'}]", "give @s stick[unbreakable={}]"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": `${lines.join("\n")}\n`}]]);
  try {
    const stick = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: [{javaId: "minecraft:stick", bedrockId: "minecraft:stick"}]});
    const {diagnostics} = collectDatapacks(world, {mappings: stick, blocksJson: ""}).report;
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: {omitted: [], diagnostics}} as unknown as ConvertReport);
    expect(warnings.map(({code, severity, what}) => [code, severity, what])).toEqual([
      ["DP_ITEM_APPEARANCE", "caution", lines[0]], ["DP_ITEM_EFFECT", "action", lines[1]], ["DP_ITEM_COMMAND", "action", lines[2]],
    ]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("keeps unsupported runtime-owned lines out of native delegation and reports their reasons (#771)", () => {
  const rejected = [
    "scoreboard players list *",
    "scoreboard objectives add obj air",
    "summon minecraft:block_display ~ ~ ~ {transformation:[1f,0f,0f,0f,0f,2f,0f,0f,0f,0f,1f,0f,0f,0f,0f,1f]}",
  ];
  const nbtLine = "data modify entity @s Glowing set value 1b";
  const delegated = ["tellraw @a {\"text\":\"hi\"}", "kill @e", "summon minecraft:zombie"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": [...rejected, nbtLine, ...delegated].join("\n") + "\n" }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(rejected.length + 1 + delegated.length);
    expect(result.nativeCommands.map(([line]) => line)).toEqual(delegated);
    expect(result.report.nativeLines).toEqual({delegated: delegated.length, undelegated: 0});
    const errors = ["unsupported runtime command: scoreboard: unsupported score form",
      "unsupported runtime command: scoreboard: unsupported score form: criterion air", "unsupported runtime command: summon: Error: transformation: matrix decomposition supports positive uniform scale and translation only"];
    expect(result.report.diagnostics).toEqual([
      ...rejected.map((command, i) => ({pack: "one", path: `data/demo/function/a.mcfunction:${i + 1}`, reason: "runtime command unsupported", command, error: errors[i]})),
      {pack: "one", path: `data/demo/function/a.mcfunction:${rejected.length + 1}`, reason: "entity NBT unsupported", command: nbtLine, error: expect.stringMatching(/^unsupported entity NBT: /)},
    ]);
    const warnings = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport);
    expect(warnings.map(w => w.code)).toEqual(["DP_RUNTIME_COMMAND", "DP_RUNTIME_COMMAND_SCORE_CRITERION", "DP_RUNTIME_COMMAND_DISPLAY_MATRIX", "DP_ENTITY_NBT"]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports why a line summons a type that Bedrock has no counterpart for (#1213)", () => {
  const types = ["illusioner", "fishing_bobber", "ominous_item_spawner"];
  const lines = types.flatMap(type => [`summon ${type}`, `summon ${type} ~ ~ ~ {Tags:["a"]}`, `execute summon ${type} run say`]);
  const world = packWorld([["one", 42, "function", {"a.mcfunction": ["summon ender_pearl", "summon small_fireball ~ ~ ~ {Tags:[\"a\"]}", ...lines].join("\n") + "\n"}]]);
  try {
    const {report} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(report.diagnostics.map(d => d.command)).toEqual(lines);
    for (const {command, reason, error} of report.diagnostics) {
      expect(error, command).toMatch(/BE に対応のない召喚エンティティ \S+ \((?:BE にない mob|Java でも召喚できない|BE では次の tick に消え)/);
      expect(classifyReason("datapack", reason === "runtime command unsupported" ? error! : reason)?.code, command).toBe(command!.startsWith("summon") ? "DP_RUNTIME_COMMAND_SUMMON_TYPE" : "DP_EXECUTE_STEP");
    }
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports unsupported advancement conditions and unresolved predicate references without dropping manual progress", () => {
  const world = mkdtempSync(join(tmpdir(), "je2be-trigger-report-"));
  try {
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({name: "", tag: nbt.compound({Data: nbt.compound({
      DataVersion: nbt.int(1), DataPacks: nbt.compound({Enabled: nbt.list("string", [nbt.string("file/probe")]), Disabled: nbt.list("string", [])}),
    })})}, "java")));
    const dir = join(world, "datapacks", "probe");
    mkdirSync(join(dir, "data", "probe", "advancement"), {recursive: true});
    writeFileSync(join(dir, "pack.mcmeta"), JSON.stringify({pack: {min_format: 42, max_format: 42}}));
    writeFileSync(join(dir, "data", "probe", "advancement", "events.json"), JSON.stringify({criteria: {
      tick: {trigger: "minecraft:tick", conditions: {player: [{condition: "minecraft:reference", name: "probe:missing"}]}},
      damage: {trigger: "minecraft:player_hurt_entity", conditions: {damage: {taken: {min: 2}}}},
      component: {trigger: "minecraft:using_item", conditions: {item: {components: {"minecraft:damage": 1}}}},
      custom: {trigger: "minecraft:using_item", conditions: {item: {predicates: {"minecraft:custom_data": {id: "key"}}}}},
      manual: {trigger: "minecraft:impossible"},
    }}));
    const result = collectDatapacks(world);
    const errors = result.report.diagnostics.filter(d => d.reason === "advancement trigger unsupported");
    expect(errors.map(d => d.error)).toEqual(expect.arrayContaining([
      "tick: missing predicate probe:missing", "damage: unsupported damage field taken", "component: unsupported component minecraft:damage",
    ]));
    expect(errors).toHaveLength(3);
    expect(result.packs[0]!.advancements!["probe:events"]!.criteria).toHaveLength(5);
    const components = result.report.diagnostics.filter(d => d.reason === "advancement item components approximated");
    expect(components.map(d => d.error)).toEqual([expect.stringMatching(/^custom: /)]);
    expect(classifyReason("datapack", components[0]!.reason)?.code).toBe("DP_ADVANCEMENT_ITEM_COMPONENTS");
    expect(classifyReason("datapack", errors[0]!.reason)?.code).toBe("DP_ADVANCEMENT_TRIGGER");
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports runtime scoreboard alias loss at its function line without omitting the function (#386)", () => {
  const command = 'scoreboard players display name Alice shown {"text":"Alias"}';
  const world = packWorld([["one", 42, "function", {"a.mcfunction": command + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(1);
    expect(result.nativeCommands).toEqual([]);
    expect(result.report.diagnostics).toEqual([{
      pack: "one", path: "data/demo/function/a.mcfunction:1", reason: "score display approximated", command,
      error: expect.stringContaining("per-score display names"),
    }]);
    expect(classifyReason("datapack", result.report.diagnostics[0]!.reason)).toMatchObject({code: "DP_SCORE_DISPLAY"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("runs the lines that only set how scores are drawn and reports that BE shows plain numbers (#810, #2267)", () => {
  const losses = new Map([
    ...["blank", 'fixed {"text":"-"}', 'styled {"color":"red"}'].map(format => [`scoreboard objectives modify shown numberformat ${format}`, numberFormatLoss] as const),
    ["scoreboard objectives modify shown rendertype hearts", renderTypeLoss],
    ["scoreboard objectives modify shown displayautoupdate true", autoUpdateLoss],
    ["scoreboard players display numberformat Alice shown blank", numberFormatLoss],
    ["scoreboard players display numberformat Alice shown", numberFormatLoss],
  ]);
  const lines = [...losses.keys()];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(lines.length);
    expect(result.nativeCommands).toEqual([]);
    expect(result.report.diagnostics).toEqual(lines.map((command, at) => ({pack: "one", path: `data/demo/function/a.mcfunction:${at + 1}`, reason: "score display approximated", command, error: losses.get(command)})));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports which hits the criteria for resisted damage miss, and nothing for the other damage criteria (#2182)", () => {
  const lines = ["damage_resisted", "damage_taken", "damage_dealt_resisted"].map(name => `scoreboard objectives add ${name} minecraft.custom:minecraft.${name}`);
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const {diagnostics} = collectDatapacks(world, {mappings, blocksJson: ""}).report;
    expect(diagnostics).toEqual([0, 2].map(at => ({pack: "one", path: `data/demo/function/a.mcfunction:${at + 1}`, reason: "score criterion approximated", command: lines[at], error: expect.stringContaining("full resistance")})));
    expect(classifyReason("datapack", diagnostics[0]!.reason)).toMatchObject({code: "DP_SCORE_CRITERION_PARTIAL"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports what BE cannot show of a styled objective name, and nothing for named colors (#787)", () => {
  const lines = ['scoreboard objectives add a dummy {"text":"A","color":"gold","bold":true}',
    'scoreboard objectives add b dummy {"text":"B","color":"#ff5454"}', 'scoreboard objectives add c dummy {"text":"C","underlined":true}'];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(3);
    expect(result.report.diagnostics).toEqual([
      {pack: "one", path: "data/demo/function/a.mcfunction:2", reason: "score display approximated", command: lines[1], error: expect.stringContaining("#ff5454")},
      {pack: "one", path: "data/demo/function/a.mcfunction:3", reason: "score display approximated", command: lines[2], error: expect.stringContaining("下線")},
    ]);
    expect(classifyReason("datapack", result.report.diagnostics[0]!.reason)).toMatchObject({code: "DP_SCORE_DISPLAY"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports where a boss bar is added as an approximated display, in fixed and macro lines (#949)", () => {
  const lines = ['bossbar add demo:bar "bar"', "bossbar set demo:bar value 3", '$bossbar add demo:$(id) "bar"'];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(3);
    expect(result.nativeCommands).toEqual([]);
    const reported = result.report.diagnostics.filter(d => d.reason === "bossbar display approximated");
    expect(reported.map(d => d.path)).toEqual(["data/demo/function/a.mcfunction:1", "data/demo/function/a.mcfunction:3"]);
    expect(result.report.diagnostics).toHaveLength(2);
    expect(classifyReason("datapack", reported[0]!.reason)).toMatchObject({code: "DP_BOSSBAR_DISPLAY"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports where the glowing effect is given as not shown, in fixed and macro lines (#2204)", () => {
  const lines = ["effect give @s minecraft:glowing 3 255 true", "effect clear @s minecraft:glowing", "$effect give @s minecraft:glowing $(time)", "$effect give @s minecraft:$(effect) 3"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const {packs, nativeCommands, report: {diagnostics}} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(packs[0]!.functions["demo:a"]).toHaveLength(4);
    expect(nativeCommands).toEqual([]);
    expect(diagnostics.filter(d => d.reason === "glowing not shown").map(d => d.path)).toEqual([1, 3].map(n => `data/demo/function/a.mcfunction:${n}`));
    expect(classifyReason("datapack", "glowing not shown")).toMatchObject({code: "DP_GLOWING_DISPLAY"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports damage types that Bedrock names differently or lacks, in fixed and macro lines (#962)", () => {
  const lines = ["damage @s 1 minecraft:magic", "damage @s 1", "damage @s 1 minecraft:in_wall", "damage @s 1 my:type", "$damage @s $(n)", "$damage @s $(n) my:type"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const {packs, nativeCommands, report: {diagnostics}} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(packs[0]!.functions["demo:a"]).toHaveLength(6);
    expect(nativeCommands).toEqual([]);
    expect(diagnostics.map(d => [Number(d.path!.split(":")[1]), d.reason]).sort((a, b) => Number(a[0]) - Number(b[0]))).toEqual([
      [2, "damage cause approximated"], [3, "damage cause approximated"], [4, "runtime command unsupported"], [5, "damage cause approximated"], [6, "runtime command unsupported"],
    ]);
    expect(classifyReason("datapack", "damage cause approximated")).toMatchObject({code: "DP_DAMAGE_CAUSE"});
    expect(diagnostics.find(d => d.reason === "runtime command unsupported")!.error).toBe(`unsupported runtime command: damage: ${damageTypeUnsupported}my:type`);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports where a player starts spectating as an approximated view, in fixed and macro lines (#1137)", () => {
  const lines = ["spectate @e[tag=cam,limit=1]", "spectate", "$spectate @e[tag=$(tag),limit=1]"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const {packs, nativeCommands, report: {diagnostics}} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(packs[0]!.functions["demo:a"]).toHaveLength(3);
    expect(nativeCommands).toEqual([]);
    expect(diagnostics.map(d => [d.path, d.reason])).toEqual([1, 3].map(n => [`data/demo/function/a.mcfunction:${n}`, "spectator view approximated"]));
    expect(classifyReason("datapack", diagnostics[0]!.reason)).toMatchObject({code: "DP_SPECTATE_VIEW"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports attributes that BE does not show, in fixed and macro lines (#961)", () => {
  const lines = ["attribute @s gravity base set 0", "attribute @s max_health base set 40", "$attribute @s scale base set $(scale)", "attribute @s gravity base reset",
    "attribute @s block_interaction_range base set 0", "attribute @s block_interaction_range base set 10", "$attribute @s max_health modifier remove a:$(id)"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
  try {
    const {packs, nativeCommands, report: {diagnostics}} = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(packs[0]!.functions["demo:a"]).toHaveLength(lines.length);
    expect(nativeCommands).toEqual([]);
    expect(diagnostics.map(d => [d.path, d.reason])).toEqual([1, 3, 6].map(n => [`data/demo/function/a.mcfunction:${n}`, "attribute without effect"]));
    expect(diagnostics[1]!.error).toMatch(/^attribute scale: /);
    expect(classifyReason("datapack", diagnostics[0]!.reason)).toMatchObject({code: "DP_ATTRIBUTE"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports every unsupported summon NBT key while retaining the runtime function (#459)", () => {
  const command = 'summon armor_stand ~ ~ ~ {Tags:["probe"],Rotation:[90f,0f],Silent:1b,Passengers:[]}';
  const world = packWorld([["one", 42, "function", {"a.mcfunction": command + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(1);
    expect(result.nativeCommands).toEqual([]);
    expect(result.report.diagnostics).toEqual(["Silent", "Passengers"].map(key => ({
      pack: "one", path: "data/demo/function/a.mcfunction:1", reason: "summon NBT approximated", command,
      error: expect.stringContaining(`summon NBT 未対応キー: ${key} (`),
    })));
    expect(classifyReason("datapack", result.report.diagnostics[0]!.reason)).toMatchObject({code: "DP_SUMMON_NBT"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports NoAI of summoned mobs only for the types Bedrock cannot stop (#1295, #1306)", () => {
  const commands = ["summon cat ~ ~ ~ {NoAI:1b}", "summon villager ~ ~ ~ {NoAI:1b,Tags:[\"a\"]}", "summon warden ~ ~ ~ {NoAI:1b}", "summon bat ~ ~ ~ {NoAI:1b}"];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": commands.join("\n") + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.report.diagnostics).toEqual([{
      pack: "one", path: "data/demo/function/a.mcfunction:3", reason: "summon NBT approximated", command: commands[2],
      error: "summon NBT 未対応キー: NoAI (NoAI: Bedrock stops only some mobs; not minecraft:warden)",
    }]);
    expect(classifyReason("datapack", result.report.diagnostics[0]!.reason)).toMatchObject({code: "DP_SUMMON_NBT"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports mannequin equipment limits only for a known mannequin target (#1053)", () => {
  const equipment = '{equipment:{head:{id:"minecraft:diamond_helmet"}}}';
  const commands = [
    `data merge entity @e[tag=gear_probe,limit=1] ${equipment}`,
    `data merge entity @e[type=armor_stand,limit=1] ${equipment}`,
    `data merge entity @e[type=mannequin,limit=1] ${equipment}`,
    `execute as @e[type=mannequin] at @s run data merge entity @s ${equipment}`,
    `execute as @e[type=mannequin] as @e[tag=gear_probe,limit=1] run data merge entity @s ${equipment}`,
  ];
  const world = packWorld([["one", 42, "function", {"a.mcfunction": commands.join("\n") + "\n"}]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(commands.length);
    expect(result.report.diagnostics).toEqual([2, 3].map(index => ({
      pack: "one", path: `data/demo/function/a.mcfunction:${index + 1}`, reason: "mannequin NBT approximated", command: commands[index],
      error: "mannequin equipment.head: mannequin supports only mainhand",
    })));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports only the marker names that Bedrock cannot hold (#990)", () => {
  const bad = 'summon marker ~ ~ ~ {CustomName:{selector:"@p"},Tags:["a"]}';
  const world = packWorld([["one", 71, "function", {"a.mcfunction": 'summon marker ~ ~ ~ {CustomName:{text:"Named",color:"aqua"},data:{a:1}}\n' + bad + "\n"}]], 4325);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(2);
    expect(result.report.diagnostics).toEqual([{
      pack: "one", path: "data/demo/function/a.mcfunction:2", reason: "summon NBT approximated", command: bad,
      error: expect.stringMatching(/^summon NBT 未対応キー: CustomName \(.*static text component/),
    }]);
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports the marker keys it leaves out like command blocks do (#1234)", () => {
  const omitted = 'summon marker ~ ~ ~ {Silent:1b,Health:3f,data:{a:1},UUID:[I;1,2,3,4]}';
  const world = packWorld([["one", 71, "function", {"a.mcfunction": `summon marker ~ ~ ~ {Tags:["a"],Rotation:[1f,2f],data:{a:1},UUID:[I;1,2,3,4]}\n${omitted}\n`}]], 4325);
  try {
    expect(collectDatapacks(world, {mappings, blocksJson: ""}).report.diagnostics).toEqual(["Silent", "Health"].map(key => ({
      pack: "one", path: "data/demo/function/a.mcfunction:2", reason: "summon NBT approximated", command: omitted,
      error: `summon NBT 未対応キー: ${key} (not applied to markers)`,
    })));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("joins backslash continuations and reports diagnostics at the logical line's first physical line (#623)", () => {
  const world = packWorld([["one", 42, "function", {
    "a.mcfunction": 'tellraw @a \\\n  {"text":"a"}\n# c\ntellraw @a[nbt=!{Brain:{}}] \\\r\n\t{"text":"b"}\n',
    "b.mcfunction": "say\n  say\\\n",
    "c.mcfunction": "say \\\n\nsw\\\n  ing x\n",
  }]]);
  try {
    const result = collectDatapacks(world, {mappings, blocksJson: ""});
    expect(result.packs[0]!.functions["demo:a"]).toHaveLength(2);
    expect(result.packs[0]!.functions).not.toHaveProperty("demo:b");
    expect(result.packs[0]!.functions).not.toHaveProperty("demo:c");
    expect(result.report.diagnostics).toEqual([
      expect.objectContaining({pack: "one", path: "data/demo/function/a.mcfunction:4", reason: "entity NBT selector unsupported", command: 'tellraw @a[nbt=!{Brain:{}}] {"text":"b"}'}),
      {pack: "one", path: "data/demo/function/b.mcfunction:2", reason: "line continuation at end of file"},
      {pack: "one", path: "data/demo/function/c.mcfunction:1", reason: "command parse failed", command: "say ", error: "行末の空白はコマンドとして読めない（4文字目）"},
      expect.objectContaining({pack: "one", path: "data/demo/function/c.mcfunction:3", reason: "command parse failed", command: "swing x"}),
    ]);
    expect(classifyReason("datapack", "line continuation at end of file")).toMatchObject({code: "DP_LINE_CONTINUATION_EOF"});
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reads every enabled pack with the world's DataVersion, whatever its pack.mcmeta declares (#629)", () => {
  // A wide range that covers several catalogued versions (#432, ambiguous by itself), formats older than
  // every grammar, and the world's own.
  const packs: Record<string, object> = { wide: { pack_format: 121, min_format: [61], max_format: [999] }, old1: { pack_format: 1 }, old10: { pack_format: 10 }, own: { pack_format: 71 } };
  const world = packWorld(Object.keys(packs).map(name => [name, 0, "functions", { "functions.mcfunction": "say\n" }]), 4325);
  try {
    for (const [name, pack] of Object.entries(packs)) {
      writeFileSync(join(world, "datapacks", name, "pack.mcmeta"), JSON.stringify({ pack }));
      mkdirSync(join(world, "datapacks", name, "data", "demo", "function"));
      writeFileSync(join(world, "datapacks", name, "data", "demo", "function", "function.mcfunction"), "say\n");
    }
    const result = collectDatapacks(world);
    // Java 26.3, 1.21 and 1.20.6 load only the world's directory name, parsed with the world's grammar
    // (packages/bridge/src/pack-format-world-version.servers.test.ts).
    expect(result.packs.map(pack => [pack.name, pack.grammar, Object.keys(pack.functions)])).toEqual(
      Object.keys(packs).map(name => [name, "1.21.5", ["demo:function"]]));
    expect(result.report.omitted).toEqual(["functions"]);
    expect(result.report.diagnostics).toEqual([]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("ignores notes in resource directories and still reports other directory names and unread resources (#1062)", () => {
  const world = packWorld([["one", 71, "function", { "a.mcfunction": "say\n", "ReadMe.md": "# notes\n" }]], 4325);
  try {
    const write = (path: string, body: string) => {
      const file = join(world, "datapacks", "one", "data", path);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, body);
    };
    for (const note of ["demo/predicate/notes.txt", "demo/advancement/ReadMe.md", "demo/loot_table/memo.txt", "demo/tags/function/ReadMe.md",
      "demo/tags/entity_type/ReadMe.md", "demo/recipe/ReadMe.md", "demo/function/sub/notes.json"]) write(note, "notes\n");
    let result = collectDatapacks(world);
    expect(Object.keys(result.packs[0]!.functions)).toEqual(["demo:a"]);
    expect(result.report.omitted).toEqual([]);
    expect(collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport)
      .map(warning => warning.code)).not.toContain("DP_FUNCTION_DIRECTORY");

    // The other version's directory and resources the converter does not read are still reported.
    write("demo/functions/b.mcfunction", "say\n");
    write("demo/tags/functions/load.json", JSON.stringify({ values: ["demo:b"] }));
    write("demo/recipe/r.json", "{}");
    write("demo/worldgen/biome/b.json", "{}");
    result = collectDatapacks(world);
    expect(result.report.omitted).toEqual(["functions", "recipe", "tags/functions", "worldgen"]);
    const codes = collectWarnings({scores: {skipped: []}, entities: {skipped: [], fields: []}, storage: {errors: []}, datapacks: result.report} as unknown as ConvertReport).map(warning => warning.code);
    expect(codes).toEqual(expect.arrayContaining(["DP_FUNCTION_DIRECTORY", "DP_OMITTED"]));
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("falls back to the pack's own range only when the world has no DataVersion", () => {
  const world = packWorld([["ranged", 61, "function", { "a.mcfunction": "say\n" }], ["unknown", 999, "function", { "b.mcfunction": "say\n" }]], null);
  try {
    const result = collectDatapacks(world);
    expect(result.packs.map(pack => [pack.name, pack.grammar, Object.keys(pack.functions)])).toEqual([["ranged", "1.21.4", ["demo:a"]], ["unknown", undefined, []]]);
    expect(result.report.diagnostics).toEqual([
      expect.objectContaining({ pack: "unknown", path: "pack.mcmeta", reason: "unavailable", error: expect.stringMatching(/対象外の版.*pack_format 999/) }),
    ]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports a world DataVersion without a grammar for each pack instead of using the pack's range", () => {
  const world = packWorld([["own", 61, "function", { "a.mcfunction": "say\n" }]], 9999);
  try {
    const result = collectDatapacks(world);
    expect(result.packs[0]!.functions).toEqual({});
    expect(result.report.diagnostics).toEqual([
      expect.objectContaining({ pack: "own", path: "pack.mcmeta", reason: "unavailable", error: expect.stringMatching(/対象外の版.*DataVersion 9999/) }),
    ]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("tells an uninstalled supported version from an unsupported one (#944)", () => {
  // 3839 (1.20.6) is catalogued but not in the mocked installation.
  const world = packWorld([["own", 61, "function", { "a.mcfunction": "say\n" }]], 3839);
  try {
    expect(collectDatapacks(world).report.diagnostics).toEqual([
      expect.objectContaining({ reason: "unavailable", error: expect.stringMatching(/未導入.*setup:converter -- --accept-mojang-eula 1\.20\.6 /) }),
    ]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports a pack without a grammar once and reads none of its contents (#772)", () => {
  const world = packWorld([
    ["one", 26, "functions", { "a.mcfunction": "say\n", "b.mcfunction": "say\n" }],
    ["two", 26, "functions", { "c.mcfunction": "say\n" }],
  ], 9999);
  try {
    const write = (path: string, body: object) => {
      const file = join(world, "datapacks", "one", "data", path);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, JSON.stringify(body));
    };
    write("minecraft/tags/functions/load.json", { values: ["demo:a"] });
    write("minecraft/tags/functions/tick.json", { values: ["demo:b", "demo:missing"] });
    write("demo/tags/entity_types/mobs.json", { values: ["#demo:missing"] });
    write("demo/advancements/flag.json", { criteria: { flag: { trigger: "minecraft:unsupported" } } });
    write("demo/predicates/check.json", { condition: "minecraft:unsupported" });
    write("demo/loot_tables/chest.json", {});
    const result = collectDatapacks(world);
    expect(result.report.diagnostics).toEqual(["one", "two"].map(pack => ({ pack, path: "pack.mcmeta", reason: "unavailable", error: expect.stringContaining("対象外の版") })));
    expect(result.packs).toEqual(["one", "two"].map(name => ({ name, functions: {}, tags: {} })));
    expect(result.report).toMatchObject({ functions: 0, omitted: [] });
    expect([...result.omittedFunctions].sort()).toEqual(["#minecraft:load", "#minecraft:tick", "demo:a", "demo:b", "demo:c"]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("tells calls of functions the packs never had from calls of functions the converter left out (#1379)", () => {
  const world = packWorld([
    ["one", 42, "function", { "a.mcfunction": "say\nfunction demo:none\nreturn run function demo:bad\nfunction demo:b\n", "b.mcfunction": "say\n", "over.mcfunction": "function demo:none\n" }],
    ["two", 42, "function", { "bad.mcfunction": "invalid\nfunction demo:none\n", "over.mcfunction": "say\n" }],
  ], 1);
  try {
    const result = collectDatapacks(world);
    expect(result.report.diagnostics.filter(({ reason }) => reason.startsWith("called function"))).toEqual([
      { pack: "one", path: "data/demo/function/a.mcfunction:2", command: "function demo:none", reason: "called function missing", error: "demo:none" },
      { pack: "one", path: "data/demo/function/a.mcfunction:3", command: "return run function demo:bad", reason: "called function omitted", error: "demo:bad" },
    ]);
    expect([...result.omittedFunctions]).toEqual(["demo:bad"]);
    expect(classifyReason("datapack", "called function missing")).toMatchObject({ code: "DP_FUNCTION_MISSING" });
    expect(classifyReason("datapack", "called function omitted")).toMatchObject({ code: "DP_FUNCTION_OMITTED" });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it.each([1, null])("reads files named only by their extension as <namespace>: (#1637, DataVersion %s)", dataVersion => {
  const world = packWorld([["one", dataVersion === null ? 999 : 42, "function", { ".mcfunction": "say\n" }], ["one", dataVersion === null ? 999 : 42, "function/sub", { ".mcfunction": "say\n" }]], dataVersion);
  const write = (path: string, value: unknown) => {
    mkdirSync(join(world, "datapacks/one/data", path, ".."), { recursive: true });
    writeFileSync(join(world, "datapacks/one/data", path), JSON.stringify(value));
  };
  try {
    write("minecraft/tags/function/tick.json", { values: ["demo:"] });
    write("demo/tags/function/.json", { values: ["demo:sub/"] });
    write("demo/predicate/.json", { type: "minecraft:random_chance", chance: 1 });
    write("demo/loot_table/.json", { type: "minecraft:generic", pools: [] });
    write("demo/advancement/.json", { criteria: { c: { trigger: "minecraft:impossible" } }, rewards: { function: "demo:" } });
    const result = collectDatapacks(world);
    if (dataVersion === null) {
      expect([...result.omittedFunctions].sort()).toEqual(["#demo:", "#minecraft:tick", "demo:", "demo:sub/"]);
      return;
    }
    expect(result.report).toMatchObject({ functions: 2, omitted: [], diagnostics: [] });
    const [pack] = result.packs;
    expect(Object.keys(pack!.functions).sort()).toEqual(["demo:", "demo:sub/"]);
    expect([pack!.predicates, pack!.lootTables].map(resources => Object.keys(resources ?? {}))).toEqual([["demo:"], ["demo:"]]);
    expect(pack!.advancements).toMatchObject({ "demo:": { reward: "demo:" } });
    const state = new RuntimeState();
    expect(loadDatapacks(state, JSON.parse(JSON.stringify({ schemaVersion: 1, packs: result.packs }))).skippedTags).toEqual([]);
    expect(Object.fromEntries(state.functionTags)).toEqual({ "minecraft:tick": ["demo:"], "demo:": ["demo:sub/"] });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports function tags that name omitted or missing functions and keeps the runtime loadable (#630)", () => {
  const world = mkdtempSync(join(tmpdir(), "je2be-packs-"));
  try {
    const strings = (values: string[]): NbtTag => ({ type: "list", elementType: "string", value: values.map(value => ({ type: "string", value })) });
    const compound = (entries: [string, NbtTag][]): NbtTag & { type: "compound" } => ({ type: "compound", value: new Map(entries) });
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: compound([["Data", compound([["DataVersion", { type: "int", value: 1 }], ["DataPacks", compound([["Enabled", strings(["vanilla", "file/one", "file/two"])], ["Disabled", strings([])]])]])]]) }, "java")));
    const write = (pack: string, path: string, body: string) => {
      mkdirSync(join(world, "datapacks", pack, path, ".."), { recursive: true });
      writeFileSync(join(world, "datapacks", pack, path), body);
    };
    for (const pack of ["one", "two"]) write(pack, "pack.mcmeta", JSON.stringify({ pack: { min_format: 42, max_format: 42 } }));
    write("one", "data/demo/function/a.mcfunction", "say\n");
    write("one", "data/demo/function/bad.mcfunction", "say\n$say $(\n");
    write("one", "data/demo/function/over.mcfunction", "say\n");
    write("two", "data/demo/function/over.mcfunction", "invalid\n");
    write("one", "data/minecraft/tags/function/load.json", JSON.stringify({ values: ["demo:a", "demo:bad", { id: "demo:bad", required: false }] }));
    write("one", "data/demo/tags/function/undefined.json", JSON.stringify({ values: ["demo:a", "demo:none"] }));
    write("one", "data/demo/tags/function/nested.json", JSON.stringify({ values: ["#demo:undefined", "demo:a"] }));
    write("one", "data/demo/tags/function/clean.json", JSON.stringify({ values: ["demo:a"] }));
    write("two", "data/demo/tags/function/over.json", JSON.stringify({ values: ["demo:over"] }));
    write("two", "data/demo/tags/function/shape.json", JSON.stringify({ values: 3 }));
    const result = collectDatapacks(world);
    expect(result.report.diagnostics.map(({ pack, path, reason }) => [pack, path, reason])).toEqual([
      ["one", "data/demo/function/bad.mcfunction:2", "invalid macro placeholder"],
      ["two", "data/demo/function/over.mcfunction:1", "command parse failed"],
      ["two", "data/demo/tags/function/shape.json", "invalid tag JSON"],
      ["one", "data/minecraft/tags/function/load.json", "function tag entry omitted"],
      ["two", "data/demo/tags/function/over.json", "function tag entry omitted"],
      ["one", "data/demo/tags/function/nested.json", "function tag not loaded"],
      ["one", "data/demo/tags/function/undefined.json", "function tag not loaded"],
    ]);
    expect(result.report.diagnostics.find(d => d.reason === "function tag entry omitted")?.error).toContain("demo:bad");
    expect(result.report.diagnostics.find(d => d.path.endsWith("undefined.json"))?.error).toContain("demo:none");
    // The failed top-most definition hides the earlier pack's copy, as in Java.
    expect(result.packs.map(p => Object.keys(p.functions).sort())).toEqual([["demo:a"], []]);
    expect(result.packs[0]!.tags["minecraft:load"]).toEqual({ values: ["demo:a", { id: "demo:bad", required: false }, { id: "demo:bad", required: false }] });
    const state = new RuntimeState();
    const loaded = loadDatapacks(state, JSON.parse(JSON.stringify({ schemaVersion: 1, packs: result.packs })));
    expect(loaded.skippedTags.map(tag => tag.id)).toEqual(["demo:nested", "demo:undefined"]);
    expect(Object.fromEntries(state.functionTags)).toEqual({ "minecraft:load": ["demo:a"], "demo:clean": ["demo:a"], "demo:over": [] });
    expect(classifyReason("datapack", "function tag entry omitted")).toMatchObject({ code: "DP_TAG_ENTRY_OMITTED" });
    expect(classifyReason("datapack", "function tag not loaded")).toMatchObject({ code: "DP_TAG_NOT_LOADED" });
  } finally {
    rmSync(world, { recursive: true, force: true });
  }
});

describe("unsafe data packs are rejected before they reach the conversion (#633)", () => {
  const mcmeta = Buffer.from(JSON.stringify({ pack: { pack_format: 42 } }));
  /** A world whose only enabled pack is `pack.zip` with these bytes, or a folder `pack` filled by `fill`. */
  function zipWorld(bytes: Uint8Array | ((path: string) => void)): string {
    const world = mkdtempSync(join(tmpdir(), "je2be-unsafe-"));
    const name = typeof bytes === "function" ? "pack" : "pack.zip";
    writeFileSync(join(world, "level.dat"), gzipSync(writeNbt({ name: "", tag: compound([["Data", compound([["DataVersion", { type: "int", value: 1 }], ["DataPacks", compound([["Enabled", strings([`file/${name}`])], ["Disabled", strings([])]])]])]]) }, "java")));
    mkdirSync(join(world, "datapacks"));
    const path = join(world, "datapacks", name);
    if (typeof bytes === "function") { mkdirSync(path); bytes(path); } else writeFileSync(path, bytes);
    return world;
  }
  /** Offset of the first central directory header. */
  const central = (bytes: Uint8Array) => Buffer.from(bytes).indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
  function expectRejected(bytes: Uint8Array | ((path: string) => void), message: RegExp): void {
    const world = zipWorld(bytes);
    try { expect(() => collectDatapacks(world)).toThrow(message); } finally { rmSync(world, { recursive: true, force: true }); }
  }

  it("still reads a valid ZIP pack", () => {
    const world = zipWorld(zipSync({ "pack.mcmeta": mcmeta, "data/demo/function/a.mcfunction": Buffer.from("say\n") }));
    try { expect(collectDatapacks(world).packs[0]!.functions).toEqual({ "demo:a": [expect.any(String)] }); }
    finally { rmSync(world, { recursive: true, force: true }); }
  });

  it("rejects an archive larger than the limit without reading it", () => {
    expectRejected(path => { rmSync(path, { recursive: true }); writeFileSync(path, ""); truncateSync(path, ZIP_MAX_BYTES + 1); }, /compressed size limit/);
  });

  it("rejects a declared expanded size over the limit", () => {
    const bytes = zipSync({ "pack.mcmeta": mcmeta, "data/a": Buffer.from("a".repeat(1000)) });
    new DataView(bytes.buffer).setUint32(central(bytes) + 24, ZIP_MAX_BYTES + 1, true);
    expectRejected(bytes, /expanded size limit/);
  });

  it("stops inflating a bomb whose header claims a small size", () => {
    const bytes = zipSync({ "data/a": Buffer.alloc(1024 * 1024) }, { level: 9 });
    new DataView(bytes.buffer).setUint32(central(bytes) + 24, 16, true);
    // Inflation stops at the declared size + 1 instead of expanding the whole entry.
    expectRejected(bytes, /Cannot create a Buffer larger than 17 bytes/);
  });

  // The count limit is injected so the boundary needs 4 entries instead of 10,001 (#767).
  const limits = { files: 3, bytes: ZIP_MAX_BYTES };
  const entries = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`data/${i}`, new Uint8Array()]));
  function withTemp(body: (dir: string) => void): void {
    const dir = mkdtempSync(join(tmpdir(), "je2be-limit-"));
    try { body(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
  }

  it("rejects more entries than the limit", () => withTemp(dir => {
    const path = join(dir, "pack.zip");
    writeFileSync(path, zipSync(entries(limits.files)));
    expect(readDatapackZip(path, limits).size).toBe(limits.files);
    writeFileSync(path, zipSync(entries(limits.files + 1)));
    expect(() => readDatapackZip(path, limits)).toThrow(/count limit/);
  }));

  it.each(["../outside", "/absolute", "data/../../outside", "data\\..\\..\\evil", "data/C:evil", "C:/evil", "link"])("rejects the unsafe entry %s", name => {
    const bytes = zipSync({ [name]: Buffer.from("target") });
    if (name === "link") new DataView(bytes.buffer).setUint32(central(bytes) + 38, 0o120777 << 16, true);
    expectRejected(bytes, /unsafe ZIP entry/);
  });

  it("rejects encrypted and unsupported compression entries", () => {
    const encrypted = zipSync({ "data/a": Buffer.from("x") });
    const view = new DataView(encrypted.buffer);
    view.setUint16(central(encrypted) + 8, view.getUint16(central(encrypted) + 8, true) | 1, true);
    expectRejected(encrypted, /unsupported ZIP entry/);
    const method = zipSync({ "data/a": Buffer.from("x") });
    new DataView(method.buffer).setUint16(central(method) + 10, 12, true);
    expectRejected(method, /unsupported ZIP entry/);
  });

  it("rejects an entry whose CRC32 does not match", () => {
    const bytes = zipSync({ "pack.mcmeta": mcmeta });
    const view = new DataView(bytes.buffer);
    view.setUint32(central(bytes) + 16, view.getUint32(central(bytes) + 16, true) ^ 1, true);
    expectRejected(bytes, /size or checksum/);
  });

  it("applies the same file count and size limits to folder packs", () => {
    withTemp(dir => {
      for (let i = 0; i < limits.files; i++) writeFileSync(join(dir, String(i)), "");
      expect(readDatapackDirectory(dir, limits).size).toBe(limits.files);
      writeFileSync(join(dir, String(limits.files)), "");
      expect(() => readDatapackDirectory(dir, limits)).toThrow(/file count limit/);
    });
    expectRejected(path => { writeFileSync(join(path, "big"), ""); truncateSync(join(path, "big"), ZIP_MAX_BYTES + 1); }, /size limit/);
  });
});

it("compiles loot tables and reports what they and loot lines cannot do (#894)", () => {
  const world = packWorld([["one", 61, "function", { "a.mcfunction": "loot spawn 1 2 3 loot demo:chest\nloot spawn 1 2 3 kill @e\ndata modify block 1 2 3 LootTable set value \"demo:chest\"\ndata modify block 1 2 3 LootTable set value \"minecraft:chests/b\"\n", "b.mcfunction": "loot spawn 1 2 3 loot demo:none\n" }]], 4189);
  try {
    const write = (path: string, body: unknown) => {
      const file = join(world, "datapacks", "one", "data", path);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, typeof body === "string" ? body : JSON.stringify(body));
    };
    const item = (rest: object = {}) => ({ pools: [{ rolls: 1, entries: [{ type: "item", name: "stone", ...rest }] }] });
    write("demo/loot_table/chest.json", item({ functions: [{ function: "exploration_map" }, { function: "set_count", count: 2 }] }));
    write("demo/loot_table/outer.json", { pools: [{ rolls: 1, entries: [{ type: "loot_table", value: "demo:gone" }] }] });
    write("demo/loot_table/broken.json", "{");
    write("demo/loot_tables/old.json", item());
    write("minecraft/loot_table/chests/a.json", item());
    const result = collectDatapacks(world);
    expect(Object.keys(result.packs[0]!.lootTables!).sort()).toEqual(["demo:chest", "demo:outer", "minecraft:chests/a"]);
    expect(result.packs[0]!.lootTables!["demo:chest"]).toMatchObject({ pools: [{ entries: [{ kind: "item", functions: [{ kind: "count", count: 2 }] }] }] });
    // 1.21 renamed the directory.
    expect(result.report.omitted).toEqual(["loot_tables"]);
    expect(result.report.diagnostics.map(({ path, reason, error }) => [path.replace("data/", ""), reason, error]).sort()).toEqual([
      ["demo/function/a.mcfunction:2", "loot command unsupported", "loot の入力 kill は未対応"],
      ["demo/function/a.mcfunction:4", "block NBT unsupported", "バニラのルートテーブル minecraft:chests/b は変換後のワールドにない"],
      ["demo/function/b.mcfunction:1", "function not loaded by Java", "ルートテーブル demo:none がない"],
      ["demo/loot_table/broken.json", "loot table unsupported", expect.stringContaining("定義を読めない")],
      ["demo/loot_table/chest.json", "loot table unsupported", "アイテム修飾子 minecraft:exploration_map は未対応で、適用しない"],
      ["demo/loot_table/outer.json", "loot table unsupported", "ルートテーブル demo:gone がデータパックにない"],
      ["minecraft/loot_table/chests/a.json", "vanilla loot table override limited", undefined],
    ]);
    const warnings = collectWarnings({ scores: { skipped: [] }, entities: { skipped: [], fields: [] }, storage: { errors: [] }, datapacks: result.report } as unknown as ConvertReport);
    expect(new Set(warnings.map(w => w.code))).toEqual(new Set(["DP_OMITTED", "DP_LOOT_TABLE", "DP_LOOT_COMMAND", "DP_LOOT_OVERRIDE", "DP_BLOCK_NBT", "DP_FUNCTION_UNLOADED"]));
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("delegates a fill whose filter spreads over several Bedrock IDs without a warning (#1085)", () => {
  const row = (java: string, states: Record<string, string>, bedrock: string) => ({java: {id: `minecraft:${java}`, states}, bedrock: {id: `minecraft:${bedrock}`, states: {}}});
  const split = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, items: [], blocks: [
    row("stone", {}, "stone"), ...["water", "lava"].flatMap(id => [row(id, {level: "0"}, id), row(id, {level: "1"}, `flowing_${id}`)]),
    ...["0", "1"].map(level => row("light", {level}, `light_block_${level}`)),
  ]});
  const filters = {water: ["water", "flowing_water"], lava: ["lava", "flowing_lava"], light: ["light_block_0", "light_block_1"]};
  const line = (filter: string) => `fill 0 0 0 1 1 1 minecraft:stone replace minecraft:${filter}`;
  const world = packWorld([["one", 42, "function", {"a.mcfunction": Object.keys(filters).map(line).join("\n")}]]);
  try {
    const result = collectDatapacks(world, {mappings: split, blocksJson: ""});
    expect(result.report.diagnostics).toEqual([]);
    expect(result.nativeCommands).toEqual(Object.entries(filters).map(([java, ids]) => [line(java), ids.map(line).join("\n")]));
  } finally { rmSync(world, {recursive: true, force: true}); }
});

it("reports name= whose Java name the runtime cannot read (#1210)", () => {
  const lines = ["execute as @a[name=Farmer] run say", "execute as @e[name=Bessie] run say", "execute as @e[type=cow,name=Farmer] run say", "execute as @e[name=Farmer] run say", 'execute as @e[type=item,name=!"Water Bottle"] run say', "execute as @e[type=villager,name=Mason] run say"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const { report } = collectDatapacks(world, { mappings, blocksJson: "" });
    const warnings = collectWarnings({ datapacks: report, entities: { skipped: [], fields: [] }, scores: { skipped: [] }, storage: { errors: [] } } as unknown as ConvertReport);
    expect(warnings.map(w => [w.what, w.code, w.severity])).toEqual([
      [lines[3], "DP_SELECTOR_NAME_TARGET", "action"], [lines[4], "DP_SELECTOR_NAME_TARGET", "action"], [lines[5], "DP_SELECTOR_NAME_TARGET", "action"],
    ]);
    expect(classifyReason("chain", report.diagnostics.find(d => d.reason === "selector name unchecked")!.error!)).toMatchObject({ code: "CHAIN_SELECTOR_NAME_TARGET" });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports what a write of a dropped item's stack does not keep (#1353), and the types that frames can get (#1417)", () => {
  // The other forms are in packages/bridge/src/dropped-item-lines.data.test.ts, with the real grammar.
  const lines = [
    "data merge entity @e[type=item,limit=1] {Item:{count:2}}",
    'data modify entity @s Item.components."minecraft:custom_data".a set value 1',
    "data modify entity @e[type=glow_item_frame,limit=1] Item.count set value 2",
    'data modify entity @e[type=item,limit=1] Item set value {id:"minecraft:nope",count:1}',
    "data modify entity @e[type=glow_item_frame,limit=1] Item set from entity @e[type=item,limit=1] Item",
  ];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const { report } = collectDatapacks(world, { mappings, blocksJson: "" });
    const warnings = collectWarnings({ datapacks: report, entities: { skipped: [], fields: [] }, scores: { skipped: [] }, storage: { errors: [] } } as unknown as ConvertReport);
    expect(warnings.map(w => [w.what, w.code, w.severity])).toEqual([
      [lines[0], "DP_DROPPED_ITEM_REPLACED", "caution"], [lines[1], "DP_DROPPED_ITEM_REPLACED", "caution"], [lines[2], "DP_FRAME_SELECTOR", "caution"], [lines[3], "DP_ENTITY_NBT", "action"],
      [lines[4], "DP_FRAME_ITEM_TYPE", "caution"], [lines[4], "DP_FRAME_SELECTOR", "caution"],
    ]);
    expect(["dropped item replaced", "frame item type limited"].map(reason => classifyReason("chain", report.diagnostics.find(d => d.reason === reason)!.error!)?.code)).toEqual(["CHAIN_DROPPED_ITEM_REPLACED", "CHAIN_FRAME_ITEM_TYPE"]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports what a read of a dropped item's whole NBT leaves out as a caution (#1497)", () => {
  const lines = ["data modify entity @e[type=item,limit=1] Fire set from entity @e[type=item,limit=1]", "data modify entity @e[type=item,limit=1] Fire set from entity @s"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const { report } = collectDatapacks(world, { mappings, blocksJson: "" });
    const warnings = collectWarnings({ datapacks: report, entities: { skipped: [], fields: [] }, scores: { skipped: [] }, storage: { errors: [] } } as unknown as ConvertReport);
    expect(warnings.map(w => [w.what, w.code, w.severity])).toEqual([[lines[0], "DP_DROPPED_ITEM_NBT", "caution"], [lines[1], "DP_ENTITY_NBT", "action"]]);
    expect(classifyReason("chain", report.diagnostics[0]!.error!)).toMatchObject({ code: "CHAIN_DROPPED_ITEM_NBT" });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports the frame selectors and the frame keys that Bedrock cannot reproduce (#1222)", () => {
  const lines = ["execute as @e[type=item_frame,tag=!a] run say", "execute as @e[type=item_frame,tag=a] run say", "execute as @e[type=!item_frame] run say", "execute as @e[tag=a] run say",
    "summon item_frame ~ ~ ~ {Tags:[a],Invisible:1b,Invulnerable:1b}", "summon item_frame ~ ~ ~ {Tags:[a],Fixed:1b,Invulnerable:1b}"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const { report } = collectDatapacks(world, { mappings, blocksJson: "" });
    const warnings = collectWarnings({ datapacks: report, entities: { skipped: [], fields: [] }, scores: { skipped: [] }, storage: { errors: [] } } as unknown as ConvertReport);
    expect(warnings.map(w => [w.what, w.code, w.severity])).toEqual([[lines[0], "DP_FRAME_SELECTOR", "caution"], ...Array<unknown>(2).fill([lines[4], "DP_SUMMON_NBT", "caution"])]);
    for (const key of ["Invisible", "Invulnerable"]) expect(warnings.some(w => w.detail?.includes(`${key} (`)), key).toBe(true);
    expect(classifyReason("chain", report.diagnostics[0]!.error!)).toMatchObject({ code: "CHAIN_FRAME_SELECTOR" });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("reports the boat selectors that players' boats can meet (#879)", () => {
  const lines = ["kill @e[type=oak_boat]", "execute as @e[type=oak_boat,tag=a] run say", "kill @e[type=pig]"];
  const world = packWorld([["one", 42, "function", { "a.mcfunction": `${lines.join("\n")}\n` }]]);
  try {
    const { report } = collectDatapacks(world, { mappings, blocksJson: "" });
    const warnings = collectWarnings({ datapacks: report, entities: { skipped: [], fields: [] }, scores: { skipped: [] }, storage: { errors: [] } } as unknown as ConvertReport);
    expect(warnings.map(w => [w.what, w.code, w.severity])).toEqual([[lines[0], "DP_BOAT_SELECTOR", "caution"]]);
    expect(classifyReason("chain", report.diagnostics[0]!.error!)).toMatchObject({ code: "CHAIN_BOAT_SELECTOR" });
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("makes one structure per item that summoned frames show (#1222)", () => {
  const frame = (data: string) => `summon item_frame ~ ~ ~ {Facing:1b,Item:{id:"minecraft:clock",count:1${data}}}`, heart = ',components:{"minecraft:custom_data":{a:1}}';
  const world = packWorld([["one", 42, "function", { "a.mcfunction": [frame(""), frame(heart), `execute as @a run ${frame(heart)}`].join("\n") }]]);
  try {
    const clock = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: [{javaId: "minecraft:clock", bedrockId: "minecraft:clock"}]});
    const result = collectDatapacks(world, { mappings: clock, blocksJson: "" });
    const made = frameStructures(result, new Map([["minecraft:clock", "minecraft:clock"]]), new Map());
    expect(made).toHaveLength(2);
    for (const [id] of made) expect(id).toMatch(/^je2be:frame\.0\.[0-9a-f]{16}$/);
    expect(frameStructures(result, new Map(), new Map())).toEqual([]);
  } finally { rmSync(world, { recursive: true, force: true }); }
});

it("numbers the maps of frames that the world has data for, and reports the others (#1849)", () => {
  const ids = new Map([["minecraft:filled_map", "minecraft:filled_map"]]), savedMaps = new Set([0, 5]);
  const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: [...ids].map(([javaId, bedrockId]) => ({javaId, bedrockId}))});
  const map = (id: number) => `{id:"minecraft:filled_map",count:1,components:{"minecraft:map_id":${id}}}`, target = "@e[type=item_frame,limit=1]";
  const read = (...lines: string[]) => {
    const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}]]);
    try {
      const result = collectDatapacks(world, {mappings, blocksJson: "", savedMaps});
      const structures = frameStructures(result, ids, new Map(), [], savedMaps).map(([id, bytes]): [string, any] => {
        const {palette: {default: {block_palette: [block], block_position_data: {0: {block_entity_data: entity}}}}} = (nbtToPlain(readNbt(bytes, "bedrock").tag) as any).structure;
        expect(block.states.item_frame_map_bit).toBe(1);
        return [id, entity.Item.tag?.map_uuid];
      });
      return {numbers: Object.fromEntries(structures), errors: result.report.diagnostics.flatMap(({path, error}) => error?.includes("map_id") ? [`${path.split(":").at(-1)} ${error}`] : [])};
    } finally { rmSync(world, {recursive: true, force: true}); }
  };
  const id = (item: NbtTag) => frameStructureId(false, 0, item), lost = (line: number, number: number) =>
    `${line} アイテムの見た目: minecraft:map_id の番号 ${number} の地図データがワールドになく、額縁の地図は番号も絵もない地図に変わる`;
  const summoned = read(`summon item_frame ~ ~ ~ {Item:${map(5)}}`, `execute as @a run summon item_frame ~ ~ ~ {Item:${map(9)}}`);
  expect(Object.values(summoned.numbers)).toEqual(["5", undefined]);
  expect(summoned.errors).toEqual([lost(2, 9)]);
  // A path or a copy names no whole stack, so the runtime looks the structure up by the number.
  const written = read("summon item_frame ~ ~ ~ {Facing:0b}", `data modify entity ${target} Item.components."minecraft:map_id" set value 0`, `data modify entity ${target} Item.components."minecraft:map_id" set value 9`);
  expect(written.numbers).toEqual({[id(mapLook(0))]: "0", [id(plainFrameItem("minecraft:filled_map"))]: undefined});
  expect(written.errors).toEqual([lost(3, 9)]);
});

it("makes structures for the items that lines write into frames (#1417)", () => {
  const ids = new Map(["clock", "apple", "stick", "emerald"].map(id => ["minecraft:" + id, "minecraft:" + id]));
  const items = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, blocks: [], items: [...ids].map(([javaId, bedrockId]) => ({javaId, bedrockId}))});
  const named = nbt.compound({id: nbt.string("minecraft:clock"), count: nbt.int(1)}), target = "@e[type=glow_item_frame,limit=1]";
  const saved: PlacedEntity[] = [];
  const made = (...lines: string[]) => {
    const world = packWorld([["one", 42, "function", {"a.mcfunction": lines.join("\n") + "\n"}], ["one", 42, "loot_table", {"t.json": "{}"}]]);
    try { return frameStructures(collectDatapacks(world, {mappings: items, blocksJson: ""}), ids, new Map([["demo:t", {pools: [{rolls: 1, entries: [{kind: "item", id: "minecraft:emerald"}]}]}]]), saved).map(([id]) => id).sort(); }
    finally { rmSync(world, {recursive: true, force: true}); }
  };
  const shows = (turned: number, ...list: (string | NbtTag)[]) => list.map(item => frameStructureId(true, turned, typeof item === "string" ? plainFrameItem("minecraft:" + item) : item)).sort();
  const frame = "summon glow_item_frame ~ ~ ~ {ItemRotation:2b}", write = `data modify entity ${target} Item`;
  expect(made(frame, `${write} set value {id:"minecraft:clock",count:1}`)).toEqual(shows(2, "clock", named));
  expect(made(frame, `${write}.id set value "minecraft:apple"`, "give @a clock")).toEqual(shows(2, "apple"));
  expect(made(frame, `loot replace entity ${target} container.0 loot demo:t`)).toEqual(shows(2, "emerald"));
  // The type is not known here, so every item that the packs name can appear.
  expect(made(frame, `${write} set from storage a:b c`, "give @a clock", "give @a stick")).toEqual(shows(2, "clock", "stick"));
  // Nothing summons a frame, and dropped items need no structure.
  expect(made(`${write} set value {id:"minecraft:clock",count:1}`)).toEqual([]);
  expect(made(frame, 'data modify entity @e[type=item,limit=1] Item.id set value "minecraft:apple"')).toEqual([]);
  // A saved frame gets the structures in its own rotation, though nothing summons one.
  saved.push({type: "je2be:glow_item_frame", dimension: "minecraft:overworld", pos: {x: 0, y: 0, z: 0}, rot: {x: 0, y: 0}, tags: ["a"], persistent: true, equipment: [], scores: [], savedFrame: {facing: 1, turned: 3}});
  expect(made(`${write} set value {id:"minecraft:clock",count:1}`)).toEqual(shows(3, "clock", named));
});
