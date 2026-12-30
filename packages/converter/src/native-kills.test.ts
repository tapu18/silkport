import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CommandParser, MappingLookup, toCommandIR, type CommandTreeNode, type RewriteContext } from "@je2be/core";
import { expect, it } from "vitest";
import { writeInitPack } from "./init-pack-writer.ts";
import { NativeKills } from "./native-kills.ts";

const arg = (parser: string, rest: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "argument", parser, ...rest });
const lit = (rest: Partial<CommandTreeNode> = {}): CommandTreeNode => ({ type: "literal", ...rest });
const entities = (rest: Partial<CommandTreeNode>) => arg("minecraft:entity", { properties: { type: "entities", amount: "multiple" }, ...rest });
const tree: CommandTreeNode = { type: "root", children: {
  execute: lit({ children: { run: lit(), as: lit({ children: { targets: entities({ redirect: ["execute"] }) } }) } }),
  kill: lit({ executable: true, children: { targets: entities({ executable: true }) } }),
  say: lit({ children: { message: arg("minecraft:message", { executable: true }) } }),
} };
const ctx: RewriteContext = { parser: new CommandParser(tree, { textFormat: "snbt" }), mappings: new MappingLookup({
  schemaVersion: 1, source: { repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {} }, blocks: [], items: [],
}), blockDefaults: () => undefined };
const replace = (kills: NativeKills, java: string, native: string) => {
  const parsed = ctx.parser.parse(java);
  if (!parsed.ok) throw Error(parsed.error.message);
  return kills.replace(toCommandIR(java, parsed.nodes), native);
};

it("防具立てを選びうる kill を、装備を空にしてから消す関数に替える", () => {
  const kills = new NativeKills(ctx);
  expect(replace(kills, "kill @e[type=minecraft:armor_stand,tag=a]", "kill @e[type=armor_stand,tag=a]"))
    .toBe("execute if entity @e[type=armor_stand,tag=a] run function je2be/kill/0");
  expect(replace(kills, "execute as @e[tag=b] run kill @s", "execute as @e[tag=b] run kill @s"))
    .toBe("execute as @e[tag=b] run execute if entity @s run function je2be/kill/1");
  expect(replace(kills, "execute as @e[tag=b] run kill", "execute as @e[tag=b] run kill"))
    .toBe("execute as @e[tag=b] run execute if entity @s run function je2be/kill/1");
  expect([...kills.functions.keys()]).toEqual(["je2be/kill/strip", "je2be/kill/0", "je2be/kill/1"]);
  expect(kills.functions.get("je2be/kill/0")).toEqual(["execute as @e[type=armor_stand,tag=a] run function je2be/kill/strip", "kill @e[type=armor_stand,tag=a]"]);
  expect(kills.functions.get("je2be/kill/strip")).toHaveLength(6);
});

it("防具立てを選ばない kill とほかのコマンドは替えない", () => {
  const kills = new NativeKills(ctx);
  for (const command of ["kill @e[type=item]", "kill @e[type=!armor_stand]", "kill @a", "kill", "kill @s", "say kill @e",
    "execute as @e[type=item] run kill @s", "execute as @a run kill @s"]) expect(replace(kills, command, command), command).toBeUndefined();
  expect(kills.functions.size).toBe(0);
});

it("関数をパックに書き、中身が変わればパックの UUID も変える", () => {
  const dirs = [0, 1].map(() => mkdtempSync(join(tmpdir(), "je2be-kills-")));
  try {
    const [plain, filled] = dirs.map(dir => join(dir, "behavior_packs/je2be_init")) as [string, string];
    writeInitPack(dirs[0]!);
    writeInitPack(dirs[1]!, { functions: new Map([["je2be/kill/0", ["kill @e[tag=a]"]]]) });
    expect(existsSync(join(plain, "functions"))).toBe(false);
    expect(readFileSync(join(filled, "functions/je2be/kill/0.mcfunction"), "utf8")).toBe("kill @e[tag=a]\n");
    const uuid = (pack: string) => JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8")).header.uuid;
    expect(uuid(filled)).not.toBe(uuid(plain));
  } finally { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); }
});
