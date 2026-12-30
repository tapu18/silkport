import { isEarlierJavaRelease } from "./java-release.ts";

/**
 * Names that an item, and its block if it has one, had before the release `to`. Java from that release on does not know `from`
 * (registries.json of each release, #1379, #1401, #1461, #1669). `scute` was never a block, so its row changes no block.
 */
const renames = [
  { to: "1.20.3", from: "minecraft:grass", id: "minecraft:short_grass" },
  { to: "1.20.5", from: "minecraft:scute", id: "minecraft:turtle_scute" },
  { to: "1.21.9", from: "minecraft:chain", id: "minecraft:iron_chain" },
] as const;
export type RenameRelease = typeof renames[number]["to"];

/** The ID after the release `to` of a block or item that the release before it names. */
export const renamedAt = (id: string, to: RenameRelease): string => renames.find(one => one.to === to && one.from === id)?.id ?? id;

/** The current ID of a block or item in a file or NBT of `sourceVersion`. A name that release does not know is left as it is. */
export const currentId = (id: string, sourceVersion: string): string =>
  renames.reduce((name, { to }) => isEarlierJavaRelease(sourceVersion, to) ? renamedAt(name, to) : name, id);
