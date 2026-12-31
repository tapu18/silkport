// 固定版 BDS に同梱されたバニラのエンティティ定義を、リポジトリに写さずに読む。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** The JSON files of a .brarchive: a 16-byte head with the count, 256-byte entries, then the contents. */
export function* archive(file: string): Generator<any> {
  const data = readFileSync(file), count = data.readUInt32LE(8), contents = 16 + count * 256;
  for (let i = 0; i < count; i++) {
    const at = 16 + i * 256 + 248, start = contents + data.readUInt32LE(at);
    yield JSON.parse(data.toString("utf8", start, start + data.readUInt32LE(at + 4)));
  }
}

const version = (pack: string) => pack.split("_").slice(1).map(part => part.split(".").map(Number))[0] ?? [];
const compare = (a: number[], b: number[]) => { for (let i = 0; i < 3; i++) { const by = (a[i] ?? 0) - (b[i] ?? 0); if (by) return by; } return 0; };

/** The definitions of an entity from the oldest vanilla pack to the newest. The last one is in force. */
export function vanillaDefinitions(server: string, identifier: string): {pack: string; definition: any}[] {
  const packs = join(server, "behavior_packs");
  return readdirSync(packs).filter(pack => /^vanilla(_[\d.]+)?$/.test(pack)).sort((a, b) => compare(version(a), version(b))).flatMap(pack => {
    const file = join(packs, pack, "__brarchive/entities.brarchive");
    if (!existsSync(file)) return [];
    return [...archive(file)].filter(one => one["minecraft:entity"]?.description?.identifier === identifier).map(definition => ({pack, definition}));
  });
}
