import { nbtToPlain, parseSnbt } from "@je2be/core";
import type { BedrockServer } from "../bedrock.ts";
import type { JavaServer } from "../java.ts";
import { bedrockRuns, javaRuns, type ShownRun } from "./runtime-host/text-nbt.ts";
import type { ItemTexts, PlayerState } from "./types.ts";

// The names and lore of what a player holds, as pieces of text with their styles (#1846).

interface JavaItem { tag?: { display?: { Name?: unknown; Lore?: unknown[] } }; components?: Record<string, unknown> }

/** The name and lore components of a Java item. `json`: Java before 1.21.5 stores them as JSON in a string. */
export function javaItemTexts({ tag, components = {} }: JavaItem, json: boolean): { name?: unknown; itemName?: unknown; lore?: unknown[] } {
  const read = (text: unknown): unknown => json && typeof text === "string" ? JSON.parse(text) : text;
  const name = tag?.display?.Name ?? components["minecraft:custom_name"], itemName = components["minecraft:item_name"], lore = tag?.display?.Lore ?? components["minecraft:lore"];
  return { ...(name !== undefined && { name: read(name) }), ...(itemName !== undefined && { itemName: read(itemName) }), ...(lore !== undefined && { lore: (lore as unknown[]).map(read) }) };
}

const entry = (id: string, name: ShownRun[], lore: ShownRun[][]) => ({ id, name, lore });

export async function observeJavaItemTexts(java: JavaServer, names: string[], json: boolean): Promise<Record<string, ItemTexts>> {
  const out: Record<string, ItemTexts> = {};
  for (const player of names) {
    const response = await java.exec(`data get entity ${player} Inventory`), text = response.split(" has the following entity data: ")[1];
    if (!text) throw new Error(`Item observation failed: ${response}`);
    out[player] = Object.fromEntries((nbtToPlain(parseSnbt(text)) as (JavaItem & { Slot: number; id: string })[]).map(item => {
      const { name, itemName, lore = [] } = javaItemTexts(item, json);
      return [String(item.Slot), entry(item.id, javaRuns(name ?? itemName ?? ""), lore.map(javaRuns))];
    }));
  }
  return out;
}

export async function observeBedrockItemTexts(bds: BedrockServer, names: string[]): Promise<Record<string, ItemTexts>> {
  const response = await bds.request<Record<string, PlayerState>>("playerState", { names, details: true });
  if (!response.ok || !response.result) throw new Error(`Item observation failed: ${response.error}`);
  const runs = (text: string) => bedrockRuns([{ text }], {});
  return Object.fromEntries(Object.entries(response.result).map(([player, { slots = [] }]) =>
    [player, Object.fromEntries(slots.map(({ slot, id, name, lore }) => [String(slot), entry(id, runs(name), lore.map(runs))]))]));
}
