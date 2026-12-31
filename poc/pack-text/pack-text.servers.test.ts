// #1760: what BDS checks of a resource pack with glyphs and languages, and that it takes the texts shown with them.
// What a client receives is in results.client.json (client.ts).
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BedrockServer } from "@je2be/bridge";
import { expect, it } from "vitest";
import { withSimulatedPlayer } from "../../packages/bridge/src/simulated-player.ts";
import { brokenFiles, commands, packWorld, player, problems, setup, validPack, writePack } from "./pack.ts";
import { samplePack, sampleTexts, shapes, showText } from "./shapes.ts";

const resultsFile = new URL("./results.json", import.meta.url);

it("shows the sample result screen in each shape", () => {
  const shown = Object.fromEntries(shapes.map(shape => [shape, Object.values(sampleTexts).map(text => showText(text, samplePack, shape))]));
  const close = {translate: "probe:close"};
  expect(shown).toEqual({
    languages: [[{text: "背"}], [{text: `A\u8002WIN\u8003く\u800433\u8001${"\u8005緑".repeat(8)}`}, close]],
    letters: [[], [{text: `A  WIN  く  33${"緑".repeat(8)}`}, close]],
// A character that is a digit comes first in the order of the pictures.
    glyphs: [[], [{text: `\ue201  \ue202\ue203\ue204  \ue205  \ue200\ue200${"\ue206".repeat(8)}`}, close]],
  });
});

it("loads glyphs and languages without errors, reports only a broken manifest, and shows each text to one player", async () => {
  const world = await packWorld(validPack);
  try {
    const counts: Record<string, unknown> = {};
    let valid: string[] = [];
    await withSimulatedPlayer(player, async bds => {
      for (const command of setup) expect(await bds.exec(command), command).toMatchObject({ok: true});
      for (const [label, command] of Object.entries(commands)) {
        const sent = await bds.exec(command);
        counts[label] = sent.ok ? sent.result?.successCount : sent.error;
      }
      valid = problems(bds.log);
    }, world);
    const broken: Record<string, string[]> = {};
    for (const [label, files] of Object.entries(brokenFiles)) {
      writePack(world, {...validPack, ...files});
      const bds = await BedrockServer.start({world, worldSettings: "preserve"});
      await bds.stop();
      broken[label] = problems(bds.log);
    }
    const results = {problems: {valid, ...broken}, successCount: counts};
    if (process.env.JE2BE_RECORD === "1") writeFileSync(resultsFile, JSON.stringify(results, null, 1) + "\n");
    expect(valid).toEqual([]);
    expect(results).toEqual(JSON.parse(readFileSync(resultsFile, "utf8")));
  } finally { rmSync(dirname(world), {recursive: true, force: true}); }
}, 180_000);
