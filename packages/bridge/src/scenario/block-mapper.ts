// BE のブロックを Java の表記に戻す対応。vitest の外（tools/verify-rewrite.ts）からも使う。
import { readFileSync } from "node:fs";
import type { MappingTables } from "@je2be/core";
import { geyserBlockMapper } from "../playtest.ts";
import { rewriteResources } from "../rewrite-resources.ts";
import { minimalBlockMapper, type BedrockBlockMapper } from "./normalize.ts";

let mapper: Promise<BedrockBlockMapper> | undefined;
/** 状態を持つブロックや有効パックのブロックも比べられるように、最小の対応にないブロックは Geyser の対応表で戻す */
export const scenarioBlockMapper = (): Promise<BedrockBlockMapper> => mapper ??= rewriteResources().then(({ mappingsJson }) => {
  const geyser = geyserBlockMapper(JSON.parse(readFileSync(mappingsJson, "utf8")) as MappingTables);
  return (type, states) => minimalBlockMapper(type, states) ?? geyser(type, states);
});
