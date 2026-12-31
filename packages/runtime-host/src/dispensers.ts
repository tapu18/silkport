import { BlockVolume, system, world, type Block, type Vector3 } from "@minecraft/server";
import { containerLockKey, dimensionId, type DispenserTable, type PotionEffect, type Position } from "@je2be/core/host";
import { followWrite, writtenBounds, type KeptValues } from "./block-writes.ts";
import { dimensionOf } from "./dimension.ts";
import { attempt } from "./host-result.ts";
import { bedrockDimension } from "./native.ts";
import { customEffects, thrownPotions } from "./potion-effects.ts";

// Which potion a dispenser shot (#1805). Bedrock names neither the block nor the stack. It marks a powered dispenser as triggered
// 4 ticks before it shoots, so the pack notes the potions in it until one is gone, and gives the potion in front that stack's
// effects. Measured in docs/findings/04-Script-API/1805-dispensed-potions.md.

const dispenserType = "minecraft:dispenser", prefix = "je2be:dispenser:";
/** Each dispenser is looked at once in this many ticks, less than the 4 between the trigger and the shot. */
const turns = 3;
/** A triggered dispenser that has not shot after this many ticks will not. */
const patience = 8;
/** Bedrock's order of `facing_direction`. */
const directions: readonly Position[] = [[0, -1, 0], [0, 1, 0], [0, 0, -1], [0, 0, 1], [-1, 0, 0], [1, 0, 0]];
/** A potion starts this far from the middle of the dispenser. */
const mouth = 0.7;

export interface LoadedPotion { type: string; effects: PotionEffect[] }
export interface DispensedPotion extends LoadedPotion { from: Vector3 }
type Slots = readonly (LoadedPotion | undefined)[];

const same = (a: LoadedPotion | undefined, b: LoadedPotion | undefined) => a === b || !!a && !!b && a.type === b.type && JSON.stringify(a.effects) === JSON.stringify(b.effects);
/**
 * The potions that a shot may have taken: those of the slots that changed. A hopper can fill the slot again in the same tick with
 * an equal potion, which leaves no trace. Then it is known only when all potions are equal.
 */
export function takenPotions(before: Slots, after: Slots): LoadedPotion[] {
  const gone = before.filter((potion, slot): potion is LoadedPotion => !!potion && !same(potion, after[slot]));
  if (gone.length) return gone;
  const held = before.filter(potion => !!potion);
  return held.length && held.every(potion => same(potion, held[0])) ? [held[0]!] : [];
}
/** Whether a place is just in front of a dispenser at `at`. */
export function inFront([x, y, z]: Position, facing: Position, place: Vector3): boolean {
  const away = [place.x - x - 0.5, place.y - y - 0.5, place.z - z - 0.5];
  return away.every((by, axis) => facing[axis] ? by * facing[axis]! > 0.3 && by * facing[axis]! < 2 : Math.abs(by) < 0.45);
}

interface Site {
  readonly dimension: string;
  readonly at: Position;
  /** The potions at the end of the last tick, while a shot is due. */
  slots?: Slots | undefined;
  since: number;
  /** It has shot or will not, and waits for its power to end. */
  spent: boolean;
  /** What went in the tick that blocks last ran. */
  taken?: {tick: number; potions: LoadedPotion[]; facing: Position} | undefined;
}

type Save = (key: string, value: string | undefined) => void;
class DispenserRegistry implements KeptValues<Site> {
  private readonly sites = new Map<string, Site>();
  private readonly save: Save;
  /** Those that may shoot soon, or have to be seen without power. */
  readonly active = new Set<Site>();
  constructor(saved: DispenserTable, stored: Iterable<string>, save: Save) {
    this.save = save;
    for (const [dimension, places] of saved) for (let i = 0; i < places.length; i += 3) this.put(containerLockKey(dimensionId(dimension), [places[i]!, places[i + 1]!, places[i + 2]!]));
    for (const key of stored) this.put(key);
  }
  private put(key: string): void {
    const [dimension, ...at] = key.split(" ");
    this.sites.set(key, {dimension: bedrockDimension(dimension!), at: at.map(Number) as Position, since: 0, spent: false});
  }
  get size(): number { return this.sites.size; }
  keys(): Iterable<string> { return this.sites.keys(); }
  values(): Iterable<Site> { return this.sites.values(); }
  get(key: string): Site | undefined { return this.sites.get(key); }
  add(key: string): void {
    if (this.sites.has(key)) return;
    this.put(key);
    this.save(prefix + key, "1");
  }
  copy(key: string): void { this.add(key); }
  drop(key: string): void {
    const site = this.sites.get(key);
    if (!site) return;
    this.sites.delete(key);
    this.active.delete(site);
    this.save(prefix + key, undefined);
  }
}

/** Undefined in worlds without potions that have effects of their own. */
let registry: DispenserRegistry | undefined;
export function setDispensers(saved: DispenserTable | undefined, save: Save): void {
  const stored = saved ? world.getDynamicPropertyIds().filter(id => id.startsWith(prefix)).map(id => id.slice(prefix.length)) : [];
  registry = saved && new DispenserRegistry(saved, stored, save);
}

const blockOf = ({dimension, at: [x, y, z]}: Site): Block | undefined => {
  const read = attempt(() => dimensionOf(dimension).getBlock({x, y, z}));
  return read.ok ? read.value : undefined;
};
function potionsIn(block: Block): Slots {
  const container = block.getComponent("minecraft:inventory")!.container!;
  return Array.from({length: container.size}, (_, slot) => {
    const stack = container.getItem(slot);
    return stack && thrownPotions.has(stack.typeId) ? {type: stack.typeId, effects: customEffects(stack)} : undefined;
  });
}
const triggered = (block: Block) => block.permutation.getState("triggered_bit") === true;

/** Find what the blocks of this tick took out. Runs before any command of the tick changes the contents. */
export function findShots(): void {
  for (const site of registry?.active ?? []) {
    if (!site.slots) continue;
    const block = blockOf(site);
    if (block?.typeId !== dispenserType) continue;
    const now = potionsIn(block), facing = directions[block.permutation.getState("facing_direction") as number]!;
    site.taken = {tick: system.currentTick, potions: takenPotions(site.slots, now), facing};
    if (now.some((potion, slot) => !same(potion, site.slots![slot]))) { site.spent = true; site.slots = undefined; }
  }
}

/** Note the contents of the dispensers that are about to shoot. Runs after the commands of the tick. */
export function watchDispensers(): void {
  if (!registry?.size) return;
  const {active} = registry, turn = system.currentTick % turns;
  let index = 0;
  for (const key of [...registry.keys()]) {
    const site = registry.get(key)!, due = index++ % turns === turn;
    if (!due && !active.has(site)) continue;
    const block = blockOf(site);
    if (!block) { site.slots = undefined; active.delete(site); continue; }
    if (block.typeId !== dispenserType) { registry.drop(key); continue; }
    if (!triggered(block)) { site.slots = undefined; site.spent = false; active.delete(site); continue; }
    if (!active.has(site)) { active.add(site); site.since = system.currentTick; }
    if (system.currentTick - site.since > patience) site.spent = true;
    site.slots = site.spent ? undefined : potionsIn(block);
  }
}

/** The potion that a dispenser shot in this tick to this place, once. `type` is unknown for a potion that broke in its first tick. */
export function dispensedPotion(dimension: string, place: Vector3, type?: string): DispensedPotion | undefined {
  for (const site of registry?.active ?? []) {
    const {taken, at} = site;
    if (taken?.tick !== system.currentTick || site.dimension !== bedrockDimension(dimension) || !inFront(at, taken.facing, place)) continue;
    const potion = taken.potions.find(found => type === undefined || found.type === type);
    if (!potion) continue;
    site.taken = undefined;
    site.spent = true;
    site.slots = undefined;
    const [x, y, z] = at.map((n, axis) => n + 0.5 + mouth * taken.facing[axis]!) as Position;
    return {...potion, from: {x, y, z}};
  }
}

const keyOf = (dimension: string, {x, y, z}: Vector3) => containerLockKey(dimensionId(dimension), [x, y, z]);
/** A block that may be a new dispenser. */
export function noticeDispenser(block: Block | undefined): void {
  if (registry && block?.typeId === dispenserType) registry.add(keyOf(block.dimension.id, block.location));
}

/** Learn of the dispensers that a delegated command places. Call the result after a command that wrote something. */
export function trackDispensers(dimension: string, origin: Position | undefined, command: string): (() => void) | undefined {
  if (!registry) return;
  const kept = registry, copied = followWrite(kept, dimension, origin, command);
  const places = /dispenser|structure load /.test(command) && !command.startsWith("clone ");
  if (!places) return copied;
  return () => {
    copied?.();
    for (const {from, to} of writtenBounds(origin, command) ?? []) {
      const [min, max] = [Math.min, Math.max].map(pick => ({x: pick(from[0], to[0]), y: pick(from[1], to[1]), z: pick(from[2], to[2])})) as [Vector3, Vector3];
      attempt(() => {
        for (const at of dimensionOf(bedrockDimension(dimension)).getBlocks(new BlockVolume(min, max), {includeTypes: [dispenserType]}, true).getBlockLocationIterator()) kept.add(keyOf(dimension, at));
      });
    }
  };
}

export function registerDispensers(): void {
  const notice = ({block}: {block: Block}) => { if (block.isValid) noticeDispenser(block); };
  world.afterEvents.playerPlaceBlock.subscribe(notice);
  // One that Bedrock generated with the terrain.
  world.afterEvents.playerInteractWithBlock.subscribe(notice);
}
