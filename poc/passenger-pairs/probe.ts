import { system, world, type Entity, type Vector3 } from "@minecraft/server";
import { cellCommands, pairs, phases, standIns, start, type Pair, type Vec } from "./layout.ts";
import type { HeldPair, Look, Row } from "./bedrock.ts";

declare const HELD: HeldPair[];
const dim = () => world.getDimension("overworld");
const typeId = (type: string) => type === "villager" ? "minecraft:villager_v2" : ["armor_stand", "shulker", "pig", "zombie", "bat", "cod", "minecart"].includes(type) ? `minecraft:${type}` : `je2be:${type}`;
const round = (n: number) => Number(n.toFixed(3)) + 0;
const minus = (a: Vector3, b: Vector3): Vec => [round(a.x - b.x), round(a.y - b.y), round(a.z - b.z)];
const apart = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
/** Reading the vehicle throws in some moments after it is gone. */
function vehicleOf(rider: Entity): string | undefined {
  const riding = rider.getComponent("minecraft:riding");
  try { return riding?.entityRidingOn.id; } catch { return "unreadable"; }
}

function spawn(type: string, at: Vector3, tag: string): Entity {
  for (;;) {
    const entity = dim().spawnEntity(typeId(type) as "minecraft:pig", at);
    // Some pigs, zombies and villagers spawn as babies, whose seat is elsewhere.
    if (entity.getComponent("minecraft:is_baby")) { entity.remove(); continue; }
    entity.addTag(tag);
    return entity;
  }
}

class Actor {
  readonly pair: Pair;
  readonly n: number;
  vehicle: Entity;
  riders: Entity[];
  added: (boolean | string)[] = [];
  /** Kept for the time after the vehicle is gone. */
  last: Vector3;
  constructor(pair: Pair, n: number, found?: {vehicle: Entity; riders: Entity[]}) {
    this.pair = pair;
    this.n = n;
    this.vehicle = found?.vehicle ?? spawn(pair.vehicle, start(n), `v${n}`);
    this.riders = found?.riders ?? pair.riders.map((type, k) => spawn(type, start(n), `r${n}_${k}`));
    this.last = this.vehicle.location;
    // A minecart pulls in any mob that touches it, also a shulker that teleported from another cell (#2175). So its seat is taken at once.
    if (!found && pair.vehicle === "minecart") this.mount();
  }
  below(k: number): Entity { return this.pair.stack && k ? this.riders[k - 1]! : this.vehicle; }
  mount() {
    this.added = this.riders.map((rider, k) => {
      const seat = this.below(k).getComponent("minecraft:rideable");
      if (!seat) return "no seat";
      try { return seat.addRider(rider); } catch (error) { return String(error); }
    });
  }
  look(): Look[] {
    if (this.vehicle.isValid) this.last = this.vehicle.location;
    return this.riders.map((rider, k) => {
      if (!rider.isValid) return null;
      const below = this.below(k), on = vehicleOf(rider);
      return {at: minus(rider.location, below.isValid ? below.location : this.last), yaw: round(rider.getRotation().y), on: on === "unreadable" ? on : on !== undefined && on === below.id};
    });
  }
}

const out = (row: Row) => console.warn("RIDE " + JSON.stringify(row));

/** The mobs may stand still by themselves. Now and then a small push to one side and back makes sure that vehicles move. */
function push(vehicle: Entity, t: number) {
  if (t % 25 === 5 && vehicle.isValid && vehicle.getComponent("minecraft:health")) vehicle.applyImpulse({x: t % 50 === 5 ? 0.2 : -0.2, y: 0.1, z: 0});
}

/** Every tick, how far the riders are from where they rest on the vehicle: read as the scripts of the tick begin. */
async function watch(actors: Actor[], ticks: number): Promise<{drift: number[]; travel: number}[]> {
  const seen = actors.map(({riders}) => ({drift: riders.map(() => 0), travel: 0}));
  const rest = actors.map(actor => actor.look().map(look => look?.at)), before = actors.map(({vehicle}) => vehicle.location);
  for (let t = 0; t < ticks; t++) {
    for (const {vehicle, pair} of actors) if (!standIns.includes(pair.vehicle)) push(vehicle, t);
    await system.waitTicks(1);
    actors.forEach((actor, i) => {
      if (actor.vehicle.isValid) { seen[i]!.travel += apart(minus(actor.vehicle.location, before[i]!), [0, 0, 0]); before[i] = actor.vehicle.location; }
      actor.look().forEach((look, k) => { if (look && rest[i]![k]) seen[i]!.drift[k] = Math.max(seen[i]!.drift[k]!, apart(look.at, rest[i]![k]!)); });
    });
  }
  return seen.map(({drift, travel}) => ({drift: drift.map(round), travel: round(travel)}));
}

/**
 * Riders that no seat holds. `every tick`: the script puts the rider back on the vehicle at the start of every tick.
 * `seat entity`: it puts back an invisible entity with a seat, and the rider rides that.
 */
class Held {
  readonly pair: HeldPair;
  readonly vehicle: Entity;
  readonly rider: Entity;
  readonly seat?: Entity;
  before = 0; after = 0; travel = 0; seated = true;
  last: Vector3;
  constructor(pair: HeldPair, n: number) {
    this.pair = pair;
    this.vehicle = spawn(pair.vehicle, start(n), `held${n}`);
    this.rider = spawn(pair.rider, start(n), `held${n}`);
    if (pair.how === "seat entity") {
      this.seat = spawn("text_display", start(n), `held${n}`);
      this.seat.getComponent("minecraft:rideable")!.addRider(this.rider);
    }
    this.last = this.vehicle.location;
  }
  place(): Vector3 { const {x, y, z} = this.vehicle.location; return {x, y: y + this.pair.height, z}; }
  tick(count: boolean) {
    const moved = this.seat ?? this.rider;
    if (count) {
      this.before = Math.max(this.before, apart(minus(this.rider.location, this.place()), [0, 0, 0]));
      this.travel += apart(minus(this.vehicle.location, this.last), [0, 0, 0]);
      if (this.seat) this.seated &&= vehicleOf(this.rider) === this.seat.id;
    }
    this.last = this.vehicle.location;
    moved.teleport(this.place());
    if (count) this.after = Math.max(this.after, apart(minus(this.rider.location, this.place()), [0, 0, 0]));
  }
}

async function first() {
  dim().runCommand("gamerule domobspawning false");
  dim().runCommand("gamerule mobgriefing false");
  dim().runCommand("gamerule domobloot false");
  dim().runCommand("time set midnight");
  const [floor, ...cells] = cellCommands([...pairs, ...HELD].map(({vehicle}) => vehicle));
  // `fill` takes at most 32768 blocks; it answers 0 until the chunks are loaded.
  for (const command of [floor!, ...cells]) for (let t = 0; dim().runCommand(command).successCount === 0; t++) {
    if (t === 400) throw Error("not filled: " + command);
    await system.waitTicks(1);
  }
  const actors = pairs.map((pair, n) => new Actor(pair, n)), held = HELD.map((pair, n) => new Held(pair, pairs.length + n));
  await system.waitTicks(2);
  for (const actor of actors) if (actor.pair.vehicle !== "minecart") actor.mount();
  const rows = actors.map((actor): Row => ({name: actor.n, part: "first", added: actor.added, seated: actor.look()}));
  const note = (key: "next" | "settled" | "moved" | "movedNext" | "movedLater") => actors.forEach((actor, i) => { rows[i]![key] = actor.look(); });
  await system.waitTicks(1); note("next");
  await system.waitTicks(phases.settle); note("settled");
  // The first ticks bring the riders to their places.
  let counting = -5;
  const job = system.runInterval(() => {
    if (counting >= 200) return;
    for (const one of held) { one.tick(counting >= 0); push(one.vehicle, counting); }
    counting++;
  });
  (await watch(actors, phases.watch)).forEach((seen, i) => { rows[i]!.watch = seen; });
  for (const {vehicle} of actors) vehicle.runCommand("execute at @s run tp @s ~1 ~0.5 ~ 90 0");
  note("moved");
  await system.waitTicks(1); note("movedNext");
  await system.waitTicks(phases.later); note("movedLater");
  while (counting < 200) await system.waitTicks(1);
  system.clearRun(job);
  rows.forEach(out);
  held.forEach((one, n) => out({name: n, part: "held", held: {before: round(one.before), after: round(one.after), travel: round(one.travel), ...(one.seat && {seated: one.seated})}}));
}

async function second() {
  const find = (tag: string) => dim().getEntities({tags: [tag]})[0];
  const load = () => pairs.map((pair, n) => { const vehicle = find(`v${n}`), riders = pair.riders.map((_, k) => find(`r${n}_${k}`)); return vehicle && riders.every(rider => rider) ? new Actor(pair, n, {vehicle, riders: riders as Entity[]}) : undefined; });
  let found = load();
  for (let t = 0; t < 200 && found.includes(undefined); t++) { await system.waitTicks(1); found = load(); }
  await system.waitTicks(5);
  const actors = found.filter(actor => actor !== undefined), rows = actors.map((actor): Row => ({name: actor.n, part: "second", restarted: actor.look()}));
  for (const {vehicle} of actors) vehicle.kill();
  const note = (key: "killed" | "killedNext" | "killedLater") => actors.forEach((actor, i) => { rows[i]![key] = actor.look(); });
  note("killed");
  await system.waitTicks(1); note("killedNext");
  await system.waitTicks(phases.dead); note("killedLater");
  rows.forEach(out);
}

system.afterEvents.scriptEventReceive.subscribe(({id, message}) => {
  if (id !== "probe:ride") return;
  void (message === "first" ? first() : second()).then(() => console.warn("RIDE_DONE"), error => console.warn("RIDE_ERROR " + error + error.stack));
});
