import { beforeEach, expect, it, vi } from "vitest";

type Listener = (event: any) => void;
const fake = vi.hoisted(() => ({on: {} as Record<string, (event: any) => void>, tick: 10}));
vi.mock("@minecraft/server", () => {
  const signals = (phase: string) => new Proxy({}, {get: (_, name) => ({subscribe: (listener: Listener) => { fake.on[`${phase}.${String(name)}`] = listener; }})});
  return {system: {get currentTick() { return fake.tick; }}, world: {beforeEvents: signals("before"), afterEvents: signals("after")},
    EquipmentSlot: {}, EntityDamageCause: {entityAttack: "entityAttack", maceSmash: "maceSmash", selfDestruct: "selfDestruct"}};
});
const {countCommandHit, resistedByCommand, trackDamageStatistics} = await import("./damage-statistics.ts");

const scored: string[] = [], effects: Record<string, {amplifier: number}> = {};
const score = (holder: string, [criterion]: readonly string[], amount: number) => { scored.push(`${holder} ${criterion!.split(".").at(-1)} ${amount}`); };
let listens = true;
trackDamageStatistics(() => listens, score);
const being = (name: string, typeId = "minecraft:player"): any => ({id: name, name, typeId, isValid: true, getEffect: (id: string) => effects[id], getComponent: () => undefined});
const A = being("A"), B = being("B"), cow = being("cow", "minecraft:cow");
const before = (hurtEntity: any, damage: number, cause = "magic", damagingEntity?: any) => {
  const event = {hurtEntity, damage, cancel: false, damageSource: {cause, damagingEntity}};
  fake.on["before.entityHurt"]!(event);
  return () => fake.on["after.entityHurt"]!(event);
};
const health = (entity: any, oldValue: number, newValue: number) => fake.on["after.entityHealthChanged"]!({entity, oldValue, newValue});
const taken = () => scored.splice(0);
beforeEach(() => { fake.tick += 10; listens = true; scored.length = 0; for (const id in effects) delete effects[id]; });

it("pairs each hit of a tick with its own change of health (#2182)", () => {
  effects.absorption = {amplifier: 0};
  const hits = [before(A, 3), before(cow, 2), before(A, 5)];
  for (const report of hits) report();
  health(A, 20, 20);
  health(cow, 10, 8);
  health(A, 20, 16);
  expect(taken()).toEqual(["A damage_absorbed 30", "A damage_absorbed 10", "A damage_taken 40"]);
});

it("ignores health that is set, a cancelled hit and a kill (#2182)", () => {
  const first = before(A, 2);
  before(A, 4); // cancelled by a later listener: no after event
  first();
  health(A, 20, 10);
  health(A, 10, 8);
  health(A, 8, 1);
  expect(taken()).toEqual(["A damage_taken 20"]);
  before(A, 20, "selfDestruct")();
  health(A, 20, 0);
  listens = false;
  before(A, 2)();
  health(A, 20, 18);
  expect(taken()).toEqual([]);
});

it("counts an attack as dealt, but not other damage by the same player (#2182)", () => {
  effects.resistance = {amplifier: 1};
  const attack = before(cow, 0.6, "entityAttack", B);
  fake.on["after.entityHitEntity"]!({damagingEntity: B, hitEntity: cow});
  attack();
  before(cow, 0.6, "entityAttack", B)();
  health(cow, 0.5, -0.1);
  health(cow, 10, 9.4);
  expect(taken()).toEqual(["B damage_dealt_resisted 4", "B damage_dealt 5", "B damage_dealt_resisted 4"]);
});

it("counts a command's hit at once and only once, unless absorption hides what a fatal one took (#2182)", () => {
  const source = {cause: "magic"} as any;
  effects.resistance = {amplifier: 4};
  const report = before(A, 0);
  resistedByCommand(A, 7);
  countCommandHit(A, source, {lost: 0, fatal: false}, score);
  expect(taken()).toEqual(["A damage_resisted 70"]);
  report();
  health(A, 20, 20);
  expect(taken()).toEqual([]);
  delete effects.resistance;
  effects.absorption = {amplifier: 0};
  const fatal = before(A, 100);
  countCommandHit(A, source, {lost: 20, fatal: true}, score);
  expect(taken()).toEqual([]);
  fatal();
  health(A, 20, -76);
  expect(taken()).toEqual(["A damage_absorbed 40", "A damage_taken 960"]);
  // Bedrock reports nothing of what void damage does to a creative player.
  countCommandHit(B, source, {lost: 5, fatal: false, unseen: true}, score);
  expect(taken()).toEqual(["B damage_taken 50"]);
});
