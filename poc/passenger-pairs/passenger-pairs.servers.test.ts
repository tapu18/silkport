// #2050. Which stand-ins and shulkers Bedrock carries on armor stands, mobs and other stand-ins, and where Java has them.
// JE2BE_RECORD=1 rewrites results.*.json. RIDE_RAW=<file prefix> keeps every place that was read.
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";
import { runBedrock } from "./bedrock.ts";
import { runJava } from "./java.ts";
import { summarizeBedrock, summarizeHeld, summarizeJava } from "./summary.ts";

function check(edition: string, rows: object): void {
  const file = new URL(`./results.${edition}.json`, import.meta.url);
  if (process.env.JE2BE_RECORD === "1") writeFileSync(file, "{\n" + Object.entries(rows).map(([key, value]) => ` ${JSON.stringify(key)}: ${JSON.stringify(value)}`).join(",\n") + "\n}\n");
  expect(rows).toEqual(JSON.parse(readFileSync(file, "utf8")));
}

it("has Java's places of the riders", async () => check("java", summarizeJava(await runJava())), 180_000);

it("rides in Bedrock with the definitions of the product, and is put back by a script", async () => {
  const {pairs, held} = await runBedrock("product");
  check("product", {...summarizeBedrock(pairs), ...summarizeHeld(held)});
  for (const [name, {travel}] of Object.entries(held)) expect(travel, name).toBeGreaterThan(0.1);
}, 180_000);

it("rides in Bedrock with seats for these riders", async () => {
  const {pairs} = await runBedrock("seats");
  // In one of the first six runs this shulker was off the bat at some moment, for a reason that was not found. So it is not an expectation.
  const {"bat < shulker": _, ...rows} = summarizeBedrock(pairs);
  check("seats", rows);
}, 180_000);
