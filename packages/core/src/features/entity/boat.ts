// Java has had one boat type per wood since 1.21.2, and one type with a `Type` before. Bedrock has `boat` and `chest_boat`, whose wood
// no script or selector sees and only a structure file can choose (#879, poc/boat-woods).
import { bedrockEntityType } from "../../command/bedrock-command-ids.ts";
import type { CommandIR } from "../../command/parser.ts";
import type { NbtTag } from "../../nbt/nbt.ts";
import { selectsUntagged } from "./frame.ts";

/** In the order of Bedrock's `Variant`. */
export const boatWoods = ["oak", "spruce", "birch", "jungle", "acacia", "dark_oak", "mangrove", "bamboo", "cherry", "pale_oak", "poplar"] as const;
export type BoatWood = typeof boatWoods[number];
export type BoatType = "boat" | "chest_boat";
export interface Boat { type: BoatType; wood: BoatWood }

/** The Java type of a boat since 1.21.2. */
export const javaBoatType = ({type, wood}: Boat): string =>
  `minecraft:${wood}_${wood === "bamboo" ? type.replace("boat", "raft") : type}`;
const boats = new Map(boatWoods.flatMap(wood => (["boat", "chest_boat"] as const).map((type): [string, Boat] => [javaBoatType({type, wood}), {type, wood}])));
const singleTypes = new Map<string, BoatType>([["minecraft:boat", "boat"], ["minecraft:chest_boat", "chest_boat"]]);

/** The boat that a Java type names. `source` is its NBT, which holds the wood up to Java 1.21.1. */
export function boatOf(id: string, source?: NbtTag): Boat | undefined {
  const type = singleTypes.get(id);
  if (!type) return boats.get(id);
  const saved = source?.type === "compound" ? source.value.get("Type") : undefined;
  const name = saved?.type === "string" ? saved.value.replace(/^minecraft:/, "") : undefined;
  return {type, wood: boatWoods.find(wood => wood === name) ?? "oak"};
}
export const isWoodenBoat = (id: string): boolean => boats.has(id);

/** Bedrock's type of the entities that stand for a Java type. A boat's is that of every wood. */
export const bedrockBodyType = (javaId: string): string | undefined => boatOf(javaId)?.type ?? bedrockEntityType(javaId);

/** Bedrock does not say which wood a boat has that the runtime did not make. */
export const boatSelectorWarnings = (ir: CommandIR): string[] => selectsUntagged(ir, isWoodenBoat)
  ? ["type=oak_boat: boats that players or dispensers place count as oak; Bedrock does not tell their wood"] : [];
