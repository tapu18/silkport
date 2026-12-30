import { settleLegacyCount } from "../features/item/legacy-count.ts";
import { nbt, type NbtTag } from "../nbt/nbt.ts";
import { legacyTagComponents } from "./legacy-item-tag.ts";
import { normalizeArguments } from "./normalize-arguments.ts";
import type { CommandNormalization } from "./normalize-command.ts";
import type { CommandIR } from "./parser.ts";

function upgradeStack(stack: NbtTag): NbtTag {
  if (stack.type !== "compound") return stack;
  const upgraded = nbt.compound(new Map(stack.value)), id = stack.value.get("id"), tag = stack.value.get("tag");
  upgraded.value.set("count", stack.value.get("Count") ?? nbt.byte(0));
  upgraded.value.delete("Count");
  settleLegacyCount(upgraded);
  if (tag?.type !== "compound" || id?.type !== "string") return upgraded;
  const { components, rest } = legacyTagComponents(id.value, tag);
  upgraded.value.delete("tag");
  if (rest.value.size) upgraded.value.set("tag", rest);
  if (components.size) upgraded.value.set("components", nbt.compound(components));
  return upgraded;
}

/** 1.20.4 → 1.20.5: `Count` and `tag` of the stack that `summon` gives an item, a frame or a potion. Keys without a conversion stay in `tag`. */
export const normalizeSummonedItem = (ir: CommandIR): CommandNormalization => normalizeArguments(ir, (nodes, index, owner) => {
  const value = nodes[index]!.value, type = nodes[0]?.value, item = value?.kind === "nbt" && value.value.type === "compound" ? value.value.value.get("Item") : undefined;
  if (owner !== "summon" || type?.kind !== "resource" || !["item", "item_frame", "glow_item_frame", "potion"].includes(type.id.replace(/^minecraft:/, ""))) return;
  if (value?.kind !== "nbt" || value.value.type !== "compound" || !item) return;
  return {...value, value: nbt.compound(new Map([...value.value.value, ["Item", upgradeStack(item)]]))};
});
