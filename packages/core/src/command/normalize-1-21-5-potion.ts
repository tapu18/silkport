import { normalizeArguments } from "./normalize-arguments.ts";
import type { CommandNormalization } from "./normalize-command.ts";
import type { CommandIR, ParsedNode } from "./parser.ts";

const namespaced = (id: string): string => id.includes(":") ? id : "minecraft:" + id;

/** The thrown potion of 1.21.4 lingers when its stack does. */
function lingers(nodes: ParsedNode[]): boolean {
  const initial = nodes.find(node => node.value?.kind === "nbt")?.value;
  const item = initial?.kind === "nbt" && initial.value.type === "compound" ? initial.value.value.get("Item") : undefined;
  const id = item?.type === "compound" ? item.value.get("id") : undefined;
  return id?.type === "string" && namespaced(id.value) === "minecraft:lingering_potion";
}

/** Java 1.21.5 split the entity `potion` into `splash_potion` and `lingering_potion`. A selector with `type=potion` means both and stays (#1213). */
export const normalize1_21_5Potion = (ir: CommandIR): CommandNormalization => normalizeArguments(ir, (nodes, index, owner) => {
  const value = nodes[index]!.value;
  if (owner !== "summon" || index !== 0 || value?.kind !== "resource" || value.tag || namespaced(value.id) !== "minecraft:potion") return;
  return {...value, id: lingers(nodes) ? "minecraft:lingering_potion" : "minecraft:splash_potion"};
});
