import type { NbtCompound } from "../../nbt/nbt.ts";
import { golemWeathers, type GolemWeather } from "../entity_nbt/fields.ts";
import type { InitialStateIssue } from "./initial-equipment.ts";

/** What differs from a new copper golem, which is `unaffected` and oxidizes (#1188). */
export interface GolemOxidation { weather?: Exclude<GolemWeather, "unaffected">; waxed?: true }

/** Java's `next_weather_age` of a waxed golem. -1 makes Java draw the time; any other value is the game time of the next stage. */
const waxedAge = -2, drawnAge = -1;

/** Read `weather_state` and `next_weather_age` as Java does (poc/copper-golem/initial-weather.servers.test.ts). */
export function readGolemOxidation(type: string, source: NbtCompound, saved: boolean): {golem?: GolemOxidation; issues: InitialStateIssue[]} {
  if (type !== "minecraft:copper_golem") return {issues: []}; // Java ignores both on other entities.
  const golem: GolemOxidation = {}, issues: InitialStateIssue[] = [];
  const state = source.value.get("weather_state"), next = source.value.get("next_weather_age");
  const weather = golemWeathers.find(name => state?.type === "string" && state.value === name);
  if (weather && weather !== "unaffected") golem.weather = weather;
  const age = typeof next?.value === "number" || typeof next?.value === "bigint" ? Math.floor(Number(next.value)) : drawnAge;
  if (age === waxedAge) golem.waxed = true;
  // Every saved golem that oxidizes has a time, which Java drew. Only a summon that chooses one is reported.
  else if (age !== drawnAge && !saved) issues.push({field: "next_weather_age", reason: "next_weather_age: Bedrock draws the time of the next oxidation itself", approximation: true});
  return {...(Object.keys(golem).length && {golem}), issues};
}
