// #1089: Java 1.21.1 以前の容器の鍵（`Lock`、名前の文字列）の一致の規則と、コマンドで書いたときの成否。
// JE2BE_LOCK_RESULTS にディレクトリを渡すと結果を書き出す。1.21.2 以降の `lock` は java.servers.test.ts にある。
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { startScenarioJava } from "../../packages/bridge/src/scenario/datapack.ts";
import { scenarioJavaVersion } from "../../packages/bridge/src/scenario/java-version.ts";
import { javaTicks } from "../../packages/bridge/src/scenario/run.ts";

const here = dirname(fileURLToPath(import.meta.url));
const bot = "LockAlice";
const blocks = ["chest", "trapped_chest", "barrel", "hopper", "dispenser", "dropper", "furnace", "blast_furnace", "smoker", "brewing_stand", "white_shulker_box", "beacon", "ender_chest", "jukebox", "lectern", "decorated_pot", "chiseled_bookshelf"];
const red = '{"text":"x","color":"red"}';
/** For each `Lock`: the JSON names of the held sticks, or a stack without one. */
const held: Record<string, string[]> = {
  "x": ["(empty hand)", "(no name)", "(offhand)", "(item_name)", "(book title)", '"x"', '{"text":"x"}', red, '["x"]', '{"text":"","extra":[{"text":"x","bold":true}]}', '"X"', '"x "', '"§cx"'],
  "": ["(empty hand)", "(no name)"],
  "Stick": ["(no name)", '"Stick"'],
  "Stone": ['{"translate":"block.minecraft.stone"}'],
  "block.minecraft.stone": ['{"translate":"block.minecraft.stone"}'],
  "§cx": ['"§cx"', red, '"x"'],
  '{"text":"x"}': ['"x"'],
};

it.each(["1.20.4", "1.21.1"])("records which held items open a container with Lock on Java %s", async version => {
  const runtime = await scenarioJavaVersion({version}, true), components = version !== "1.20.4";
  const java = await startScenarioJava({functions: {}}, runtime, JavaServer.startCarpet);
  const results: Record<string, unknown> = {};
  try {
    const at = "8 80 10";
    const run = async (command: string) => (await java.exec(command)).replace(/^Modified block data.*$/, "ok");
    const test = async (condition: string) => /Test passed/.test(await java.exec(`execute ${condition}`));
    const lockOf = async (pos = at) => (await java.exec(`data get block ${pos} Lock`)).replace(/^.*block data: /, "").replace(/^Found no elements.*$/, "none");
    const place = async (block: string) => { await run("fill 6 79 9 11 82 11 air"); return run(`setblock ${at} ${block}`); };
    await run("tick freeze");
    await run("fill 0 78 0 20 78 20 stone");
    await run("fill 6 79 6 10 79 8 stone");
    await java.spawnFakePlayer(bot, [8.5, 80, 8.5]);
    await run(`gamemode survival ${bot}`);
    await run('data modify storage t:t v set value "stored"');
    await run("scoreboard objectives add t dummy");

    const commands: Record<string, unknown> = results.commands = {};
    const block = 'barrel{Lock:"a"}';
    for (const command of [
      `data get block ${at} Lock`, `data get block ${at} lock`, `data remove block ${at} Lock`,
      ...['"b"', '"a"', '""', "5", "{}", '{items:"minecraft:stone"}'].map(value => `data modify block ${at} Lock set value ${value}`),
      `data modify block ${at} Lock set from storage t:t v`, `data modify block ${at} Lock set string storage t:t v 1 3`,
      `data modify block ${at} Lock merge value {a:1}`, `data modify block ${at} Lock append value "b"`,
      `data modify block ${at} lock set value {items:"minecraft:stone"}`,
      `data merge block ${at} {Lock:"b"}`, `data merge block ${at} {Lock:""}`, `data merge block ${at} {Lock:5}`, `data merge block ${at} {Items:[]}`,
      `execute store result block ${at} Lock int 1 run data get storage t:t v`,
      `setblock ${at} barrel`, `setblock ${at} barrel[facing=up]`, `setblock ${at} barrel destroy`, `setblock ${at} barrel{}`, `setblock ${at} barrel{Items:[]}`,
      `setblock ${at} barrel{Lock:"a"}`, `setblock ${at} barrel{Lock:"b"}`, `setblock ${at} barrel{Lock:5}`, `setblock ${at} barrel{lock:{items:"minecraft:stone"}}`, `setblock ${at} chest`,
      `fill ${at} ${at} barrel[facing=up]`, `fill ${at} ${at} barrel{Lock:"b"}`, `setblock ${at} barrel[facing=up]{Lock:"b"}`, `setblock ${at} barrel[facing=up]{Items:[]}`, `setblock ${at} barrel{Lock:"b"} destroy`,
    ]) {
      await place(block);
      const first = await run(command), lock = await lockOf();
      commands[command] = [first, lock, await run(command)];
    }
    await place(block);
    await run(`execute store result score r t run data get block ${at} Lock`);
    commands.length = (await run("scoreboard players get r t")).replace(/^\D*/, "");
    commands.filters = Object.fromEntries(await Promise.all([`data block ${at} Lock`, `data block ${at} {Lock:"a"}`, `data block ${at} {Lock:"b"}`, `block ${at} barrel{Lock:"a"}`, `block ${at} barrel{Lock:"b"}`].map(async condition => [condition, await test(`if ${condition}`)])));
    await run("clone 8 80 10 8 80 10 10 80 10");
    commands.cloned = await lockOf("10 80 10");

    const types: Record<string, unknown> = results.blocks = {};
    for (const type of blocks) types[type] = [await place(type), await run(`data modify block ${at} Lock set value "a"`), await lockOf()];

    const reset = async (stack?: string) => {
      await run(`tp ${bot} 8.5 80 8.5`);
      await run(`clear ${bot}`);
      if (!stack || stack === "(empty hand)") return void await javaTicks(java, 6);
      const named = (name: string) => components ? `stick[custom_name='${name}']` : `stick{display:{Name:'${name}'}}`;
      const item = stack === "(no name)" ? "stick" : stack === "(offhand)" ? named('"x"')
        : stack === "(book title)" ? components ? 'written_book[written_book_content={title:"x",author:"a"}]' : 'written_book{title:"x",author:"a",pages:[]}'
        : stack === "(item_name)" ? "stick[item_name='\"x\"']" : named(stack);
      expect(await run(`item replace entity ${bot} weapon.${stack === "(offhand)" ? "offhand" : "mainhand"} with ${item}`)).toContain("Replaced");
      await javaTicks(java, 6);
    };
    const use = async (x: number) => {
      await run(`player ${bot} look at ${x}.5 80.5 10.1`);
      await run(`player ${bot} use once`);
      await javaTicks(java, 4);
    };
    const opens: Record<string, Record<string, boolean>> = results.opens = {};
    for (const [lock, stacks] of Object.entries(held)) {
      opens[lock] = {};
      for (const stack of stacks) {
        if (stack === "(item_name)" && !components) continue;
        await place(`barrel{Lock:${JSON.stringify(lock)}}`);
        await reset(stack);
        await use(8);
        opens[lock][stack] = await test(`if block ${at} barrel[open=true]`);
      }
    }
    // Both halves of a large chest (facing north, the left half is the western one). Opening a half unpacks its loot table.
    const double: Record<string, unknown> = results.double = {};
    for (const clicked of [8, 9]) for (const stack of ["(no name)", '"x"']) {
      await place('chest[facing=north,type=left]{Lock:"x",LootTable:"minecraft:chests/igloo_chest"}');
      await run('setblock 9 80 10 chest[facing=north,type=right]{LootTable:"minecraft:chests/igloo_chest"}');
      await reset(stack);
      await use(clicked);
      double[`locked 8, clicked ${clicked}, ${stack}`] = [!await test("if data block 8 80 10 LootTable"), !await test("if data block 9 80 10 LootTable")];
    }
  } finally {
    const output = process.env.JE2BE_LOCK_RESULTS;
    if (output) writeFileSync(join(output, `results.java.${version}.json`), JSON.stringify(results, null, 2) + "\n");
    await java.stop();
  }
  expect(results).toEqual(JSON.parse(readFileSync(join(here, `results.java.${version}.json`), "utf8")));
}, 240_000);

/** Java upgrades a chunk of an older world when it loads it. */
it("records what Java 26.3 makes of a Lock saved by 1.21.1", async () => {
  const names = ["a", "§cx", 'say "hi" \\'], work = mkdtempSync(join(tmpdir(), "je2be-lock-upgrade-")), world = join(work, "world");
  try {
    const old = await JavaServer.start({runtime: (await scenarioJavaVersion({version: "1.21.1"}))!.runtime});
    try {
      await old.exec("forceload add 0 0");
      for (const [x, name] of names.entries()) expect(await old.exec(`setblock ${x} 80 0 barrel{Lock:${JSON.stringify(name)}}`)).toContain("Changed");
      await old.dump({});
      cpSync(old.worldDirectory, world, {recursive: true});
    } finally { await old.stop(); }
    const java = await JavaServer.start({world});
    try {
      const read = async (x: number, key: string) => (await java.exec(`data get block ${x} 80 0 ${key}`)).replace(/^.*block data: /, "");
      // The name becomes the JSON text of a custom_name, which 1.21.5 and later read as the text itself, with the quotes.
      const upgraded = [`'"a"'`, `'"§cx"'`, String.raw`'"say \\"hi\\" \\\\"'`];
      for (const [x, name] of upgraded.entries()) {
        expect(await read(x, "Lock")).toBe("Found no elements matching Lock");
        expect(await read(x, "lock")).toBe(`{components: {"minecraft:custom_name": ${name}}}`);
      }
    } finally { await java.stop(); }
  } finally { rmSync(work, {recursive: true, force: true}); }
}, 240_000);

/** Java 1.21.5 began to write the NBT of `setblock` into a block that already has the state. */
it.each(["1.21.4", "1.21.5"])("records setblock with NBT on an equal state on Java %s", async version => {
  const java = await JavaServer.start({runtime: (await scenarioJavaVersion({version}))!.runtime});
  try {
    await java.exec("setblock 0 80 0 barrel");
    const written = version === "1.21.5", items = '{Items:[{Slot:0b,id:"minecraft:stone",count:1}]}';
    expect(await java.exec(`setblock 0 80 0 barrel${items}`)).toContain(written ? "Changed the block" : "Could not set the block");
    expect(await java.exec("execute if data block 0 80 0 Items[0]")).toContain(written ? "Test passed" : "Test failed");
  } finally { await java.stop(); }
}, 120_000);
