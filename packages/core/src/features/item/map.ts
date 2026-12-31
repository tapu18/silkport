import { nbt, type NbtTag } from "../../nbt/nbt.ts";

// Maps (#1849). Bedrock keeps the map that a stack shows in `map_uuid`, which no script can read or set. Only a structure can, so
// only frames show the map of a stack that a command names. Measured in packages/runtime-host/src/frame-maps.servers.test.ts.

export const filledMap = "minecraft:filled_map", mapIdKey = "minecraft:map_id";
const field = (tag: NbtTag | undefined, key: string) => tag?.type === "compound" ? tag.value.get(key) : undefined;

/** The number of the map that a stack shows. The `map` of Java 1.20.4 and earlier stays in the custom data, where conditions look for it. */
export function mapNumber(id: string, components: NbtTag | undefined, customData = field(components, "minecraft:custom_data")): number | undefined {
  const number = id === filledMap ? (field(components, mapIdKey) ?? field(customData, "map"))?.value : undefined;
  return typeof number === "number" && Number.isInteger(number) && number >= 0 ? number : undefined;
}

/** Names the structure that shows this map in a frame, whatever else the stack holds. */
export const mapLook = (number: number): NbtTag => nbt.compound({id: nbt.string(filledMap), map: nbt.int(number)});
