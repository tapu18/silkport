// #2070: the world for the real client loads without content errors, every button shows its text, and the glyph pages have each picture in its cell.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";
import { createSimulatedPlayerPack } from "../../packages/bridge/src/simulated-player.ts";
import { checkPng } from "../../packages/converter/src/png.ts";
import { problems } from "../pack-text/pack.ts";
import { AREA, button, candidates, column, controls, FLOOR, SPAWN } from "./candidates.ts";
import { buildWorld } from "./world.ts";

const presses = [...candidates.map(one => button(column(one))), ...(["next", "next", "previous", "again", "clear"] as const).map(action => button(controls[action].x))];
const driver = `
import {system, world, Direction, GameMode} from "@minecraft/server";
import {spawnSimulatedPlayer} from "@minecraft/server-gametest";
system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:press") return;
  try {
    const bot = spawnSimulatedPlayer({...${JSON.stringify(SPAWN)}, dimension: world.getDimension("overworld")}, "LooksBot", GameMode.Adventure);
    await system.waitTicks(40);
    const presses = ${JSON.stringify(presses)};
    for (const [index, button] of presses.entries()) {
      bot.teleport({x: button.x + 0.5, y: ${FLOOR}, z: 2.5});
      await system.waitTicks(5);
      console.log("PRESS " + JSON.stringify({x: button.x, mode: bot.getGameMode(), pressed: bot.interactWithBlock(button, Direction.South)}));
      // A stone button can be pressed again after 20 ticks.
      await system.waitTicks(presses[index + 1]?.x === button.x ? 25 : 5);
    }
  } catch (error) { console.log("PRESS " + JSON.stringify({error: String(error)})); }
  console.log("PRESS_END");
});
`;

let work: string, world: string, resource: string;
beforeAll(async () => {
  work = mkdtempSync(join(tmpdir(), "je2be-pack-text-looks-test-"));
  world = join(work, "world");
  resource = join(world, "resource_packs", "poc_pack_text");
  await buildWorld(join(work, "looks.mcworld"));
  execFileSync("python3", ["-I", "-c", "import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])", join(work, "looks.mcworld"), world]);
});
afterAll(() => rmSync(work, {recursive: true, force: true}));

/** Rows of RGBA pixels of a PNG with one image chunk and no row filters, as the world has them. */
function decode(file: string) {
  const data = readFileSync(file), {width, height} = checkPng(data), at = data.indexOf("IDAT"), row = width * 4 + 1;
  expect([data[24], data[25]]).toEqual([8, 6]);
  const pixels = inflateSync(data.subarray(at + 4, at + 4 + data.readUInt32BE(at - 4)));
  expect(pixels.length).toBe(row * height);
  for (let y = 0; y < height; y++) expect(pixels[y * row]).toBe(0);
  return {width, height, pixel: (x: number, y: number) => [...pixels.subarray(y * row + 1 + x * 4, y * row + 5 + x * 4)]};
}

it("has each picture in the cell of its character, at every size", () => {
  const files = {"glyph_E2.png": 16, "glyph_E3.png": 32, "glyph_E4.png": 64, "glyph_E5.png": 128};
  expect(readdirSync(join(resource, "font")).sort()).toEqual(Object.keys(files));
  for (const [file, size] of Object.entries(files)) {
    const image = decode(join(resource, "font", file)), unit = size / 16;
    expect([image.width, image.height], file).toEqual([size * 16, size * 16]);
    // By the lower byte of the character: the box of the pixels that are not transparent (left, top, right, bottom in sixteenths of the cell).
    const boxes: Record<string, number[]> = {};
    for (let cell = 0; cell < 256; cell++) {
      const left = cell % 16 * size, top = Math.floor(cell / 16) * size, box = [size, size, 0, 0];
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (image.pixel(left + x, top + y)[3]) {
        box[0] = Math.min(box[0]!, x); box[1] = Math.min(box[1]!, y); box[2] = Math.max(box[2]!, x + 1); box[3] = Math.max(box[3]!, y + 1);
      }
      if (box[2]) boxes[cell.toString(16)] = box.map(side => side / unit);
    }
    expect(boxes, file).toEqual({
      12: [0, 0, 16, 16], 13: [0, 0, 16, 16], 14: [0, 0, 16, 16], 15: [0, 0, 8, 16], 16: [0, 0, 16, 4], 17: [0, 6, 16, 10], 18: [0, 12, 16, 16],
      23: [2, 6, 14, 10], 24: [2, 6, 14, 10], 36: [0, 0, 16, 16],
    });
    const color = (column: number, row: number, x: number, y: number) => image.pixel(column * size + x * unit, row * size + y * unit);
    const white = [255, 255, 255, 255], red = [255, 64, 64, 255], green = [64, 255, 64, 255], blue = [64, 64, 255, 255];
    expect([color(2, 1, 0, 0), color(2, 1, 4, 4), color(2, 1, 11, 11), color(2, 1, 4, 11)[3]], `${file} frame`).toEqual([white, red, blue, 0]);
    expect([color(4, 1, 2, 2), color(4, 1, 12, 2), color(4, 1, 2, 12), color(4, 1, 12, 12)], `${file} quarters`).toEqual([red, green, blue, white]);
    expect([color(3, 2, 8, 8), color(4, 2, 8, 8), color(6, 3, 8, 8)], `${file} bars, faint`).toEqual([white, [255, 255, 0, 255], [255, 255, 255, 1]]);
  }
});

it("uses only characters with a picture, and keys that the languages have or lack as the table says", () => {
  const used = new Set(candidates.flatMap(({rawtext}) => [...JSON.stringify(rawtext)].filter(char => /\p{Co}/u.test(char)).map(char => char.codePointAt(0)!.toString(16))));
  expect([...used].sort()).toEqual(["e212", "e213", "e214", "e215", "e216", "e217", "e218", "e223", "e224", "e235", "e236", "e312", "e412", "e512"]);
  const keys = (language: string) => readFileSync(join(resource, "texts", `${language}.lang`), "utf8").split("\n").filter(Boolean).map(line => line.slice(0, line.indexOf("=")));
  const shared = ["looks.plain", "looks:colon.key", "looks.args", "looks.order", "looks.lines"];
  expect(JSON.parse(readFileSync(join(resource, "texts", "languages.json"), "utf8"))).toEqual(["en_US", "ja_JP"]);
  expect([keys("en_US"), keys("ja_JP")]).toEqual([[...shared, "looks.english"], shared]);
  expect(candidates.flatMap(({rawtext}) => rawtext.flatMap(part => "translate" in part ? [part.translate] : []))).toEqual([...shared, "looks.english", "looks.missing"]);
});

it("loads as handed over, and shows the text of every button once to the player who presses it", async () => {
  const pack = createSimulatedPlayerPack(["unused"], true);
  let bds: BedrockServer | undefined;
  try {
    bds = await BedrockServer.start({world, worldSettings: "preserve", tickingArea: AREA});
    await bds.waitTicks(40);
    bds.console("scriptevent poc_pack_text:report");
    await bds.waitForLog(line => line.includes('LOOKS {"report"'), 30_000, "report");
    expect(jsonLines(bds.log, "LOOKS")).toEqual([{report: [...candidates.map(({number}) => expect.stringContaining(`${number} 番\n`)), ...Object.values(controls).map(({label}) => `\n${label}`)]
      .map(sign => ({button: "minecraft:stone_button", sign}))}]);
    expect(problems(bds.log)).toEqual([]);
    await bds.stop();

    const manifest = JSON.parse(readFileSync(join(pack, "manifest.json"), "utf8"));
    writeFileSync(join(pack, manifest.modules[0].entry), driver);
    bds = await BedrockServer.start({world, worldSettings: "preserve", betaApis: true, behaviorPacks: [pack], tickingArea: AREA});
    bds.console("scriptevent probe:press");
    await bds.waitForLog(line => line.includes("PRESS_END"), 120_000, "presses");
    expect(jsonLines(bds.log, "PRESS")).toEqual(presses.map(({x}) => ({x, mode: "Adventure", pressed: true})));
    // The last number is shown before "next", which goes around to the first.
    expect(jsonLines(bds.log, "LOOKS")).toEqual([...[...candidates.map(({number}) => number), 1, 2, 1, 1].map(number => ({shown: number, successCount: 1})), {cleared: true}]);
  } finally { await bds?.stop(); rmSync(pack, {recursive: true, force: true}); }
});
