// Types that Bedrock's `summon` and `spawnEntity` refuse, but that the runtime can create another way (#964, poc/summon-types):
// dropped items with `spawnItem`, paintings and a few others from a structure file with one entity, and fireballs with a
// summonable copy of their definition (#1212, poc/summon-falling; #1213, poc/summon-projectiles).
import { irTextFormat } from "../../command/ir-codec.ts";
import { isEarlierJavaRelease, newestJava } from "../../command/java-release.ts";
import type { CommandIR } from "../../command/parser.ts";
import type { RewriteIRContext } from "../../command/rewrite-ir.ts";
import type { BedrockBlockState } from "../../mappings/mappings.ts";
import { DEFAULT_BLOCK_VERSION, buildMcstructure } from "../../bedrock/mcstructure.ts";
import type { MappingLookup } from "../../mappings/mappings.ts";
import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";
import type { Position } from "../../runtime/context.ts";
import { potionEffects, type PotionEffect } from "../item/potion.ts";
import { updateEntityField, type EntityField, type EntityFieldUpdate } from "../entity_nbt/fields.ts";
import { bannerData } from "../item/banner.ts";
import { filledMap, mapIdKey } from "../item/map.ts";
import { componentStackSpec, lossWarnings, type Losses, type StackSpec } from "../item/components.ts";
import { boatOf, boatWoods, isWoodenBoat, javaBoatType, type Boat, type BoatWood } from "./boat.ts";
import { frameLooks, isFrameType, type FrameSpec } from "./frame.ts";
import { paintingSize, paintingStructures, type PaintingFacing } from "./painting.ts";

/** Java's fields of an area effect cloud. Times are ticks; a `duration` of -1 never ends. */
export interface CloudState {
  age: number; duration: number; wait: number; radius: number; radiusPerTick: number; radiusOnUse: number; durationOnUse: number; reapply: number;
  effects: PotionEffect[];
}
/**
 * The `BlockState` that Java saves for a falling block: the ID alone, or with every state. 26.3 leaves out the states when
 * they are the defaults, and earlier versions never do.
 */
export interface FallingJavaBlock { id: string; properties?: Record<string, string>; /** The block has states that the pack does not know. */ partial?: true }
/** What Java does when a falling block lands. */
export interface FallState {
  block: BedrockBlockState;
  /** What `nbt={BlockState:…}` compares (#1423). */
  java?: FallingJavaBlock;
  /** Java's damage per block of the fall, its limit and its type. Absent when the block hurts nobody. */
  hurt?: {amount: number; max: number; type: string};
  /** The block never stands where it lands. */
  breaks?: true;
}
type Kind = {kind: "item"; /** Java accepts an item without a stack, but it never appears. */ stack?: StackSpec; fields: EntityFieldUpdate} | {kind: "painting"; variant: string; facing: PaintingFacing}
  | {kind: "cloud"; cloud: CloudState} | {kind: "projectile"} | {kind: "potion"; effects: PotionEffect[]} | {kind: "falling"; fall: FallState} | {kind: "frame"; frame: FrameSpec} | {kind: "boat"; wood: BoatWood};
/** A dropped item of the Java world (#1201). */
export interface SavedItem {
  /** The stack with its Bedrock ID. `components` are its `customData` and `compared`, serialized. */
  stack: Omit<StackSpec, "customData" | "compared"> & {components?: string};
  fields: Pick<EntityFieldUpdate, "age" | "pickupDelay" | "owner" | "thrower">;
  motion: Position;
  noGravity?: true;
}
export type SpecialSummon = Kind & {motion?: Position; noGravity?: boolean};
export interface PreparedSpecial {
  special: SpecialSummon;
  /** Keys that this module read. The caller judges the others. */
  handled: ReadonlySet<string>;
  warnings: string[];
}

const item = "minecraft:item", painting = "minecraft:painting", cloud = "minecraft:area_effect_cloud", falling = "minecraft:falling_block";
/** Types whose vanilla definition the pack replaces with a summonable copy (`packages/runtime-host/pack/entities`). */
const fireballs = ["fireball", "small_fireball", "dragon_fireball", "wither_skull"];
export const summonableCopies = [...fireballs, "ender_pearl"];
export const isSummonableCopy = (bedrockType: string): boolean => summonableCopies.includes(bedrockType);
/** They get faster in Java. */
const speedsUp = new Set([...fireballs, "breeze_wind_charge"].map(name => "minecraft:" + name));
/** Bedrock summons a splash potion itself, but not with effects. */
const potions = new Set(["minecraft:splash_potion", "minecraft:lingering_potion"]);
/** Bedrock IDs by Java ID of the types placed from the structure of `summonStructureId`. */
const structureTypes = new Map([[cloud, "area_effect_cloud"], ["minecraft:trident", "thrown_trident"], ["minecraft:shulker_bullet", "shulker_bullet"],
  ["minecraft:breeze_wind_charge", "breeze_wind_charge_projectile"], ["minecraft:eye_of_ender", "eye_of_ender_signal"], ["minecraft:lingering_potion", "lingering_potion"], ["minecraft:llama_spit", "llama_spit"]]);
export const isSpecialSummon = (type: string): boolean => type === item || type === painting || type === falling || isFrameType(type) || structureTypes.has(type) || potions.has(type) || isSummonableCopy(type.slice("minecraft:".length));

const approximated = (key: string, reason: string) => `summon NBT 近似キー: ${key} (${reason})`;
const omitted = (key: string, reason: string) => `summon NBT 未対応キー: ${key} (${reason})`;
const numeric = (tag: NbtTag | undefined): number | undefined => typeof tag?.value === "number" && Number.isFinite(tag.value) ? tag.value : undefined;
const namespaced = (id: string) => id.includes(":") ? id : "minecraft:" + id;
/** SNBT represents mixed-type list elements as anonymous wrappers. */
const unwrap = (tag: NbtTag): NbtTag => tag.type === "compound" && tag.value.size === 1 ? tag.value.get("") ?? tag : tag;

/** Java's initial motion, whose components beyond 10 become 0. */
function motionOf(tag: NbtTag | undefined): Position | undefined {
  if (tag?.type !== "list" || tag.value.length !== 3) return;
  const values = tag.value.map(part => numeric(unwrap(part)));
  return values.every(value => value !== undefined) ? values.map(value => Math.abs(value) > 10 ? 0 : value) as Position : undefined;
}

const adventureLoss = "summon の Item の壊せる・置けるブロックを再現できない: ";
/** Whether a warning of a summon says that players in adventure mode cannot use the item (#1606). */
export const losesAdventureUse = (warning: string): boolean => warning.startsWith(adventureLoss);
const adventureKeys = new Set(["CanDestroy", "CanPlaceOn", "can_break", "can_place_on", "minecraft:can_break", "minecraft:can_place_on"]);
const omittedPart = (key: string, reason: string) => adventureKeys.has(key.slice(key.lastIndexOf(".") + 1)) ? `${adventureLoss}${key} (${reason})` : omitted(key, reason);

/** The stack of a dropped item or a frame. Components that Bedrock cannot hold are left out: maps use the item as a projectile or a marker. */
export function itemStack(tag: NbtTag | undefined, json: boolean, blocks: (id: string) => readonly string[] | undefined, warnings: string[], framed = false): StackSpec | string | undefined {
  const id = tag?.type === "compound" ? tag.value.get("id") : undefined;
  if (tag?.type !== "compound" || id?.type !== "string") return;
  const java = namespaced(id.value), count = numeric(tag.value.get("count") ?? tag.value.get("Count")) ?? 1;
  if (java === "minecraft:air" || count < 1) return;
  const legacy = tag.value.get("tag");
  for (const key of legacy?.type === "compound" ? legacy.value.keys() : []) warnings.push(omittedPart(`Item.tag.${key}`, "1.20.4 以前のアイテムの NBT のこのキーまたは値は変換しない"));
  const components = tag.value.get("components"), kept = nbt.compound({});
  for (const [name, value] of components?.type === "compound" ? components.value : []) {
    if (typeof componentStackSpec(java, nbt.compound({[name]: value}), json, blocks) === "string") warnings.push(omittedPart(`Item.components.${name}`, "このコンポーネントを省いて召喚する"));
    else kept.value.set(name, value);
  }
  const losses: Losses = {looks: [], effects: [], framed};
  const stack = componentStackSpec(java, kept, json, blocks, losses);
  if (typeof stack === "string") return stack;
  for (const loss of lossWarnings(losses)) warnings.push(approximated("Item", loss));
  return {...stack, amount: Math.trunc(count)};
}

function cloudEffects(contents: NbtTag | undefined, warnings: string[]): PotionEffect[] {
  if (!contents) return [];
  if (contents.type !== "compound") {
    warnings.push(omitted("potion_contents", "ポーションの種類が持つ効果は付けない"));
    return [];
  }
  for (const key of contents.value.keys()) {
    if (key === "potion") warnings.push(omitted("potion_contents.potion", "ポーションの種類が持つ効果は付けない"));
    else if (key !== "custom_effects") warnings.push(omitted(`potion_contents.${key}`, "雲の見た目は再現しない"));
  }
  const {effects, missing} = potionEffects(contents.value.get("custom_effects"));
  for (const id of missing) warnings.push(omitted("potion_contents.custom_effects", `BE にない効果 ${id}`));
  return effects;
}

/** The effects of the stack of a summoned potion. */
function potionItemEffects(item: NbtTag | undefined, warnings: string[]): PotionEffect[] {
  if (item?.type !== "compound") return [];
  const components = item.value.get("components");
  let effects: PotionEffect[] = [];
  for (const [name, value] of components?.type === "compound" ? components.value : []) {
    if (namespaced(name) !== "minecraft:potion_contents") warnings.push(omitted(`Item.components.${name}`, "このコンポーネントを省いて召喚する"));
    else effects = cloudEffects(value, warnings);
  }
  const legacy = item.value.get("tag");
  for (const key of legacy?.type === "compound" ? legacy.value.keys() : []) warnings.push(omittedPart(`Item.tag.${key}`, "1.20.4 以前のアイテムの NBT のこのキーまたは値は変換しない"));
  return effects;
}

/** The Java block of a falling block's 26.3 NBT: `"id"` or `{id, properties}`. Java makes sand of anything else. */
function fallingJavaBlock(source: NbtTag | undefined): {id: string; states: Record<string, string>} {
  const tag = source?.type === "compound" ? source.value.get("BlockState") : undefined, id = tag?.type === "compound" ? tag.value.get("id") : tag;
  const java = id?.type === "string" ? namespaced(id.value) : "minecraft:air", properties = tag?.type === "compound" ? tag.value.get("properties") : undefined;
  if (java === "minecraft:air") return {id: "minecraft:sand", states: {}};
  return {id: java, states: Object.fromEntries([...(properties?.type === "compound" ? properties.value : [])].flatMap(([key, value]) => value.type === "string" ? [[key, value.value]] : []))};
}

/** Conversion only: attach the Bedrock state of the blocks that `summon falling_block` names, and what Java `version` saves for them. */
export function prepareFallingBlocks(ir: CommandIR, ctx: Pick<RewriteIRContext, "mappings" | "blockDefaults">, version = newestJava): void {
  const {name, nodes = [], run} = ir.command ?? {}, type = nodes[0]?.value;
  if (name === "summon" && type?.kind === "resource" && namespaced(type.id) === falling) for (const {value} of nodes) {
    if (value?.kind !== "nbt") continue;
    const {id, states} = fallingJavaBlock(value.value), defaults = ctx.blockDefaults(id), mapped = ctx.mappings.block(id, {...defaults, ...states});
    if (mapped.status !== "mapped") continue;
    value.fallingBlock = {id: mapped.target.id, states: mapped.target.states};
    const properties = defaults && Object.fromEntries(Object.entries(defaults).map(([key, state]) => [key, states[key] ?? state]));
    const saved = properties && (isEarlierJavaRelease(version, "26.3") || Object.entries(properties).some(([key, state]) => state !== defaults[key]));
    value.fallingJava = {id, ...(saved && {properties})};
  }
  if (run) prepareFallingBlocks(run, ctx, version);
}

const sand: BedrockBlockState = {id: "minecraft:sand", states: {}};

const cloudKeys = {Age: "age", Duration: "duration", WaitTime: "wait", Radius: "radius", RadiusPerTick: "radiusPerTick", RadiusOnUse: "radiusOnUse",
  DurationOnUse: "durationOnUse", ReapplicationDelay: "reapply"} as const;
const itemFields: EntityField[] = ["PickupDelay", "Age", "Owner", "Thrower"];

/** What to create for a type of `isSpecialSummon`, or why Bedrock cannot. `execute summon` has no `ir` of a `summon`. */
export function prepareSpecialSummon(ir: CommandIR | undefined, type: string, source: NbtCompound): PreparedSpecial | {error: string} {
  const {value} = source, warnings: string[] = [], handled = new Set<string>();
  const take = (key: string) => { handled.add(key); return value.get(key); };
  const done = (kind: Kind, moves = true): PreparedSpecial => {
    // `Health` would reach the shared table, which these types have no component for.
    if (value.has("Health")) { handled.add("Health"); warnings.push(omitted("Health", "Bedrock はこの種類の体力を公開していない")); }
    if (value.has("PersistenceRequired")) { handled.add("PersistenceRequired"); }
    if (!moves) return {special: kind, handled, warnings};
    const motion = motionOf(take("Motion")), noGravity = Boolean(numeric(take("NoGravity")));
    return {special: {...kind, ...(motion && {motion}), ...(noGravity && {noGravity})}, handled, warnings};
  };
  if (type === item) {
    // Java runs the command as an item without a stack, which Bedrock cannot hold.
    if (!ir) return {error: "BE で召喚できない種類"};
    const json = irTextFormat(ir) === "json";
    const node = ir.command?.nodes.find(node => node.value?.kind === "nbt")?.value;
    const blocks = node?.kind === "nbt" ? node.bedrockBlocks : undefined;
    const stack = itemStack(take("Item"), json, id => blocks?.[id], warnings);
    if (typeof stack === "string") return {error: stack};
    // Java's own default is 0; Bedrock has another delay that scripts cannot read.
    const fields: EntityFieldUpdate = {pickupDelay: 0};
    for (const key of itemFields) {
      const tag = take(key);
      if (!tag) continue;
      const result = updateEntityField(fields, key, {path: [{kind: "key", key}], value: tag}, undefined, false, irTextFormat(ir), type);
      if (typeof result === "string") warnings.push(omitted(key, result));
    }
    return done({kind: "item", ...(stack && {stack}), fields});
  }
  if (type === painting) {
    const wanted = take("variant"), facing = numeric(take("facing")) ?? 0;
    // Java puts the painting where the command says, whatever the NBT says.
    for (const key of ["block_pos", "TileX", "TileY", "TileZ", "Motion", "NoGravity", "Rotation"]) handled.add(key);
    const variant = wanted?.type === "string" ? namespaced(wanted.value) : "minecraft:alban";
    if (!paintingSize(variant)) return {error: `summon painting: BE にない絵柄 ${variant}`};
    if (![0, 1, 2, 3].includes(facing)) return {error: `summon painting: facing ${facing} は 0〜3 ではない`};
    return done({kind: "painting", variant, facing: facing as PaintingFacing}, false);
  }
  if (type === cloud) {
    const state: CloudState = {age: 0, duration: -1, wait: 20, radius: 3, radiusPerTick: 0, radiusOnUse: 0, durationOnUse: 0, reapply: 20, effects: cloudEffects(take("potion_contents"), warnings)};
    for (const [key, field] of Object.entries(cloudKeys)) state[field] = numeric(take(key)) ?? state[field];
    if (state.radius !== 3) warnings.push(approximated("Radius", "効果の範囲だけに使い、雲の見た目の大きさは変えない"));
    for (const key of ["Motion", "NoGravity"]) handled.add(key);
    return done({kind: "cloud", cloud: state}, false);
  }
  if (type === falling) {
    const node = ir?.command?.nodes.find(node => node.value?.kind === "nbt")?.value, java = fallingJavaBlock(source);
    const block = java.id === sand.id ? sand : node?.kind === "nbt" ? node.fallingBlock : undefined;
    if (!block) return {error: `summon falling_block: BE に対応するブロック状態がない: ${java.id}`};
    // Java keeps its own count of the time, which only ends a fall of 30 seconds.
    for (const key of ["BlockState", "Time"]) handled.add(key);
    const hurts = numeric(take("HurtEntities")), amount = numeric(take("FallHurtAmount")) ?? 0, max = numeric(take("FallHurtMax")) ?? 40;
    const dripstone = java.id === "minecraft:pointed_dripstone";
    const damage = dripstone ? "falling_stalactite" : /^minecraft:(?:chipped_|damaged_)?anvil$/.test(java.id) ? "falling_anvil" : "falling_block";
    const saved = java.id === sand.id ? {id: sand.id} : node?.kind === "nbt" ? node.fallingJava : undefined;
    return done({kind: "falling", fall: {block, ...(saved && {java: saved}), ...(hurts && amount > 0 && {hurt: {amount, max, type: damage}}),
      ...(dripstone && java.states.vertical_direction === "down" && {breaks: true as const})}});
  }
  if (isFrameType(type)) {
    const facing = numeric(take("Facing")) ?? 0, turned = ((numeric(take("ItemRotation")) ?? 0) % 8 + 8) % 8, tag = take("Item"), glow = type !== "minecraft:item_frame";
    // Java puts the frame where the command says, and turns it by `Facing`.
    for (const key of ["block_pos", "TileX", "TileY", "TileZ", "Motion", "NoGravity", "Rotation"]) handled.add(key);
    if (![0, 1, 2, 3, 4, 5].includes(facing)) return {error: `summon ${type}: Facing ${facing} は 0〜5 ではない`};
    const fixed = Boolean(numeric(value.get("Fixed")));
    for (const [key, look] of Object.entries(frameLooks)) if (numeric(take(key)) && !(fixed && key !== "Invisible")) warnings.push(omitted(key, look));
    if (take("ItemDropChance")) warnings.push(omitted("ItemDropChance", "アイテムを落とす確率は変えない"));
    const node = ir?.command?.nodes.find(node => node.value?.kind === "nbt")?.value, blocks = node?.kind === "nbt" ? node.bedrockBlocks : undefined;
    const stack = itemStack(tag, ir !== undefined && irTextFormat(ir) === "json", id => blocks?.[id], warnings, true);
    if (typeof stack === "string") return {error: stack};
    // Conditions read the entity's stack. The block's own item, which players take out, holds only what the structure can.
    // The structure also has the number of a map (#1849).
    const other = (tag: NbtTag | undefined, map: string) => tag?.type === "compound" ? [...tag.value.keys()].some(key => key !== map || stack?.id !== filledMap) : tag !== undefined;
    if (stack && (stack.enchantments || stack.book || other(stack.customData, "map") || other(stack.compared, mapIdKey))) {
      warnings.push(approximated("Item", "条件とデータの読み取りには使えるが、プレイヤーが額縁から取り出したアイテムには、エンチャント・本の中身と、1 個しか重ねられないアイテムの custom_data などが残らない"));
    }
    return done({kind: "frame", frame: {facing, glow, turned, ...(fixed && {fixed}), ...(stack && {shown: {stack: {...stack, amount: 1}, item: tag!}})}}, false);
  }
  if (potions.has(type)) return done({kind: "potion", effects: potionItemEffects(take("Item"), warnings)});
  if (speedsUp.has(type) && value.has("Motion")) warnings.push(approximated("Motion", "Java の火の玉・ウィンドチャージは飛ぶ間に加速するが、BE では最初の速さのまま飛ぶ"));
  return done({kind: "projectile"});
}

/** A boat of another wood than oak, or one of Java 1.21.1 or earlier, whose `Type` is its wood. Oak is what Bedrock summons by itself. */
export function prepareBoat(type: string, source: NbtTag): Omit<PreparedSpecial, "special"> & Partial<Pick<PreparedSpecial, "special">> | undefined {
  const boat = boatOf(type, source);
  if (!boat) return;
  const handled = new Set(isWoodenBoat(type) ? [] : ["Type"]);
  // The caller takes one without `special` as an ordinary summon.
  return {...(boat.wood !== "oak" && {special: {kind: "boat", wood: boat.wood}}), handled, warnings: []};
}

/** Why the item of a `summon item` or `summon item_frame` has no Bedrock counterpart. */
export function summonItemRejection(ir: CommandIR, mappings: MappingLookup | undefined): string | undefined {
  const entity = ir.command?.nodes[0]?.value, node = ir.command?.nodes.find(node => node.value?.kind === "nbt")?.value;
  if (!mappings || ir.command?.name !== "summon" || entity?.kind !== "resource" || entity.id !== item && !isFrameType(entity.id) || node?.kind !== "nbt" || node.value.type !== "compound") return;
  const stack = node.value.value.get("Item"), id = stack?.type === "compound" ? stack.value.get("id") : undefined;
  if (id?.type !== "string") return;
  const java = namespaced(id.value);
  if (bannerData(java) === undefined && !mappings.scriptItem(java === "minecraft:written_book" ? "minecraft:writable_book" : java)) return `Script API で一意に扱える BE のアイテム ID がない: ${java}`;
}

// ---- Structure files ----

export const summonStructureId = (bedrockType: string): string => `je2be:summon_${bedrockType}`;
/** One structure per block, because no script can change the block of a falling one. */
export const fallingStructureId = ({id, states}: BedrockBlockState): string =>
  summonStructureId("falling_block") + [id.replace(/^minecraft:/, ""), ...Object.entries(states).sort(([a], [b]) => a < b ? -1 : 1).map(([key, value]) => `${key}-${value}`)]
    .map(part => "." + part.replace(/[^a-z0-9_-]/g, "_")).join("");

export const boatStructureId = (type: string, wood: BoatWood): string => `${summonStructureId(type)}.${wood}`;

function summonStructure(type: string, block?: BedrockBlockState, variant?: number): Uint8Array {
  const floats = (values: number[]) => nbt.list("float", values.map(nbt.float));
  return buildMcstructure({size: [1, 1, 1], blocks: [], fillAir: false, entities: [nbt.compound({
    identifier: nbt.string("minecraft:" + type), Pos: floats([0.5, 0.5, 0.5]), Rotation: floats([0, 0]), Motion: floats([0, 0, 0]),
    Tags: nbt.list("string", []), definitions: nbt.list("string", []), UniqueID: {type: "long", value: -4294967296n}, internalComponents: nbt.compound({}),
    // Without these Bedrock removes a cloud after 2 ticks. The runtime ends it.
    ...(type === "area_effect_cloud" && {InitialRadius: nbt.float(3), Radius: nbt.float(3), Duration: nbt.int(2147483647)}),
    ...(variant !== undefined && {Variant: nbt.int(variant)}),
    ...(block && {Time: nbt.byte(1), FallingBlock: nbt.compound({name: nbt.string(block.id), version: nbt.int(DEFAULT_BLOCK_VERSION), states: nbt.compound(Object.fromEntries(
      Object.entries(block.states).map(([key, value]) => [key, typeof value === "string" ? nbt.string(value) : typeof value === "boolean" ? nbt.byte(value ? 1 : 0) : nbt.int(value)])))})}),
  })]});
}

/** Whether a `summon` in a text of commands can name a type. A macro hole can name any. */
export function summonsType(text: string): (id: string) => boolean {
  const names = new Set(Array.from(text.matchAll(/\bsummon\s+(?:minecraft:)?([a-z_]+|\$\()/g), match => match[1]!));
  // `potion` is the name of both potions before 1.21.5.
  return id => names.has("$(") || names.has(id.slice("minecraft:".length)) || potions.has(id) && names.has("potion");
}

/** One structure per wood. Bedrock makes oak boats without one. */
export const boatStructures = (boats: Iterable<Boat>): [string, Uint8Array][] => [...boats].filter(({wood}) => wood !== "oak")
  .map(({type, wood}) => [boatStructureId(type, wood), summonStructure(type, undefined, boatWoods.indexOf(wood))]);
/** The boats that the texts can summon. The wood of a type without one is in its NBT. */
const summonedBoats = (needs: (id: string) => boolean): Boat[] => (["boat", "chest_boat"] as const).flatMap(type => boatWoods.map((wood): Boat => ({type, wood})))
  .filter(boat => needs(`minecraft:${boat.type}`) || needs(javaBoatType(boat)));

/** The structures that the `summon` commands in a text of commands need. `blocks` are those that `prepareFallingBlocks` attached. */
export function summonStructures(text: string, blocks: Iterable<BedrockBlockState> = []): [string, Uint8Array][] {
  const needs = summonsType(text);
  return [...needs(painting) ? paintingStructures() : [], ...[...structureTypes].flatMap(([java, type]) => needs(java) ? [[summonStructureId(type), summonStructure(type)] as [string, Uint8Array]] : []),
    ...boatStructures(summonedBoats(needs)),
    ...needs(falling) ? [sand, ...blocks].map(block => [fallingStructureId(block), summonStructure("falling_block", block)] as [string, Uint8Array]) : []];
}
