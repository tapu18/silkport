import type { TextFormat } from "../../command/arguments.ts";
import { legacyDisplayModelData } from "../../command/normalize-1-21-4.ts";
import { deserializeStorage, serializeStorage } from "../../command/ir-codec.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import { componentStackSpec, type Losses, type StackSpec } from "./components.ts";

const customData = "minecraft:custom_data";
const at = (tag: NbtTag | undefined, key: string) => tag?.type === "compound" ? tag.value.get(key) : undefined;
const namespaced = (id: string) => id.includes(":") ? id : "minecraft:" + id;

/** A spec as JSON. `components` are its `customData` and `compared`, serialized. */
export type StoredSpec = Omit<StackSpec, "customData" | "compared"> & {components?: string};

export function storeSpec({customData: data, compared, ...rest}: StackSpec): StoredSpec {
  const components = new Map([...compared?.value ?? [], ...(data ? [[customData, data] as const] : [])]);
  return {...rest, ...(components.size && {components: serializeStorage(nbt.compound(components))})};
}
export function loadSpec({components, ...rest}: StoredSpec): StackSpec {
  const compared = components === undefined ? undefined : deserializeStorage(components);
  return {...rest, ...(compared?.type === "compound" && {compared})};
}

export interface SavedSpec {
  spec: StackSpec;
  /** Components as written that Bedrock cannot represent. They are not in the spec. */
  rejected: string[];
  losses: Losses;
}

/** The spec of a stack that an entity holds, in the form since Java 1.20.5. Undefined for an empty one, a string when its parts do not fit together. */
export function savedStackSpec(stack: NbtTag | undefined, format: TextFormat, blocks: (id: string) => readonly string[] | undefined = () => undefined): SavedSpec | string | undefined {
  // Before 1.21.4 the model data was one number.
  const item = stack && at(legacyDisplayModelData(nbt.compound({item: stack})), "item");
  const id = at(item, "id"), amount = at(item, "count"), count = Math.trunc(typeof amount?.value === "number" ? amount.value : 1);
  if (id?.type !== "string" || namespaced(id.value) === "minecraft:air" || count < 1) return;
  const java = namespaced(id.value), components = at(item, "components"), kept = nbt.compound({}), rejected: string[] = [];
  const read = (part: NbtCompound, losses?: Losses) => componentStackSpec(java, part, format === "json", blocks, losses);
  for (const [name, value] of components?.type === "compound" ? components.value : []) {
    if (typeof read(nbt.compound({[name]: value})) === "string") rejected.push(name);
    else kept.value.set(name, value);
  }
  const losses: Losses = {looks: [], effects: []}, spec = read(kept, losses);
  return typeof spec === "string" ? spec : {spec: {...spec, amount: count}, rejected, losses};
}
