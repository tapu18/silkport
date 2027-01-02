import { gameRuleByJavaName } from "@je2be/core";
import { expect, it } from "vitest";
import { withLegacyGameRules } from "./legacy-game-rules.ts";
import type { Scenario } from "./types.ts";

const scenario = (...setup: string[]): Scenario => ({ description: "", setup, actions: [], observe: {} });

it("names the game rules as Java before 1.21.11 does (#2237)", () => {
  const s = scenario("gamerule spawn_mobs false", "execute run gamerule minecraft:advance_time", "gamerule raids false", "gamerule locator_bar false", "gamerule pvp false");
  expect(withLegacyGameRules(s, "1.20.4").setup).toEqual([
    "gamerule doMobSpawning false", "execute run gamerule doDaylightCycle", "gamerule raids false", "gamerule locator_bar false", "gamerule pvp false",
  ]);
  for (const version of ["1.21.11", "26.2"]) expect(withLegacyGameRules(s, version)).toBe(s);
});

it("agrees with the converter's names", () => {
  for (const id of ["advance_time", "block_drops", "fall_damage", "keep_inventory", "max_block_modifications", "max_entity_cramming", "mob_drops",
    "natural_health_regeneration", "random_tick_speed", "respawn_radius", "show_advancement_messages", "spawn_mobs", "spawn_wandering_traders", "spread_vines"]) {
    const legacy = withLegacyGameRules(scenario(`gamerule ${id}`), "1.20.4").setup[0]!.split(" ")[1]!;
    expect(gameRuleByJavaName(legacy)?.id).toBe(id);
  }
});
