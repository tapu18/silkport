// 版別の実行（JE2BE_JAVA_VERSION）で、シナリオのゲームルールの名前を 1.21.11 より前の名前に直す（#2237）。
// シナリオは今の名前で書くので、直さないと、モブの湧きを止めるだけの行で 100 本余りが旧版では始まらない。
// 値の意味が同じものだけを載せる。真偽が逆になったもの（raids など）と、旧版にないもの（locator_bar）は直さず失敗させる。
import type { Scenario } from "./types.ts";

const LEGACY: Record<string, string> = {
  advance_time: "doDaylightCycle",
  block_drops: "doTileDrops",
  fall_damage: "fallDamage",
  keep_inventory: "keepInventory",
  max_block_modifications: "commandModificationBlockLimit",
  max_entity_cramming: "maxEntityCramming",
  mob_drops: "doMobLoot",
  natural_health_regeneration: "naturalRegeneration",
  random_tick_speed: "randomTickSpeed",
  respawn_radius: "spawnRadius",
  show_advancement_messages: "announceAdvancements",
  spawn_mobs: "doMobSpawning",
  spawn_wandering_traders: "doTraderSpawning",
  spread_vines: "doVinesSpread",
};

const beforeRename = (version: string): boolean => {
  const [major = 0, minor = 0, patch = 0] = version.split(".").map(Number);
  return major === 1 && (minor < 21 || (minor === 21 && patch < 11));
};

export function withLegacyGameRules<T extends Scenario>(s: T, version: string): T {
  if (!beforeRename(version)) return s;
  return JSON.parse(JSON.stringify(s).replace(/\bgamerule (?:minecraft:)?([a-z_]+)\b/g,
    (text, name: string) => Object.hasOwn(LEGACY, name) ? `gamerule ${LEGACY[name]}` : text)) as T;
}
