// #2202: 対応表のブロック ID を 1 つずつコマンドに書き、構文エラーになるものを調べる。`scriptevent probe:ids go` を受けて IDS を1行ずつ出す。
import { BlockPermutation, system, world } from "@minecraft/server";

declare const TARGETS: {id: string; states: string}[];
const print = (row: object) => console.log(`IDS ${JSON.stringify(row)}`);
const at = "8 100 8", near = "9 100 8";
/** The state part is the one that the converter writes for the first row of the table. */
const forms: Record<string, (id: string, states: string) => string> = {
  setblock: id => `setblock ${at} ${id}`,
  setblockStates: (id, states) => `setblock ${at} ${id}${states}`,
  fill: id => `fill ${at} ${at} ${id}`,
  fillStates: (id, states) => `fill ${at} ${at} ${id}${states}`,
  fillReplace: id => `fill ${at} ${at} stone replace ${id}`,
  ifBlock: id => `execute if block ${at} ${id}`,
  cloneFiltered: id => `clone ${at} ${at} ${near} filtered normal ${id}`,
};

async function run(): Promise<void> {
  const dim = world.getDimension("overworld"), rejected: Record<string, string[]> = {}, errors: Record<string, string> = {};
  const unresolved: string[] = [], notPlaced: string[] = [];
  for (const name of Object.keys(forms)) rejected[name] = [];
  for (const [i, {id, states}] of TARGETS.entries()) {
    for (const [name, form] of Object.entries(forms)) {
      dim.runCommand(`setblock ${at} air`);
      // Commands that parse but change nothing return 0. Only a syntax error throws.
      try { dim.runCommand(form(id, states)); } catch (error) { rejected[name]!.push(id); errors[name] ??= String(error); }
      if (name === "setblock" && id !== "minecraft:air" && dim.getBlock({x: 8, y: 100, z: 8})!.typeId !== id) notPlaced.push(id);
    }
    try { BlockPermutation.resolve(id); } catch { unresolved.push(id); }
    if (i % 50 === 49) await system.waitTicks(1);
  }
  dim.runCommand(`setblock ${at} air`);
  print({name: "total", ids: TARGETS.length});
  for (const [form, ids] of Object.entries(rejected)) print({name: "rejected", form, ids: ids.sort(), firstError: errors[form] ?? null});
  print({name: "unresolved", ids: unresolved.sort()});
  print({name: "notPlaced", ids: notPlaced.sort()});
}

system.afterEvents.scriptEventReceive.subscribe(async ({id}) => {
  if (id !== "probe:ids") return;
  try { await run(); } catch (error) { print({name: "error", error: String(error)}); }
  print({name: "end"});
});
