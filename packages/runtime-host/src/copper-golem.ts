import { system, world, type Entity } from "@minecraft/server";
import { golemWeathers, type GolemOxidation, type GolemWeather } from "@je2be/core/host";

// `weather_state` of copper golems (#1179, docs/findings/04-Script-API/1136-copper-golem.md). `NoAI` is in no-ai.ts.

export const isCopperGolem = (entity: Entity): boolean => entity.typeId === "minecraft:copper_golem";

const oxidationProperty = "minecraft:oxidation_level";
const bedrockLevel: Record<GolemWeather, string> = {unaffected: "unoxidized", exposed: "exposed", weathered: "weathered", oxidized: "oxidized"};

/** Bedrock returns the previous value of a property until the tick after the write; Java reads its own write at once. */
const pendingWeather = new Map<string, {tick: number; state: GolemWeather; waxed: boolean}>();
const pendingTicks = 2;

function pendingOf(entity: Entity) {
  const pending = pendingWeather.get(entity.id);
  return pending && system.currentTick - pending.tick < pendingTicks ? pending : undefined;
}

export function golemWeather(entity: Entity): GolemWeather {
  const pending = pendingOf(entity);
  if (pending) return pending.state;
  const level = entity.getProperty(oxidationProperty);
  return golemWeathers.find(state => bedrockLevel[state] === level) ?? "unaffected";
}

export function writeGolemWeather(entity: Entity, state: GolemWeather): void {
  if (!isCopperGolem(entity)) return; // Java accepts and ignores the field on other entities.
  const before = golemWeather(entity);
  if (before === state) return;
  const waxed = pendingOf(entity)?.waxed ?? entity.getProperty("minecraft:is_waxed") === true;
  entity.setProperty(oxidationProperty, bedrockLevel[state]);
  // Only these events start and stop the change into a statue. Neither game turns a waxed golem into one.
  if (!waxed) {
    if (state === "oxidized") entity.triggerEvent("minecraft:maximum_oxidation");
    else if (before === "oxidized") entity.triggerEvent("minecraft:restart_oxidation_timer");
  }
  pendingWeather.set(entity.id, {tick: system.currentTick, state, waxed});
}

/**
 * The event to spawn a waxed golem with (#1188). The usual one starts the timer to the next stage, and it does so after
 * the events that a script triggers in the tick of the spawn: `wax_on` would not stop the timer.
 */
export const golemSpawnEvent = (golem: GolemOxidation | undefined): string | undefined => golem?.waxed && "minecraft:wax_on";

/** The oxidation of a golem that has just been spawned with its {@link golemSpawnEvent}. */
export function startGolemOxidation(entity: Entity, {weather, waxed}: GolemOxidation): void {
  if (waxed) pendingWeather.set(entity.id, {tick: system.currentTick, state: "unaffected", waxed});
  if (weather) writeGolemWeather(entity, weather);
}

export function trackCopperGolems(): void {
  world.afterEvents.entityRemove.subscribe(({removedEntityId}) => { pendingWeather.delete(removedEntityId); });
}
