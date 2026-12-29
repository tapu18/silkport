// #1927: 参照の切れた値を、エンジンがすぐ放す形と、次に循環を集めるまで持つ形。製品の毎 tick 動く経路は、すぐ放す形でなければならない。
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { expect, it } from "vitest";
import { BedrockServer, jsonLines } from "@je2be/bridge";

const here = dirname(fileURLToPath(import.meta.url));

it("releases a value at once unless a WeakMap or a cycle holds it", async () => {
  const pack = mkdtempSync(join(tmpdir(), "je2be-release-"));
  try {
    cpSync(join(here, "pack"), pack, {recursive: true});
    await build({entryPoints: [join(here, "probe.ts")], outfile: join(pack, "scripts/main.js"), bundle: true, format: "esm", external: ["@minecraft/*"]});
    const bds = await BedrockServer.start({behaviorPacks: [pack], tickingArea: false});
    try { await bds.waitForLog(line => /RELEASE |ran with error|Unhandled/.test(line), 30_000, "probe"); }
    finally { await bds.stop(); }
    expect(jsonLines(bds.log, "RELEASE")).toEqual([{
      "no reference": 0, "WeakMap key": 0, "WeakMap value, key gone": 50, "object that refers to itself": 50,
      "closure that calls itself": 50, "closure that gets itself as an argument": 0, "generator run to its end": 0,
      "product: origin of an item's NBT": 0, "product: predicate": 0,
    }]);
  } finally { rmSync(pack, {recursive: true, force: true}); }
}, 120_000);
