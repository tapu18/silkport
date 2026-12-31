// #1760: what a connected client receives for `titleraw`, and the resource pack that BDS offers it. CI does not run this.
// How to run it: docs/findings/11-コマンドの書き換え-Java-26-3-BDS-1-26-63-1/1760-pack-text.md.
import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { prepareClientServers, ProtocolClient } from "../protocol-client.ts";

const servers = await prepareClientServers();
try {
  // These read the server paths when they load.
  const {BedrockServer} = await import("@je2be/bridge");
  const {commands, packWorld, player, setup, validPack} = await import("./pack.ts");
  const world = await packWorld(validPack);
  try {
    const bds = await BedrockServer.start({world, worldSettings: "preserve"});
    const titles: {type: string; text: string}[] = [];
    let offered: unknown[] = [];
    const client = new ProtocolClient(player, 0, (name, data) => {
      if (name === "set_title") titles.push({type: data.type, text: data.text});
      if (name === "resource_packs_info") offered = data.texture_packs;
    });
    try {
      await client.join(servers.port());
      for (const command of setup) assert.equal((await bds.exec(command)).ok, true, command);
      const received: Record<string, unknown> = {};
      for (const [label, command] of Object.entries(commands)) {
        const from = titles.length;
        const sent = await bds.exec(command);
        assert.equal(sent.result?.successCount, 1, `${label}: ${JSON.stringify(sent)}`);
        await delay(300);
        received[label] = titles.slice(from);
      }
      const results = {packsOffered: offered.length, received};
      console.log(JSON.stringify(results, null, 1));
      writeFileSync(new URL("./results.client.json", import.meta.url), JSON.stringify(results, null, 1) + "\n");
    } finally {
      client.leave();
      await bds.stop();
    }
  } finally { rmSync(dirname(world), {recursive: true, force: true}); }
} finally { servers.dispose(); }
