// #977: 書き直す1件（関数・チェーン）の文脈。自作のパックと1本のチェーンで確かめる。
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { deflateSync, gzipSync } from "node:zlib";
import { nbt, writeNbt, type CommandTreeNode, type NbtTag } from "@je2be/core";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ConvertOptions } from "./convert.ts";
import { fixedJavaDataVersion, fixedJavaVersion } from "./java-grammars.ts";
import { collectRewriteContext, type ContextTarget } from "./rewrite-context.ts";

const installed = vi.hoisted(() => ({ grammars: [] as unknown[] }));
vi.mock("./java-grammars.ts", async (original) => ({ ...await original<typeof import("./java-grammars.ts")>(), loadJavaGrammars: () => installed.grammars }));
vi.mock("./vanilla-recipes.ts", () => ({ loadVanillaRecipes: () => ({ recipes: new Map(), itemTags: new Map(), files: ["advancement/story/root.json"] }) }));
vi.mock("./entity-type-tags.ts", async (original) => ({ ...await original<typeof import("./entity-type-tags.ts")>(), collectEntityTypeTags: () => undefined }));

const arg = (parser: string, extra: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "argument", parser, ...extra });
const lit = (children: Record<string, CommandTreeNode>, extra: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "literal", children, ...extra });
const leaf: Partial<CommandTreeNode> = { executable: true };
const entities = { type: "entities", amount: "multiple" };
const objective = (next: Partial<CommandTreeNode>) => arg("minecraft:objective", next);
const tree: CommandTreeNode = { type: "root", children: {
  say: lit({ message: arg("minecraft:message", leaf) }),
  function: lit({ name: arg("minecraft:function", { ...leaf, children: { with: lit({ storage: lit({ source: arg("minecraft:resource_location", leaf) }) }) } }) }),
  schedule: lit({ function: lit({ function: arg("minecraft:function", { children: { time: arg("minecraft:time", leaf) } }) }) }),
  tag: lit({ targets: arg("minecraft:entity", { properties: entities, children: { add: lit({ name: arg("brigadier:string", { ...leaf, properties: { type: "word" } }) }) } }) }),
  team: lit({
    list: lit({ team: arg("minecraft:team", leaf) }),
    add: lit({ team: arg("brigadier:string", { ...leaf, properties: { type: "word" } }) }),
    join: lit({ team: arg("minecraft:team", { ...leaf, children: { members: arg("minecraft:score_holder", { ...leaf, properties: { amount: "multiple" } }) } }) }),
  }),
  summon: lit({ entity: arg("minecraft:resource", { ...leaf, properties: { registry: "minecraft:entity_type" }, children: { pos: arg("minecraft:vec3", { ...leaf, children: { nbt: arg("minecraft:nbt_compound_tag", leaf) } }) } }) }),
  scoreboard: lit({ players: lit({
    set: lit({ targets: arg("minecraft:score_holder", { properties: { amount: "multiple" }, children: { objective: objective({ children: { score: arg("brigadier:integer", leaf) } }) } }) }),
    get: lit({ target: arg("minecraft:score_holder", { properties: { amount: "single" }, children: { objective: objective(leaf) } }) }),
  }) }),
  execute: lit({
    run: { type: "literal" },
    as: lit({ targets: arg("minecraft:entity", { properties: entities, redirect: ["execute"] }) }),
    if: lit({ entity: lit({ entities: arg("minecraft:entity", { ...leaf, properties: entities, redirect: ["execute"] }) }) }),
    store: lit({ result: lit({ score: lit({ targets: arg("minecraft:score_holder", { properties: { amount: "multiple" }, children: { objective: objective({ redirect: ["execute"] }) } }) }) }) }),
  }),
} };

const overworld = "minecraft:overworld";
let dir: string, world: string, options: ConvertOptions;
const write = (file: string, body: string | Buffer) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
const gz = (value: Record<string, NbtTag>) => gzipSync(writeNbt({ name: "", tag: nbt.compound(value) }, "java"));

/** データパック `gate` と、(0, 0, 0) から南へ続くチェーン */
function makeWorld(files: Record<string, string>, commands: string[] = ["say hi"]): void {
  const strings = (values: string[]) => nbt.list("string", values.map(nbt.string));
  write(join(world, "level.dat"), gz({ Data: nbt.compound({ DataVersion: nbt.int(fixedJavaDataVersion),
    DataPacks: nbt.compound({ Enabled: strings(["file/gate"]), Disabled: strings([]) }) }) }));
  write(join(world, "datapacks/gate/pack.mcmeta"), JSON.stringify({ pack: { pack_format: 101 } }));
  for (const [path, body] of Object.entries(files)) write(join(world, "datapacks/gate/data", path), body);
  const states = new BigInt64Array(256);
  commands.forEach((_, z) => { states[z] = z ? 2n : 1n; });
  const block = (name: string) => nbt.compound({ Name: nbt.string(name), Properties: nbt.compound({ facing: nbt.string("south"), conditional: nbt.string("false") }) });
  const body = deflateSync(writeNbt({ name: "", tag: nbt.compound({
    sections: nbt.list("compound", [nbt.compound({ Y: nbt.byte(0), block_states: nbt.compound({
      palette: nbt.list("compound", [nbt.compound({ Name: nbt.string("minecraft:air") }), block("minecraft:command_block"), block("minecraft:chain_command_block")]),
      data: { type: "longArray", value: states },
    }) })]),
    block_entities: nbt.list("compound", commands.map((command, z) => nbt.compound({ id: nbt.string("minecraft:command_block"),
      x: nbt.int(0), y: nbt.int(0), z: nbt.int(z), Command: nbt.string(command), auto: nbt.byte(z ? 1 : 0) }))),
  }) }, "java"));
  const region = Buffer.alloc(3 * 4096);
  region.writeUInt32BE((2 << 8) | 1, 0);
  region.writeUInt32BE(body.length + 1, 8192);
  region[8196] = 2;
  region.set(body, 8197);
  write(join(world, "region", "r.0.0.mca"), region);
}
const context = (target: ContextTarget) => collectRewriteContext(world, target, options);
const fn = (id: string) => context({ kind: "function", id });

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "je2be-context-"));
  for (const name of ["TMPDIR", "TEMP", "TMP"]) vi.stubEnv(name, dir);
  world = join(dir, "world");
  const commandsJson = join(dir, "commands.json"), blocksJson = join(dir, "blocks.json"), mappingsJson = join(dir, "mappings.json");
  write(commandsJson, JSON.stringify(tree));
  write(blocksJson, "{}");
  write(mappingsJson, JSON.stringify({ schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [] }));
  for (const name of ["LICENSE.geyser.txt", "NOTICE.txt"]) write(join(dir, name), "");
  installed.grammars = [{ version: fixedJavaVersion, dataVersion: fixedJavaDataVersion, packFormat: 101, packMinor: 0, textFormat: "snbt", commandsPath: commandsJson, commandsSha256: createHash("sha256").update(JSON.stringify(tree)).digest("hex"), source: { functionDirectory: "function" } }];
  options = { java: "", chunkerJar: "", rewrite: { commandsJson, blocksJson, mappingsJson } };
});
afterEach(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

const pack = {
  "demo/function/join.mcfunction": "# 受付\nteam join red @e[tag=p1]\nteam list other\nfunction demo:count\nschedule function demo:later 5t\n",
  "demo/function/count.mcfunction": "execute store result score #red t if entity @e[team=red]\nfunction demo:deep\n",
  "demo/function/deep.mcfunction": "say deep\n",
  "demo/function/later.mcfunction": "say later\n",
  "demo/function/spawn.mcfunction": "summon armor_stand 0 0 0 {Tags:[\"p1\"]}\n",
  "demo/function/blue.mcfunction": "execute if entity @e[team=blue] run say blue\n",
  "demo/function/unrelated.mcfunction": "scoreboard players set #secret other 1\n",
  "demo/function/again.mcfunction": "schedule function demo:join 1s\n",
  "demo/advancement/enter.json": JSON.stringify({ criteria: { hit: { trigger: "minecraft:impossible" } }, rewards: { function: "demo:join" } }),
  "minecraft/tags/function/tick.json": JSON.stringify({ values: ["demo:join"] }),
};

it("保存済みの schedule の予約を、関数の呼び出し元に出す (#1830)", () => {
  makeWorld(pack);
  const event = (name: string, type: string) => nbt.compound({ id: nbt.string(name), trigger_time: { type: "long", value: 30n },
    callback: nbt.compound({ type: nbt.string(type), id: nbt.string(name.replace("#", "")) }) });
  write(join(world, "level.dat"), gz({ Data: nbt.compound({ DataVersion: nbt.int(fixedJavaDataVersion), Time: { type: "long", value: 10n },
    DataPacks: nbt.compound({ Enabled: nbt.list("string", [nbt.string("file/gate")]), Disabled: nbt.list("string", []) }) }) }));
  write(join(world, "data/minecraft/scheduled_events.dat"), gz({ data: nbt.compound({ events: nbt.list("compound", [event("demo:unrelated", "minecraft:function"), event("#minecraft:tick", "minecraft:function_tag")]) }) }));
  expect(fn("demo:unrelated").callers).toEqual([{ kind: "saved_schedule", ticks: 20 }]);
  expect(fn("demo:join").callers).toContainEqual({ kind: "saved_schedule", tag: "#minecraft:tick", ticks: 20 });
  expect(fn("demo:deep").callers).not.toContainEqual(expect.objectContaining({ kind: "saved_schedule" }));
});

it("関数の本文・IR・診断と、呼び出し元・呼び出し先、team join を読む @e[team=…] を出す", () => {
  makeWorld(pack, ["function demo:join", "execute if entity @e[team=red] run say open"]);
  const result = fn("demo:join");

  expect(result.target).toMatchObject({ kind: "function", id: "demo:join", pack: "gate", path: "data/demo/function/join.mcfunction" });
  expect(result.body).toBe(pack["demo/function/join.mcfunction"]);
  expect(result.lines.map(({ line, command }) => [line, command])).toEqual([
    [2, "team join red @e[tag=p1]"], [3, "team list other"], [4, "function demo:count"], [5, "schedule function demo:later 5t"]]);
  expect(result.lines[0]!.ir).toMatchObject({ command: { name: "team" } });
  expect(result.lines[0]!.diagnostics).toEqual([]);
  expect(result.lines[1]!.diagnostics).toEqual([expect.objectContaining({ code: "DP_NATIVE_UNSUPPORTED", severity: "action" })]);

  expect(result.callers).toEqual(expect.arrayContaining([
    { kind: "function_tag", tag: "#minecraft:tick", runs: "毎 tick" },
    { kind: "advancement", advancement: "demo:enter", criteria: ["hit"] },
    expect.objectContaining({ via: "schedule", function: "demo:again", line: 1 }),
    expect.objectContaining({ via: "function", kind: "command_block", pos: [0, 0, 0], heads: [[0, 0, 0]] }),
  ]));
  expect(result.callers).toHaveLength(4);
  expect(result.callees).toEqual([
    expect.objectContaining({ via: "function", function: "demo:count", at: 4, loaded: true }),
    expect.objectContaining({ via: "schedule", function: "demo:later", at: 5, loaded: true }),
  ]);
  expect(result.reachable).toEqual(["demo:deep"]);

  const state = (name: string) => result.states.find(entry => entry.state === name)!;
  expect(state("team red").target).toEqual([{ at: 2, access: "write" }]);
  expect(state("team red").others.map(site => [site.function ?? site.pos, site.access])).toEqual([["demo:count", "read"], [[0, 0, 1], "read"]]);
  // 所属は1つなので、赤に入れると青を読む行にも効く
  expect(state("team *").others.map(site => site.function)).toContain("demo:blue");
  expect(state("tag p1").others).toEqual([expect.objectContaining({ function: "demo:spawn", access: "write" })]);
  // 関わらない行の本文は出さない
  expect(JSON.stringify(result)).not.toContain("#secret");
});

it("チェーンの各ブロックと、データパックの側で同じチームを読む行を出す", () => {
  makeWorld(pack, ["team join red @e[tag=p1]", "function demo:count", "team list other"]);
  const result = context({ kind: "chain", dimension: overworld, head: [0, 0, 0] });

  expect(result.target).toMatchObject({ kind: "chain", chain: { status: "runtime", skipped: [{ at: { pos: [0, 0, 2] } }] } });
  expect(result.body).toBeUndefined();
  expect(result.lines.map(({ pos, block, command }) => [pos, block, command])).toEqual([
    [[0, 0, 0], { kind: "impulse", facing: "south", conditional: false, auto: false }, "team join red @e[tag=p1]"],
    [[0, 0, 1], { kind: "chain", facing: "south", conditional: false, auto: true }, "function demo:count"],
    [[0, 0, 2], { kind: "chain", facing: "south", conditional: false, auto: true }, "team list other"],
  ]);
  expect(result.lines[0]!.diagnostics.map(({ severity }) => severity)).not.toContain("action");
  expect(result.lines[2]!.diagnostics.map(({ severity }) => severity)).toContain("action");
  expect(result.callees).toEqual([expect.objectContaining({ function: "demo:count", at: "0 0 1" })]);
  expect(result.reachable).toEqual(["demo:deep"]);
  const red = result.states.find(({ state }) => state === "team red")!;
  expect(red.target).toEqual([{ at: "0 0 0", access: "write" }]);
  expect(red.others.map(site => [site.function, site.access])).toEqual([["demo:count", "read"], ["demo:join", "write"]]);

  expect(() => context({ kind: "chain", dimension: overworld, head: [0, 0, 1] })).toThrow("先頭を指定してください: 0 0 0");
  expect(() => context({ kind: "chain", dimension: overworld, head: [5, 0, 0] })).toThrow("コマンドブロックがありません");
});

it("マクロや読めない行など、依存を数え切れない理由を出す", () => {
  makeWorld({
    "demo/function/set.mcfunction": "scoreboard players set #a kit_1 1\nfunction demo:data with storage demo:args\n",
    "demo/function/data.mcfunction": "$scoreboard players set $(who) $(name) 1\n",
    "demo/function/kits.mcfunction": "$scoreboard players set #a kit_$(n) 1\n",
    "demo/function/other.mcfunction": "$scoreboard players set #a door_$(n) 1\n",
    "demo/function/fixed.mcfunction": "$scoreboard players set $(who) kit_1 1\n",
    "demo/function/call.mcfunction": "$function demo:$(name)\n",
    "demo/function/broken.mcfunction": "say ok\nnot a command\n",
  });
  const result = fn("demo:set");
  const sites = (text: string) => result.uncounted.filter(({ reason }) => reason.includes(text)).flatMap(({ sites }) => sites).map(site => "function" in site ? site.function : undefined);
  expect(sites("状態の名前がマクロの値")).toEqual(["demo:data", "demo:kits"]);
  expect(sites("呼ぶ関数がマクロの値")).toEqual(["demo:call"]);
  expect(result.states.find(({ state }) => state === "score kit_1")!.others.map(site => [site.function, site.command])).toEqual([
    ["demo:fixed", "$scoreboard players set $(who) kit_1 1"]]);
  expect(result.states.map(({ state }) => state)).toContain("storage demo:args");

  // 名前がマクロの値で決まる対象は、仮の値から読んだ状態を出さない
  const macro = fn("demo:data");
  expect(macro.states).toEqual([]);
  expect(macro.uncounted[0]).toMatchObject({ total: 1, sites: [{ line: 1, command: "$scoreboard players set $(who) $(name) 1" }] });

  const broken = fn("demo:broken");
  expect(broken.lines.map(({ ir }) => ir === null)).toEqual([false, true]);
  expect(broken.uncounted.map(({ reason }) => reason)).toEqual([expect.stringContaining("関数全体が Java でも動かない"), "対象の行を Java の文法で解析できない",
    "呼ぶ関数がマクロの値で決まり、対象を呼び得る"]);
  expect(() => fn("demo:none")).toThrow("関数がありません: demo:none");
});
