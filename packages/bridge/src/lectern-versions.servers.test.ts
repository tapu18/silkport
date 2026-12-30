import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { child, parseSnbt } from "@je2be/core";
import { collectWarnings, convertWorld, INIT_LOG_MARK } from "@je2be/converter";
import { expect, it } from "vitest";
import servers from "../../../tools/servers.json" with { type: "json" };
import { BedrockServer } from "./bedrock.ts";
import { paths } from "./paths.ts";
import { waitBedrockTicks } from "./poc-kit.ts";
import { rewriteResources } from "./rewrite-resources.ts";
import { loadScenarioDatapack, startScenarioJava } from "./scenario/datapack.ts";
import { scenarioJavaVersion } from "./scenario/java-version.ts";
import { javaAction } from "./scenario/run.ts";
import type { Vec3 } from "./scenario/types.ts";

const state = "lectern[facing=east,has_book=true]";
/** The oldest release of each way to write the pages (#749): JSON text, then SNBT. */
const VERSIONS = {
  "1.20.5": { pages: `'"one\\\\ntwo"','{"text":"three"}'`, short: `'["fo",{"text":"ur"}]'`, name: `'{"text":"Name"}'` },
  "1.21.5": { pages: '"one\\ntwo",{text:"three"}', short: '["fo",{text:"ur"}]', name: '{text:"Name"}' },
};
const at: Record<string, Vec3> = { full: [6, -60, 4], short: [8, -60, 4], chain: [10, -60, 4], named: [12, -60, 4] };
const positions = Object.values(at);
const key: Vec3 = [2, -60, 1];

it.each(Object.entries(VERSIONS))("places the lectern books of a Java %s world in Bedrock", async (release, { pages, short, name }) => {
  const version = (await scenarioJavaVersion({ version: release }))!;
  const place = (pos: Vec3, book: string) => `setblock ${pos.join(" ")} ${state}{Book:${book}}`;
  const datapack = { functions: { "test:place": [
    place(at.full!, `{id:"minecraft:written_book",count:1,components:{"minecraft:written_book_content":{title:"T",author:"A",pages:[${pages}]},custom_name:${name}}}`),
    place(at.short!, `{id:written_book,components:{written_book_content:{title:{raw:"T"},author:"A",pages:[${short}]}}}`),
    "scoreboard players set #done books 1",
  ] } };
  const log: string[] = [], work = mkdtempSync(join(tmpdir(), "je2be-lectern-versions-"));
  try {
    const java = await startScenarioJava(datapack, version);
    let expected: Record<string, unknown>;
    try {
      await java.exec("scoreboard objectives add books dummy");
      await loadScenarioDatapack(java, datapack, log, version);
      await javaAction(java, { commandBlocks: [
        { pos: [2, -60, 2], kind: "impulse", facing: "south", alwaysActive: false,
          command: place(at.chain!, `{id:written_book,components:{written_book_content:{title:"T",author:"A",pages:[{raw:${pages.split(",")[0]}}]}}}`) },
        { pos: [2, -60, 3], kind: "chain", facing: "south",
          command: place(at.named!, `{id:"minecraft:written_book",components:{"minecraft:written_book_content":{title:"T",author:"A",pages:[${pages}]},"minecraft:custom_name":${name}}}`) },
        { pos: [2, -60, 4], kind: "chain", facing: "south", command: "function test:place" },
      ] }, log);
      await java.dump({});
      cpSync(java.worldDirectory, join(work, "java"), { recursive: true });

      await java.exec(`setblock ${key.join(" ")} redstone_block`);
      await expect.poll(() => java.exec("scoreboard players get #done books")).toContain("has 1");
      expected = Object.fromEntries(await Promise.all(positions.map(async pos => {
        const reply = await java.exec(`data get block ${pos.join(" ")} Book.components`), data = /block data: (.*)$/s.exec(reply.trim())?.[1];
        if (!data) throw Error(`${pos}: ${reply}`);
        const saved = parseSnbt(data);
        const list = child(child(saved, "minecraft:written_book_content"), "pages");
        if (list?.type !== "list") throw Error(`no pages at ${pos}`);
        const plain = (value: unknown): string => Array.isArray(value) ? value.map(plain).join("")
          : typeof value === "object" && value ? plain((value as { text?: unknown }).text ?? "") + plain((value as { extra?: unknown }).extra ?? []) : String(value);
        const text = (page: ReturnType<typeof child>): unknown => page?.type === "compound" ? Object.fromEntries([...page.value].map(([field, value]) => [field, text(value)]))
          : page?.type === "list" ? page.value.map(text) : page?.value;
        return [pos.join(","), list.value.map(entry => {
          const raw = text(child(entry, "raw"));
          return plain(release === "1.20.5" ? JSON.parse(String(raw)) : raw);
        })];
      })));
    } finally {
      await java.stop();
    }
    expect(expected).toEqual({ "6,-60,4": ["one\ntwo", "three"], "8,-60,4": ["four"], "10,-60,4": ["one\ntwo"], "12,-60,4": ["one\ntwo", "three"] });

    const world = join(work, "bedrock");
    const report = convertWorld(join(work, "java"), world, { java: paths.java, chunkerJar: join(paths.servers, "tools", `chunker-cli-${servers.chunker.version}.jar`), rewrite: await rewriteResources() });
    expect(report.datapacks.diagnostics).toEqual([expect.objectContaining({ reason: "item appearance approximated", error: expect.stringContaining("minecraft:custom_name") })]);
    expect(collectWarnings(report).filter(({ area, severity }) => area === "chain" && severity !== "info").map(({ code, severity, detail }) => [code, severity, detail]))
      .toEqual([["CHAIN_ITEM_APPEARANCE", "caution", expect.stringContaining("minecraft:custom_name")]]);
    const bds = await BedrockServer.start({ world, worldSettings: "preserve" });
    try {
      await bds.waitForLog(line => line.includes(INIT_LOG_MARK), 30_000, "init pack");
      const read = async () => (await bds.request<Record<string, string[] | null>>("blockText", { positions })).result;
      expect(Object.values((await read())!)).toEqual([null, null, null, null]);
      await bds.exec(`setblock ${key.join(" ")} redstone_block`);
      await waitBedrockTicks(bds, 20);
      expect(await read()).toEqual(expected);
    } finally {
      await bds.stop();
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});
