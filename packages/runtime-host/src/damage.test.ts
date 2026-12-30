import { beforeEach, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({entities: new Map<string, any>(), hurt: undefined as any, difficulty: "Hard", tick: 100}));
vi.mock("@minecraft/server", () => ({
  GameMode: {Survival: "Survival", Creative: "Creative", Adventure: "Adventure", Spectator: "Spectator"},
  ItemStack: class {},
  system: {get currentTick() { return fake.tick; }},
  world: {
    getEntity: (id: string) => fake.entities.get(id), getDifficulty: () => fake.difficulty,
    beforeEvents: {entityHurt: {subscribe: (listener: unknown) => { fake.hurt = listener; }}},
    afterEvents: {entityRemove: {subscribe: () => {}}},
  },
}));
const {damageEntity, takeCommandHit, trackDamage} = await import("./damage.ts");
trackDamage();

function add(id: string, typeId: string, x = 0, components: string[] = ["minecraft:health"]) {
  const health = {currentValue: 20, setCurrentValue(value: number) { this.currentValue = value; }};
  const entity = {
    id, typeId, isValid: true, mode: "Survival", health, location: {x, y: 0, z: 0}, calls: [] as unknown[][], absorbed: false, cancel: false,
    getGameMode() { return this.mode; }, getVelocity: () => ({x: 0, y: 0, z: 0}), getDynamicProperty: () => undefined, effects: {} as Record<string, {amplifier: number}>, getEffect(name: string) { return this.effects[name]; }, hasComponent: () => false,
    getComponent: (name: string) => !components.includes(name) ? undefined : name === "minecraft:health" ? health : {},
    clearVelocity() { this.calls.push(["clear"]); }, applyImpulse() {}, applyKnockback(force: unknown) { this.calls.push(["push", force]); },
    applyDamage(damage: number, options: any) {
      this.calls.push(["hurt", damage, options.cause ?? "projectile", options.damagingEntity?.id]);
      const event = {hurtEntity: this, damage, cancel: this.cancel, damageSource: {cause: options.cause, damagingEntity: options.damagingEntity}};
      if (!this.absorbed) fake.hurt(event);
      if (!this.absorbed && !this.cancel) health.currentValue -= damage;
      return true;
    },
  };
  fake.entities.set(id, entity);
  return entity;
}
let player: ReturnType<typeof add>, mob: ReturnType<typeof add>;
beforeEach(() => {
  fake.tick += 100;
  player = add("p", "minecraft:player");
  mob = add("m", "minecraft:husk", 3);
  add("arrow", "minecraft:arrow", 3, ["minecraft:projectile"]);
});

it("adds the difficulty that Bedrock leaves out for explosions and projectiles", () => {
  damageEntity("p", {amount: 2, type: "minecraft:explosion"});
  fake.tick += 20;
  damageEntity("p", {amount: 2, type: "minecraft:explosion", direct: "m", causing: "m"});
  fake.tick += 20;
  damageEntity("p", {amount: 2, type: "minecraft:arrow", direct: "arrow", causing: "m"});
  expect(player.calls.filter(([name]) => name === "hurt")).toEqual([
    ["hurt", 3, "entityExplosion", undefined], ["hurt", 2, "entityExplosion", "m"], ["hurt", 3, "projectile", "m"]]);
});

it("fails when the cooldown absorbs the damage or another listener cancels it, although applyDamage returns true", () => {
  mob.absorbed = true;
  expect(damageEntity("m", {amount: 1, type: "minecraft:magic"})).toMatchObject({success: false});
  mob.absorbed = false;
  mob.cancel = true;
  expect(damageEntity("m", {amount: 1, type: "minecraft:magic"})).toMatchObject({success: false});
});

it("pushes only for types that knock back, from the position or the entity that hit", () => {
  damageEntity("p", {amount: 1, type: "minecraft:generic", direct: "m", causing: "m"});
  expect(player.calls.slice(1)).toEqual([["clear"]]);
  fake.tick += 20; player.calls.length = 0;
  damageEntity("p", {amount: 1, type: "minecraft:mob_attack", direct: "m", causing: "m"});
  expect(player.calls).toHaveLength(1);
  fake.tick += 20; player.calls.length = 0;
  damageEntity("p", {amount: 1, type: "minecraft:mob_attack", from: [-5, 0, 0]});
  expect(player.calls.slice(1)).toEqual([["push", {x: 0.8, z: 0}]]);
});

it("lets the void reach creative players and keeps their cooldown", () => {
  player.mode = "Creative";
  expect(damageEntity("p", {amount: 3, type: "minecraft:magic"})).toMatchObject({success: false});
  expect(damageEntity("p", {amount: 3, type: "minecraft:out_of_world"})).toMatchObject({success: true});
  expect(damageEntity("p", {amount: 3, type: "minecraft:out_of_world"})).toMatchObject({success: false});
  expect(damageEntity("p", {amount: 4, type: "minecraft:generic_kill"})).toMatchObject({success: true});
  expect(player.health.currentValue).toBe(16);
});

it("hurts in full within the cooldown for types that ignore it, and counts later hits itself (#1207)", () => {
  const definition = {cause: "flyIntoWall", neverScales: true, bypassesCooldown: true} as const;
  const amounts = () => mob.calls.splice(0).map(([, amount, cause]) => [amount, cause]);
  damageEntity("m", {amount: 5, type: "minecraft:magic"});
  expect(damageEntity("m", {amount: 2, type: "t:cut", definition})).toMatchObject({success: true});
  expect(amounts()).toEqual([[5, "magic"], [2, "override"]]);
  // Java's last hit is now 2, and Bedrock's is 7.
  expect(damageEntity("m", {amount: 4, type: "minecraft:magic"})).toMatchObject({success: true});
  expect(damageEntity("m", {amount: 4, type: "minecraft:magic"})).toMatchObject({success: false});
  expect(amounts()).toEqual([[2, "override"]]);
  // `override` ignores armor (2 on a husk), resistance and fire resistance.
  mob.effects = {resistance: {amplifier: 1}};
  damageEntity("m", {amount: 5, type: "t:cut", definition: {...definition, cause: "entityAttack"}});
  expect(amounts()[0]![0]).toBeCloseTo(5 * 0.984 * 0.6, 6);
  mob.effects = {fire_resistance: {amplifier: 0}};
  expect(damageEntity("m", {amount: 5, type: "t:cut", definition: {...definition, cause: "fire"}})).toMatchObject({success: false});
});

it("undoes Bedrock's difficulty for types that never scale, and gives the hit to the advancements (#1207)", () => {
  const definition = {cause: "entityAttack", neverScales: true} as const;
  damageEntity("p", {amount: 6, type: "t:cut", definition, direct: "m", causing: "m"});
  expect(player.calls[0]).toEqual(["hurt", 4, "entityAttack", "m"]);
  expect(takeCommandHit()).toMatchObject({type: "t:cut", dealt: 6});
  expect(takeCommandHit()).toBeUndefined();
  fake.tick += 20;
  player.mode = "Creative";
  damageEntity("p", {amount: 3, type: "minecraft:out_of_world"});
  expect(takeCommandHit()).toMatchObject({type: "minecraft:out_of_world", dealt: 3, unseen: true});
});
