// #1206: what Java 26.3 makes of the attributes that 1.20.4 saved, compared with what the converter makes of them.
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { JavaServer } from "@je2be/bridge";
import { child, nbtToPlain, parseSnbt, unprefixAttributeList, upgradeAttributeList, type NbtCompound } from "@je2be/core";
import { javaGrammarSources, setupJavaGrammar } from "@je2be/converter";

const modifier = (name: string, operation = 1, uuid = "[I;1,2,3,4]") => `{UUID:${uuid},Name:"${name}",Amount:0.25d,Operation:${operation}}`;
const cases = [
  ["Random spawn bonus", "Random zombie-spawn bonus", "Leader zombie bonus", "Zombie reinforcement caller charge", "Zombie reinforcement callee charge", "own name"].map(name => modifier(name)),
  [modifier("a", 0, "[I;1,2,3,5]"), modifier("b", 1, "[I;-1,2,-3,6]"), modifier("c", 2, "[I;1,2,3,7]")],
  // The speed effect, and an ID close to a known one.
  [modifier("effect.minecraft.speed", 2, "[I;-1850824106,929776792,-1822740609,1745290805]"), modifier("other", 1, "[I;-1183429799,-1788460030,-1138806046,-1569007562]")],
];

it("upgrades the saved attributes of 1.20.4 as Java does", async () => {
  const world = mkdtempSync(join(tmpdir(), "je2be-attributes-"));
  const read = async (java: JavaServer, tag: string, key: string) => (await java.exec(`data get entity @e[tag=${tag},limit=1] ${key}`)).trim().replace(/^.*?entity data: /, "");
  try {
    const source = javaGrammarSources().find(entry => entry.version === "1.20.4")!;
    const old = await JavaServer.start({ runtime: await setupJavaGrammar(source), forceload: [0, 0, 31, 31] });
    const rows = cases.flatMap((modifiers, i) => i ? [[`c${i}`, modifiers] as const] : modifiers.map((one, j) => [`n${j}`, [one]] as const));
    const saved = new Map<string, string>();
    try {
      for (const [i, [tag, modifiers]] of rows.entries()) {
        await old.exec(`summon zombie ${2 + i * 2}.5 -60 4.5 {Tags:["${tag}"],NoAI:1b,Silent:1b,PersistenceRequired:1b,Attributes:[{Name:"generic.follow_range",Base:20d,Modifiers:[${modifiers.join()}]},{Name:"zombie.spawn_reinforcements",Base:0.05d}]}`);
        saved.set(tag, await read(old, tag, "Attributes"));
      }
      await old.exec("save-all flush");
      cpSync(old.worldDirectory, world, { recursive: true });
    } finally { await old.stop(); }
    const now = await JavaServer.start({ world, forceload: [0, 0, 31, 31] });
    try {
      await now.exec("tick freeze");
      const plain = (list: unknown) => Object.fromEntries((list as { id: string }[]).filter(({ id }) => /follow_range|spawn_reinforcements/.test(id)).map(({ id, ...rest }) => [id, { modifiers: [], ...rest }]));
      for (const [tag] of rows) {
        const list = (text: string) => child(parseSnbt(`{a:${text}}`) as NbtCompound, "a")!;
        const java = plain(nbtToPlain(list(await read(now, tag, "attributes"))));
        const ours = plain(nbtToPlain(unprefixAttributeList(upgradeAttributeList(list(saved.get(tag)!)))));
        expect.soft(ours, tag).toEqual(java);
      }
    } finally { await now.stop(); }
  } finally { rmSync(world, { recursive: true, force: true }); }
}, 300_000);
