import { mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BedrockServer } from "@je2be/bridge";
import { writeInitPack } from "@je2be/converter";
import { bedrockEntityType } from "@je2be/core/host";
import { expect, it } from "vitest";
import { paths } from "../../bridge/src/paths.ts";
import { jsonLines, waitForLog } from "../../bridge/src/poc-kit.ts";

// Inside a tick the host keeps its enumerations and an index of tags until something may have changed them (#1321, #1505). After each operation of one
// tick, the kept answer must equal that of a second session outside a tick, which enumerates every time.

const javaTypes = Object.keys((JSON.parse(readFileSync(join(paths.commandsReport, "..", "registries.json"), "utf8")) as Record<string, {entries: object}>)["minecraft:entity_type"]!.entries);

it("shows spawns, tags, moves and removals of the same tick in the next enumeration in BDS", async () => {
  const root = mkdtempSync(join(tmpdir(), "je2be-entity-roster-"));
  try {
    writeInitPack(root);
    const pack = join(root, "behavior_packs", "je2be_init");
    const main = join(pack, "scripts", "main.js");
    renameSync(main, join(pack, "scripts", "runtime.js"));
    writeFileSync(main, `
import { Dimension, EntityTypes, ItemStack, system, world } from "@minecraft/server";
import { RuntimeSession } from "./runtime.js";
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id !== "je2be:entity_roster") return;
  const session = new RuntimeSession(undefined, command => ({command, completion: "synchronous"}));
  try {
    const overworld = world.getDimension("overworld");
    const host = session.state.host, fresh = new RuntimeSession().state.host;
    const context = {position: [8, 100, 8], rotation: [0, 0], anchor: "feet", dimension: "minecraft:overworld"};
    const run = command => session.rewriteHost.runCommand(command, context);
    const hints = [undefined, {tags: ["a"], playersOnly: false}, {tags: ["b"], playersOnly: false}, {tags: ["a", "b"], playersOnly: false},
      {tags: [], playersOnly: false, type: "minecraft:pig"}, {tags: [], playersOnly: true}, {tags: ["a"], playersOnly: false, type: "minecraft:pig"},
      {tags: ["b"], playersOnly: true}, {tags: ["c"], playersOnly: false}, {tags: ["c", "a"], playersOnly: false}, {tags: ["d"], playersOnly: false}];
    const list = (source, hint) => source.entities(hint).map(e => [e.id, e.type, e.dimension, e.position, e.tags]);
    for (let i = 0; i < 12; i++) {
      const entity = overworld.spawnEntity(i % 2 ? "minecraft:pig" : "minecraft:armor_stand", {x: 5.5 + (i * 7) % 10, y: 100, z: 5.5 + (i * 3) % 10});
      if (i % 3 === 0) entity.addTag("a");
      if (i % 4 === 0) entity.addTag("b");
    }
    const pigs = () => fresh.entities().filter(e => e.type === "minecraft:pig");
    const report = {steps: []};
    const step = (name, change) => {
      const before = JSON.stringify(hints.map(hint => list(host, hint)));
      const result = change();
      const now = hints.map(hint => list(host, hint)), expected = hints.map(hint => list(fresh, hint));
      report.steps.push({name, result, changed: before !== JSON.stringify(now), same: JSON.stringify(now) === JSON.stringify(expected),
        ...(hints[4] && {pigs: now[4].length === pigs().length})});
    };
    report.dimensions = [];
    session.beginTick();
    step("query", () => run("gamerule commandblockoutput"));
    step("summon", () => run("summon pig 6 100 6"));
    step("tag add", () => run("tag @e[type=pig] add a"));
    step("tag add again", () => run("tag @e[type=pig] add a"));
    step("tag remove", () => run("tag @e[type=pig,c=2] remove a"));
    step("tp", () => run("tp @e[type=pig,c=1] 9.5 100 9.5"));
    step("tp to another dimension", () => run("execute as @e[type=pig,c=1] in nether run tp @s 0 100 0"));
    // The pig moved to the nether is older than the marker, but Java lists the overworld first.
    step("summonMarker", () => host.summonMarker("minecraft:overworld", [7, 100, 7], {type: "compound", value: new Map()}));
    report.dimensions = host.entities().map(e => e.dimension);
    step("killEntity", () => host.killEntity(pigs()[0].id));
    step("kill", () => run("kill @e[type=armor_stand,tag=b]"));
    const marker = (...tags) => ({type: "compound", value: new Map([["Tags", {type: "list", elementType: "string", value: tags.map(value => ({type: "string", value}))}]])});
    step("summonMarker with tags", () => host.summonMarker("minecraft:overworld", [8, 100, 8], marker("a", "c")));
    step("summonInteraction", () => host.summonInteraction("minecraft:overworld", [9, 100, 9], marker("c")));
    const last = fresh.entities().find(e => e.type === "minecraft:interaction").id;
    step("write tags", () => host.writeEntityFields(last, {tags: ["b", "c"]}));
    step("write data", () => host.writeEntityFields(last, {data: {type: "compound", value: new Map([["x", {type: "int", value: 1}]])}}));
    step("tag without a target", () => run("tag @e[tag=none] add a"));
    step("kill without a target", () => run("kill @e[tag=none]"));
    step("tp without a target", () => run("tp @e[tag=none] 0 100 0"));
    // Only the first executor has a target, so BE must not report the failure of the last one.
    step("kill for one of several executors", () => run("execute as @e[type=pig] run kill @e[type=je2be:marker,tag=c,c=1]"));
    step("tag for one of several executors", () => run("execute as @e[type=pig] run tag @e[type=pig,tag=!c,c=1] add c"));
    step("tag removed for the first of several executors", () => run("execute as @e[type=pig] run tag @e[type=pig,tag=c] remove c"));
    // Commands whose targets the runtime selects from what it keeps (#1506). BE never sees these selectors.
    const selected = (name, tag, ...rest) => session.state.host.runNative({name, nodes: [
      {kind: "argument", name: "targets", value: {kind: "selector", selector: {variable: "e", arguments: [{key: "tag", value: {kind: "string", value: tag}}]}}}, ...rest]}, context, "say unexpected");
    const word = (operation, value) => [{kind: "literal", name: operation}, {kind: "argument", name: "name", value: {kind: "word", value}}];
    step("selected tag add", () => selected("tag", "a", ...word("add", "d")));
    step("selected tag add again without a target", () => selected("tag", "a", ...word("add", "d")));
    step("selected tag of the new tag", () => selected("tag", "d", ...word("add", "b")));
    step("selected tag remove", () => selected("tag", "d", ...word("remove", "d")));
    step("selected tag remove without a target", () => selected("tag", "d", ...word("remove", "d")));
    step("selected kill without a target", () => selected("kill", "d"));
    // Killed by the runtime (#1771), and by Bedrock's command. Bedrock still finds both by their IDs in the same tick.
    for (const tag of ["e", "f"]) for (const x of [6, 10]) step("summonMarker " + tag, () => host.summonMarker("minecraft:overworld", [x, 100, x], marker(tag, "a")));
    const found = tag => fresh.entities({tags: [tag], playersOnly: false}).map(e => () => { const at = host.entityById(e.id); return at && [at.type, at.position, at.tags]; });
    const byRuntime = found("e"), byCommand = found("f");
    step("selected kill", () => selected("kill", "e"));
    step("kill of markers", () => run("kill @e[tag=f]"));
    report.killed = [byRuntime, byCommand].map(all => all.map(find => find()));
    step("summonMarker g", () => host.summonMarker("minecraft:overworld", [6, 100, 6], marker("g", "a")));
    const moving = fresh.entities({tags: ["g"], playersOnly: false})[0].id;
    step("transform of a marker", () => host.writeEntityTransform(moving, {position: [7.5, 100, 7.5]}));
    step("tp of a marker", () => run("tp @e[tag=g] 8.5 100 8.5"));
    const place = (...coordinates) => ({kind: "argument", name: "location", parser: "minecraft:vec3", start: 0, end: 0, value: {kind: "coordinates", coordinates: coordinates.map(value => ({kind: "absolute", value}))}});
    step("selected tp", () => selected("tp", "g", place(9.5, 100, 9.5)));
    step("selected tp to a chunk that is not loaded", () => selected("tp", "g", place(-3000.5, 100, 3000.5)));
    step("selected tp without a target", () => selected("tp", "none", place(9.5, 100, 9.5)));
    step("tp to a chunk that is not loaded", () => run("tp @e[tag=g] 3000.5 100 3000.5"));
    step("transform", () => host.writeEntityTransform(pigs()[0].id, {position: [6.5, 100, 6.5]}));
    step("damage", () => host.damageEntity(pigs()[0].id, {amount: 1000, type: "minecraft:generic"}));
    step("setblock", () => run("setblock 8 99 8 stone"));
    // Something the session does not see: only the kept listing can miss it, so this shows that listings are kept.
    host.entities();
    overworld.spawnEntity("minecraft:pig", {x: 5.5, y: 100, z: 5.5});
    report.kept = fresh.entities().length - host.entities().length;
    // Selections by type alone, while nothing is listed (#1879).
    const asked = [], {getEntities} = Dimension.prototype;
    Dimension.prototype.getEntities = function (query) { asked.push(query?.type ?? null); return getEntities.call(this, query); };
    overworld.spawnItem(new ItemStack("minecraft:stick"), {x: 6.5, y: 100, z: 6.5});
    for (const type of ["minecraft:villager_v2", "minecraft:villager", "minecraft:villager_v2"]) overworld.spawnEntity(type, {x: 7.5, y: 100, z: 5.5});
    report.typed = ["item", "villager", "marker", "pig", "text_display"].map(name => {
      const hint = {tags: [], playersOnly: false, type: "minecraft:" + name};
      run("setblock 8 99 8 stone");
      host.entities();
      run("setblock 8 99 8 stone");
      asked.length = 0;
      const [now, again] = [list(host, hint), list(host, hint)], types = [...asked], expected = list(fresh, hint);
      return {name, count: now.length, same: JSON.stringify(now) === JSON.stringify(expected) && JSON.stringify(now) === JSON.stringify(again), types: [...new Set(types)], queries: types.length};
    });
    const item = host.entities({tags: [], playersOnly: false, type: "minecraft:item"})[0].id;
    asked.length = 0;
    report.age = [host.writeEntityFields(item, {age: 7}), host.entities({tags: [], playersOnly: false, type: "minecraft:item"}).map(e => e.id === item), host.readEntityField(item, "Age")?.value?.value, asked.length];
    Dimension.prototype.getEntities = getEntities;
    session.endTick();
    // What BE gives for a type is what has the Java type. The entities stay for this tick only.
    for (const {id} of EntityTypes.getAll()) if (id !== "minecraft:player") try { overworld.spawnEntity(id, {x: 8.5, y: 100, z: 8.5}); } catch { /* not for scripts */ }
    const loaded = overworld.getEntities(), java = fresh.entities().filter(e => e.dimension === "minecraft:overworld"), ids = of => of.map(e => e.id).sort().join();
    report.types = ${JSON.stringify(javaTypes.flatMap(type => { const asked = bedrockEntityType(type); return asked ? [[type, asked]] : []; }))}.map(([type, asked]) => {
      try { const of = java.filter(e => e.type === type); return [type, of.length, ids(of) === ids(overworld.getEntities({type: asked}))]; } catch (error) { return [type, 0, String(error)]; }
    });
    for (const entity of loaded) if (entity.isValid && entity.typeId !== "minecraft:player") entity.remove();
    report.after = fresh.entities().length - host.entities().length;
    console.warn("ENTITY_ROSTER " + JSON.stringify(report));
  } catch (error) {
    console.warn("ENTITY_ROSTER " + JSON.stringify({error: String(error), stack: error.stack}));
  }
});
`);
    const bds = await BedrockServer.start({behaviorPacks: [pack], betaApis: true});
    try {
      await bds.exec("gamerule doMobSpawning false");
      expect((await bds.exec("tickingarea add 0 100 0 15 100 15 entity_roster")).result?.successCount).toBe(1);
      // An entity in a dimension that is not loaded is not listed.
      expect((await bds.exec("execute in nether run tickingarea add 0 100 0 15 100 15 entity_roster_nether")).result?.successCount).toBe(1);
      for (const dimension of ["overworld", "nether"]) {
        await expect.poll(async () => (await bds.request<boolean>("loaded", {pos: [5, 100, 5], dimension})).result, {timeout: 30_000}).toBe(true);
      }
      bds.console("scriptevent je2be:entity_roster");
      await waitForLog(bds.log, line => line.includes("ENTITY_ROSTER ")).catch(() => { throw Error(bds.log.join("\n")); });
      const [report] = jsonLines(bds.log, "ENTITY_ROSTER") as [{steps: {name: string; result: {success: boolean}; changed: boolean; same: boolean; pigs: boolean}[]; dimensions: string[]; killed: unknown[][]; kept: number; after: number; typed: {name: string; count: number; same: boolean; types: string[]; queries: number}[]; age: unknown[]; types: [string, number, true | string][]}];
      expect(report).not.toHaveProperty("error");
      for (const {name, same, pigs} of report.steps) expect({name, same, pigs}).toEqual({name, same: true, pigs: true});
      // A native command counts no success only when no executor found a target.
      for (const {name, result} of report.steps) expect({name, success: result.success}).toEqual({name, success: !name.endsWith("without a target") && name !== "tag add again"});
      // The steps really changed what a selection sees, so a stale answer would differ.
      expect(report.steps.filter(step => !step.changed).map(({name}) => name)).toEqual(["query", "tag add again", "write data", "tag without a target", "kill without a target", "tp without a target",
        "selected tag add again without a target", "selected tag remove without a target", "selected kill without a target", "selected tp without a target", "setblock"]);
      const order = ["minecraft:overworld", "minecraft:the_nether"];
      expect(new Set(report.dimensions)).toEqual(new Set(order));
      expect(report.dimensions).toEqual([...report.dimensions].sort((a, b) => order.indexOf(a) - order.indexOf(b)));
      const killed = (tag: string) => [6, 10].map(x => ["minecraft:marker", [x, 100, x], [tag, "a"]]);
      expect(report.killed).toEqual([killed("e"), killed("f")]);
      expect(report.kept).toBe(1);
      expect(report.after).toBe(0);
      expect(report.typed.map(({name, same}) => ({name, same}))).toEqual(["item", "villager", "marker", "pig", "text_display"].map(name => ({name, same: true})));
      expect(report.typed[1]).toMatchObject({count: 3, types: ["minecraft:villager"], queries: 3});
      expect(report.typed[0]).toMatchObject({count: 1, types: ["minecraft:item"], queries: 3});
      expect(report.age).toEqual([{success: true, result: 1}, [true], 7, 0]);
      expect(report.types.filter(([, , same]) => same !== true)).toEqual([]);
      expect(report.types.filter(([, count]) => count).length).toBeGreaterThan(100);
    } finally { await bds.stop(); }
  } finally { rmSync(root, {recursive: true, force: true}); }
});
