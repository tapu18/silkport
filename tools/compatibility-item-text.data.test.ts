import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { paths } from "../packages/bridge/src/paths.ts";
import { rowKey, type Row, type Verdict } from "./compatibility-inventory.ts";
import { itemTextVerdicts } from "./compatibility-item-text.ts";
import { detailsContext } from "./compatibility-details.ts";
import { applyVerdicts } from "./compatibility-verdicts.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const families = ["component", "click", "hover"] as const;
const ledger = readFileSync(join(root, "docs/compatibility.jsonl"), "utf8").trim().split("\n").map(line => JSON.parse(line) as Row)
  .filter(row => (families as readonly string[]).includes(row.family));
const ids = (family: typeof families[number]) => ledger.filter(row => row.family === family).map(row => row.id);
const page = readFileSync(join(root, "docs/compatibility/items-and-text.md"), "utf8");
/** Rows of a generated table as cells. */
const table = (id: string) => page.split(`<!-- generated:${id} -->`)[1]!.split("<!-- /generated -->")[0]!.trim().split("\n").slice(2)
  .map(line => line.slice(2, -2).split(" | "));

// The ledger once called finished components uninvestigated while the tables showed them as supported (#2027).
it("has a method in the ledger for exactly the components, clicks and hovers the tables show as ○ or △", () => {
  const supported = new Set<string>(), shown = (cells: string[]) => cells.some(cell => cell === "○" || cell === "△");
  for (const [name, give, tested] of table("item-components")) if (shown([give!, tested!])) supported.add(`component:minecraft:${name!.replaceAll("`", "")}`);
  for (const [name, tellraw, sign] of table("click-actions")) if (shown([tellraw!, sign!])) supported.add(`click:${/`(\w+)`/.exec(name!)![1]}`);
  const hover = table("text-parts").find(([name]) => name === "`hover_event`")!;
  if (shown(hover.slice(1, 3))) for (const id of ids("hover")) supported.add(`hover:${id}`);
  // `count` is a condition without a component of its own.
  supported.delete("component:minecraft:count");
  expect(ledger.filter(row => row.method !== "uninvestigated").map(row => rowKey(row.family, row.id)).sort()).toEqual([...supported].sort());
});

const required = process.env.JE2BE_REQUIRE_TEST_DATA === "1";
it.skipIf(!required && !existsSync(paths.mappings))("keeps the component, click and hover rows of the ledger current", () => {
  const { context, java, bedrock } = detailsContext();
  const verdicts = itemTextVerdicts({ root, context, versions: { java: java.version, bedrock }, components: ids("component"), clicks: ids("click"), hovers: ids("hover") });
  const rows = new Map(families.flatMap(family => [...verdicts[family]].map(([id, verdict]): [string, Row] => [rowKey(family, id), { family, id, javaSource: "", frequency: null, ...verdict }])));
  applyVerdicts(rows, join(root, "docs/compatibility-verdicts.jsonl"));
  // The source and scope also change with every new scenario and server version, so only a regeneration updates them.
  const compared = ({ method, implementation, loss, issue, evidence: { confidence } }: Verdict) => ({ method, implementation, loss, issue, confidence });
  expect(Object.fromEntries(ledger.map(row => [rowKey(row.family, row.id), compared(row)])), "Run npm run ledger:compatibility (docs/compatibility-ledger.md) and commit the result")
    .toEqual(Object.fromEntries([...rows].map(([key, row]) => [key, compared(row)])));
}, 60_000);
