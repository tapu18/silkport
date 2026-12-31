import { readFileSync } from "node:fs";
import type { ComponentVersion } from "./component-cases.ts";
import { parseSnbt, type NbtTag } from "@je2be/core";

/** SNBT of each case: as Java 1.20.4 saved the item, and as Java 26.3 reads it from that world. `null` where there is no item. */
export type DisplayItemRecord = Record<string, { saved: string | null; upgraded: string | null }>;
export const recordFile = new URL("./java.json", import.meta.url);
export const readRecord = (): DisplayItemRecord => JSON.parse(readFileSync(recordFile, "utf8")) as DisplayItemRecord;

/** The same for the components that later versions saved (#1993). */
export const componentRecordFile = (version: ComponentVersion) => new URL(`./components-${version}.json`, import.meta.url);
export const readComponentRecord = (version: ComponentVersion): DisplayItemRecord => JSON.parse(readFileSync(componentRecordFile(version), "utf8")) as DisplayItemRecord;

type Typed = null | string | number | { [key: string]: Typed } | Typed[];
/** A value that compares types, but not the order of keys. */
export const typed = (tag: NbtTag): Typed => tag.type === "compound" ? Object.fromEntries([...tag.value].map(([key, value]) => [key, typed(value)]))
  : tag.type === "list" ? tag.value.map(typed) : tag.type === "string" ? JSON.stringify(tag.value) : `${tag.type}:${String(tag.value)}`;
export const typedSnbt = (snbt: string | null): Typed => snbt === null ? null : typed(parseSnbt(snbt));

/** Cases with keys that stay in `tag`, which the report names. Their other keys are converted. */
export const KEPT: Record<string, string[]> = {
  attributes: ["AttributeModifiers"], "entity tag": ["EntityTag"], crossbow: ["Charged", "ChargedProjectiles"], fireworks: ["Fireworks"], "sharp own keys": ["Items"],
};

/** Cases with components that stay as they were saved. */
export const KEPT_COMPONENTS: Record<string, string[]> = {
  "hovered item with components": ["minecraft:custom_name"], "big number argument": ["minecraft:custom_name"], "sign data": ["minecraft:block_entity_data"], "block entity items": ["minecraft:block_entity_data"],
  "nested parts without a conversion": ["minecraft:container"],
};
