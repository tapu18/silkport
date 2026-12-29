import type { CommandIR, NbtCompound, NbtTag } from "@je2be/core";

type Node = NonNullable<CommandIR["command"]>["nodes"][number];
type Macro = CommandIR["macro"];
/** Where commands read and write NBT. `storage:` without an ID, from a macro, is any storage. */
type Holder = "entity" | "block" | `storage:${string}`;
/** The keys that a path starts with, up to the first part that is no plain key or that a macro decides. */
interface Place { holder: Holder; keys: string[]; /** The keys are the whole path. */ whole: boolean }
interface Write { place: Place; tag?: NbtTag; known?: (id: string) => boolean; from?: Place; unresolved?: string }

/** Longer paths are read as their start, which finds more than the path holds but never less. */
const MAX_KEYS = 8;
const MACRO_VALUE = "マクロで決まる値";

const slotOf = (node: Node | undefined, macro: Macro) => node && macro?.arguments.find(slot => slot.start === node.start);

/** Whether an ID in the value of a macro line is written there, not completed by the macro's arguments. */
export function writtenIds(node: Node, macro: Macro): ((id: string) => boolean) | undefined {
  const slot = slotOf(node, macro);
  return slot && (id => slot.parts.some(part => typeof part === "string" && part.split(/[^\w:./-]+/).includes(id)));
}

/** Whether a macro argument is the whole value. */
const wholeValue = (node: Node, macro: Macro): boolean =>
  !!slotOf(node, macro)?.parts.every(part => typeof part !== "string" || !part.trim());

function pathPlace(holder: Holder, node: Node | undefined, macro: Macro): Place {
  const path = node?.value?.kind === "nbtPath" ? node.value.path : [];
  const first = slotOf(node, macro)?.parts[0];
  const keys: string[] = [];
  for (const part of path) {
    if (part.kind !== "key" || keys.length === MAX_KEYS) break;
    if (first !== undefined) {
      const text = [...keys, part.key].join(".");
      if (typeof first !== "string" || !first.startsWith(text) || !/^[.[{]/.test(first.slice(text.length))) break;
    }
    keys.push(part.key);
  }
  return {holder, keys, whole: keys.length === path.length};
}

function holder(kind: string | undefined, id: Node | undefined, macro: Macro): Holder | undefined {
  if (kind === "entity" || kind === "block") return kind;
  if (kind === "storage" && id?.value?.kind === "resource") return `storage:${slotOf(id, macro) ? "" : id.value.id}`;
}

/** The place that a `data modify … from|string` reads, or undefined for other commands. */
export function copySource({name, nodes}: NonNullable<CommandIR["command"]>, macro: Macro): Place | undefined {
  if (name !== "data" || nodes[0]?.name !== "modify") return;
  const at = nodes.findIndex((node, index) => index > 3 && node.kind === "literal" && (node.name === "from" || node.name === "string"));
  const from = at < 0 ? undefined : holder(nodes[at + 1]?.name, nodes[at + 2], macro);
  return from && pathPlace(from, nodes.slice(at + 3).find(node => node.name === "sourcePath"), macro);
}

/** Necessary words of the lines that `DisplaySources.read` uses, as `serializeCommandIR` writes them (#936). */
export const mayWriteSource = (serialized: string): boolean => serialized.includes('"data"') || serialized.includes('"summon"')
  || serialized.includes('"nbt"') && (serialized.includes('"setblock"') || serialized.includes('"fill"'));

export interface FoundSources {
  /** Each value the place can hold, with a test for the IDs in it that a macro did not make up. */
  values: { tag: NbtTag; known?: (id: string) => boolean }[];
  /** What else can be there, which conversion cannot tell. */
  unresolved: string[];
}

/** What commands and the saved world put where `data modify … from` reads (#1905). */
export class DisplaySources {
  private readonly writes: Write[] = [];

  add(holder: Holder, tag: NbtTag): void { this.writes.push({place: {holder, keys: [], whole: true}, tag}); }

  read({name, nodes}: NonNullable<CommandIR["command"]>, macro: Macro): void {
    const value = nodes.find(node => node.value?.kind === "nbt");
    const write = (place: Place, node: Node, tag: NbtTag) => {
      const known = writtenIds(node, macro);
      this.writes.push(wholeValue(node, macro) ? {place, unresolved: MACRO_VALUE} : {place, tag, ...(known && {known})});
    };
    if (name === "summon" && value?.value?.kind === "nbt") write({holder: "entity", keys: [], whole: true}, value, value.value.value);
    for (const node of nodes) if (node.value?.kind === "block" && node.value.nbt) write({holder: "block", keys: [], whole: true}, node, node.value.nbt);
    if (name !== "data" || nodes[0]?.name !== "modify" && nodes[0]?.name !== "merge") return;
    const target = holder(nodes[1]?.name, nodes[2], macro);
    if (!target) return;
    const place = pathPlace(target, nodes.find(node => node.name === "targetPath"), macro);
    const from = copySource({name, nodes}, macro);
    if (from) {
      this.writes.push({place, from});
      if (nodes.some((node, index) => index > 3 && node.kind === "literal" && node.name === "string")) this.writes.push({place, unresolved: "切り出した文字列"});
    } else if (value?.value?.kind === "nbt") write(place, value, value.value.value);
  }

  /** Follow the copies back to the values. */
  find(start: Place): FoundSources {
    const values: FoundSources["values"] = [], unresolved = new Set<string>(), seen = new Set<string>();
    const pending = [start];
    for (let place = pending.pop(); place; place = pending.pop()) {
      const id = JSON.stringify(place);
      if (seen.has(id)) continue;
      seen.add(id);
      const {holder, keys} = place;
      if (holder === "block") unresolved.add("ブロックの NBT");
      // Commands and the saved world give all custom data and all displays. Other fields change in play, as an inventory does.
      if (holder === "entity" && !["data", "item", "block_state"].includes(keys[0] ?? "")) unresolved.add("エンティティの NBT");
      for (const write of this.writes) {
        const to = write.place;
        const same = to.holder === holder || holder.startsWith("storage:") && to.holder.startsWith("storage:") && (holder === "storage:" || to.holder === "storage:");
        if (!same || !to.keys.every((key, index) => index >= keys.length || keys[index] === key)) continue;
        // Below a list element or a part that a macro decides, the rest of the keys says nothing.
        const rest = to.whole ? keys.slice(to.keys.length) : [];
        if (write.unresolved) unresolved.add(write.unresolved);
        if (write.from) {
          const next = write.from.whole ? [...write.from.keys, ...rest] : write.from.keys;
          pending.push({holder: write.from.holder, keys: next.slice(0, MAX_KEYS), whole: write.from.whole && place.whole && next.length <= MAX_KEYS});
        }
        let tag = write.tag;
        for (const key of rest) if (tag?.type === "compound") tag = tag.value.get(key);
        if (tag) values.push({tag, ...(write.known && {known: write.known})});
      }
    }
    return {values, unresolved: [...unresolved]};
  }
}

/** Every compound with an `id`, as items and block states have, and every string in a value. */
export function* namedTags(tag: NbtTag): Generator<NbtCompound | Extract<NbtTag, {type: "string"}>> {
  if (tag.type === "string") yield tag;
  else if (tag.type === "list") for (const item of tag.value) yield* namedTags(item);
  else if (tag.type === "compound") {
    if (tag.value.get("id")?.type === "string") yield tag;
    for (const item of tag.value.values()) yield* namedTags(item);
  }
}
