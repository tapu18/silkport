// #2104: the world for the real client loads on BDS as it is handed over, and every number has what the owner is asked about,
// in its place: after the first ticks, after the buttons, and after a restart. How it looks is not tested here.
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BedrockServer, jsonLines, paths } from "@je2be/bridge";
import { INIT_LOG_MARK, SCRIPT_API_VERSION, type ConvertReport } from "@je2be/converter";
import { nbtToPlain, readNbt } from "@je2be/core";
import { readSavedStructure } from "../../packages/bridge/src/saved-structure.ts";
import { extractWorldZip } from "../../packages/converter/src/world-zip.ts";
import { AREA, colorOf, FLOOR, powerAt, stations, WORN } from "./stations.ts";
import { buildWorld, FILES } from "./world.ts";

/** Without the two lines in which the runtime tells that it started without errors. */
const started = /\[je2be\] (?:initialized .* 0 entity errors,|datapacks loaded: )/;
const contentErrors = (log: readonly string[]) => log.filter(line => !started.test(line)).filter(line => /^\[[^\]]+ (ERROR|WARN)\]\s+\[[^\]]+\]/.test(line) || /^\[[^\]]+\]\s*\[(error|warning)\]/i.test(line));
const all = stations.flatMap(({number, entities = []}) => entities.map(entity => ({number, ...entity})));
const buttons = stations.filter(({press}) => press), texts = stations.flatMap(({number, text}) => text ? [{number, ...text}] : []), frames = stations.flatMap(({number, frame}) => frame ? [{number, ...frame}] : []);
const stands = all.filter(({type}) => type === "minecraft:armor_stand");
const boats = all.filter(({type}) => type.endsWith("boat"));

const script = `
import {system, world} from "@minecraft/server";
const signs = ${JSON.stringify([...stations.map(({sign}) => sign), ...texts.map(({at}) => at)])}, floors = ${JSON.stringify(stations.map(({floor}) => floor))};
const dim = () => world.getDimension("overworld");
system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "probe:looks") return;
  const entities = dim().getEntities().filter(({typeId}) => typeId !== "minecraft:player").map(entity => {
    const {x, y, z} = entity.location;
    return {type: entity.typeId, at: [x, y, z], variant: entity.getComponent("minecraft:variant")?.value, clothes: entity.getComponent("minecraft:mark_variant")?.value};
  });
  const text = ([x, y, z]) => dim().getBlock({x, y, z})?.getComponent("minecraft:sign")?.getText() ?? null;
  console.log("LOOKS " + JSON.stringify({step: message, entities, signs: signs.map(text), floors: floors.map(([from, to]) => [from, to].map(([x, y, z]) => dim().getBlock({x, y, z})?.typeId))}));
});
`;
type Report = {step: string; entities: {type: string; at: number[]; variant?: number; clothes?: number}[]; signs: (string | null)[]; floors: string[][]};

let work: string, world: string, pack: string, report: ConvertReport;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "je2be-unseen-looks-"));
  report = await buildWorld(join(work, "out"));
  world = join(work, "world");
  extractWorldZip(join(work, "out", FILES.bedrock), world);
  pack = join(work, "looks_probe");
  mkdirSync(join(pack, "scripts"), {recursive: true});
  writeFileSync(join(pack, "scripts/main.js"), script);
  const version = [0, 1, 0];
  writeFileSync(join(pack, "manifest.json"), JSON.stringify({format_version: 2, header: {name: "looks probe", description: "", uuid: "5b3c7a52-6f0e-4b53-9c86-2104aa000001", version, min_engine_version: [1, 21, 0]},
    modules: [{type: "script", language: "javascript", entry: "scripts/main.js", uuid: "5b3c7a52-6f0e-4b53-9c86-2104aa000002", version}], dependencies: [{module_name: "@minecraft/server", version: SCRIPT_API_VERSION}]}));
});
afterAll(() => rmSync(work, {recursive: true, force: true}));

it("loads as handed over, with what every number asks about in its place, over the buttons and a restart", async () => {
  let bds = await BedrockServer.start({world, worldSettings: "preserve", behaviorPacks: [pack], tickingArea: AREA});
  try {
    const observe = async (step: string): Promise<Report> => {
      const from = bds.log.length;
      bds.console(`scriptevent probe:looks ${step}`);
      await expect.poll(() => bds.log.slice(from).some(line => line.includes("LOOKS {")), {timeout: 10_000}).toBe(true);
      return jsonLines<Report>(bds.log, "LOOKS", from)[0]!;
    };
    /** Every expected entity has one of its own at its place, and nothing else of these types is in the world. */
    const inPlace = ({entities, signs, floors, step}: Report) => {
      const left = [...entities];
      for (const {number, type, at, variant, clothes} of all) {
        // BDS moves a new oak boat, which comes from no structure, by 0.2 blocks. A passenger sits above its vehicle's feet.
        const near = [type.endsWith("boat") ? 0.3 : 0.1, 0.6, type.endsWith("boat") ? 0.3 : 0.1];
        const index = left.findIndex(one => one.type === type && one.at.every((value, axis) => Math.abs(value - at[axis]!) < near[axis]!));
        expect(index, `${step}: ${number} ${type} at ${at}: ${JSON.stringify(left.filter(one => one.type === type))}`).not.toBe(-1);
        const [found] = left.splice(index, 1);
        if (clothes !== undefined) expect([found!.variant, found!.clothes], `${step}: ${number} at ${at}`).toEqual([variant, clothes]);
      }
      expect(left.filter(({type}) => all.some(one => one.type === type)), step).toEqual([]);
      expect(signs.slice(0, stations.length), step).toEqual(stations.map(({number}) => expect.stringContaining(`${number} 番`)));
      expect(floors, step).toEqual(stations.map(station => Array(2).fill(`minecraft:${colorOf(station)[0]}_concrete`)));
    };
    /** The runtime reads the name, the damage, and the custom data of each helmet. Every call adds 1. */
    const expectWorn = async (times: number) => {
      await bds.exec(`je2be:run "${WORN.function}" 0 0 0 0 0 1 overworld`);
      await expect.poll(async () => {
        const {result} = await bds.request<{objective: string; scores: {participant: string; score: number}[]}[]>("scores");
        const scores = new Map(result?.find(({objective}) => objective === "looks")?.scores.map(({participant, score}) => [participant, score]));
        return stands.map(({number}) => scores.get(WORN.score(number)));
      }, {timeout: 10_000}).toEqual(stands.map(() => times));
    };
    const signText = ({signs}: Report) => signs.slice(stations.length).map(text => [...text!.split("\n"), "", "", "", ""].slice(0, 4));
    const saveStructure = async (name: string, from: readonly number[], to: readonly number[], entities: boolean) =>
      expect((await bds.exec(`structure save looks:${name} ${from.join(" ")} ${to.join(" ")} ${entities} disk ${!entities}`)).result?.successCount).toBe(1);
    const saved = (name: string) => (nbtToPlain(readNbt(readSavedStructure(join(paths.bedrockServer, "worlds/je2be-test/db"), `looks:${name}`), "bedrock").tag) as any).structure;
    const rows = [Math.min(...frames.map(({at: [x]}) => x)), Math.max(...frames.map(({at: [x]}) => x))] as const, [, frameY, frameZ] = frames[0]!.at;
    const saveFrames = (name: string) => saveStructure(name, [rows[0], frameY, frameZ], [rows[1], frameY, frameZ], false);
    const framesIn = (name: string) => {
      const {block_indices: [indices], palette: {default: {block_palette: palette, block_position_data: data}}} = saved(name);
      return frames.map(({number, at: [x]}) => {
        const index = x - rows[0], item = data[index]?.block_entity_data?.Item;
        return {number, block: palette[indices[index]]?.name, facing: palette[indices[index]]?.states.facing_direction, item: item?.Name, map: item?.tag?.map_uuid};
      });
    };
    const frame = ({number, item, map}: typeof frames[number], pressed?: string) => ({number, block: "minecraft:frame", facing: 3, item, map: pressed ?? map});

    await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
    await expect.poll(async () => (await observe("first")).entities.filter(({type}) => all.some(one => one.type === type)).length, {timeout: 30_000, interval: 500}).toBe(all.length);
    await bds.waitTicks(40);
    const first = await observe("first");
    inPlace(first);
    expect(signText(first)).toEqual(texts.map(({lines}) => lines));
    await expectWorn(1);
    await saveFrames("before");
    const xs = boats.map(({at: [x]}) => Math.floor(x));
    await saveStructure("boats", [Math.min(...xs) - 1, FLOOR, 3], [Math.max(...xs) + 1, FLOOR + 2, 11], true);

    for (const station of buttons) await bds.exec(`setblock ${powerAt(station).join(" ")} redstone_block`);
    await bds.waitTicks(20);
    const pressed = await observe("pressed");
    inPlace(pressed);
    expect(signText(pressed)).toEqual(texts.map(one => one.pressed));
    await saveFrames("after");
    for (const station of buttons) await bds.exec(`setblock ${powerAt(station).join(" ")} air`);
    expect(contentErrors(bds.log)).toEqual([]);

    await bds.stop();
    expect(framesIn("before")).toEqual(frames.map(one => frame(one)));
    expect(framesIn("after")).toEqual(frames.map(one => frame(one, one.pressed)));
    // The script API does not tell the wood of a boat, but its saved data does. Oak is 0 and is left out.
    const wood = (type: string) => (saved("boats").entities as any[]).filter(({identifier}) => identifier === type).sort((a, b) => a.Pos[0] - b.Pos[0]).map(({Variant = 0}) => Variant);
    for (const type of ["minecraft:boat", "minecraft:chest_boat"]) expect(wood(type), type).toEqual(boats.filter(one => one.type === type).map(({variant}) => variant));

    // What the stopped server left, opened once more.
    const reopened = join(work, "reopened");
    cpSync(join(paths.bedrockServer, "worlds/je2be-test"), reopened, {recursive: true});
    bds = await BedrockServer.start({world: reopened, worldSettings: "preserve", behaviorPacks: [pack], tickingArea: AREA});
    await bds.waitForLog(line => line.includes("[je2be] datapacks loaded: "), 30_000, "runtime");
    await expect.poll(async () => (await observe("again")).entities.filter(({type}) => all.some(one => one.type === type)).length, {timeout: 30_000, interval: 500}).toBe(all.length);
    await bds.waitTicks(40);
    const again = await observe("again");
    inPlace(again);
    expect(signText(again)).toEqual(texts.map(one => one.pressed));
    await expectWorn(2);
    expect(contentErrors(bds.log)).toEqual([]);
  } finally { await bds.stop(); }
});

it("is converted without leaving out what is shown", () => {
  expect(report.entities.fields).toEqual([]);
});

it("asks about every number", () => {
  const sheet = readFileSync(join(work, "out", FILES.questions), "utf8");
  for (const station of stations) expect(sheet).toContain(`| ${station.number}（${colorOf(station)[1]}） |`);
  expect(new Set(stations.map(({number}) => number)).size).toBe(stations.length);
});
