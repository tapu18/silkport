import { expect, it } from "vitest";
import { serializeCommandIR, deserializeCommandIR } from "../../command/ir-codec.ts";
import { toCommandIR, type ParsedNode } from "../../command/parser.ts";
import { evaluatesInRuntime, executeCommand, RuntimeState } from "../../runtime/command.ts";
import type { ExecutionHost } from "../../runtime/context.ts";
import { gameRuleRuntime } from "./command.ts";
import { rewriteGameRule } from "./rewrite.ts";

function parse(name: string, value?: boolean | number, grammarVersion = "26.3") {
  const source = `gamerule ${name}${value === undefined ? "" : ` ${value}`}`;
  const end = 9 + name.length;
  const nodes: ParsedNode[] = [{ kind: "literal", name: "gamerule", start: 0, end: 8 }, { kind: "literal", name, start: 9, end }];
  if (value !== undefined) nodes.push({ kind: "argument", name: "value", start: end + 1, end: source.length,
    ...(typeof value === "boolean" ? { parser: "brigadier:bool", value: { kind: "bool", value } } : { parser: "brigadier:integer", value: { kind: "number", value } }) });
  const decoded = deserializeCommandIR(serializeCommandIR({ grammarVersion, textFormat: "snbt", ir: toCommandIR(source, nodes) }));
  if (!decoded.ok) throw new Error("invalid IR");
  return decoded.document.ir;
}

function setup() {
  const rules: Record<string, boolean | number> = { keepInventory: false, spawnRadius: 5 };
  const host = { entities: () => [], gameRule: (name: string) => rules[name], runNative: (command: { nodes: ParsedNode[] }) => {
    rules.keepInventory = (command.nodes[1]!.value as { value: boolean }).value;
    return { success: true, result: 1 };
  } } as unknown as ExecutionHost;
  const state = new RuntimeState(host);
  return { rules, run: (...args: Parameters<typeof parse>) => executeCommand(state, parse(...args)) };
}

it("answers queries with the BE value", () => {
  const { run } = setup();
  expect(run("keep_inventory")).toEqual({ success: true, result: 0 });
  expect(run("minecraft:respawn_radius")).toEqual({ success: true, result: 5 });
  // Neither the Script API nor a BE command can read these.
  for (const name of ["locator_bar", "spread_vines"]) expect(evaluatesInRuntime(parse(name)), name).toBe(false);
});

it("returns Java's result for a delegated setting, and fails an unchanged one since 26.3", () => {
  const { run, rules } = setup();
  expect(run("keep_inventory", true)).toEqual({ success: true, result: 1 });
  expect(rules.keepInventory).toBe(true);
  expect(run("keep_inventory", true)).toMatchObject({ success: false });
  expect(run("keep_inventory", true, "26.2")).toEqual({ success: true, result: 1 });
  expect(run("keep_inventory", false)).toEqual({ success: true, result: 0 });
});

it("accepts settings without a BE rule only when they do not affect progress", () => {
  const { run } = setup();
  expect(run("spread_vines", false)).toEqual({ success: true, result: 0 });
  expect(run("max_entity_cramming", 64)).toEqual({ success: true, result: 64 });
  for (const name of ["spawner_blocks_work", "max_minecart_speed", "spawn_monsters"]) expect(evaluatesInRuntime(parse(name, false)), name).toBe(false);
});

it("keeps the block limit, which BE lacks, for the runtime's fills (#1016)", () => {
  const rules: Record<string, number> = { max_block_modifications: 32768 };
  const state = new RuntimeState({ entities: () => [], gameRule: (name: string) => rules[name], keepGameRule: (name: string, value: number) => { rules[name] = value; } } as unknown as ExecutionHost);
  const run = (...args: Parameters<typeof parse>) => executeCommand(state, parse(...args));
  for (const name of ["max_block_modifications", "minecraft:max_block_modifications"]) expect(run(name)).toEqual({ success: true, result: 32768 });
  expect(run("max_block_modifications", 100)).toEqual({ success: true, result: 100 });
  expect(run("max_block_modifications", 100)).toMatchObject({ success: false });
  expect(run("commandModificationBlockLimit", 100, "1.21.4")).toEqual({ success: true, result: 100 });
  expect(rules).toEqual({ max_block_modifications: 100 });
});

it("keeps the limits of commands and branches (#2238)", () => {
  const rules: Record<string, number> = { max_command_sequence_length: 65536, max_command_forks: 65536 };
  const state = new RuntimeState({ entities: () => [], gameRule: (name: string) => rules[name], keepGameRule: (name: string, value: number) => { rules[name] = value; } } as unknown as ExecutionHost);
  const run = (...args: Parameters<typeof parse>) => executeCommand(state, parse(...args));
  for (const [id, legacy] of [["max_command_sequence_length", "maxCommandChainLength"], ["max_command_forks", "maxCommandForkCount"]] as const) {
    expect(run(legacy, 1048576, "1.20.4")).toEqual({ success: true, result: 1048576 });
    expect(run(id)).toEqual({ success: true, result: 1048576 });
    const warnings = (value: number) => gameRuleRuntime.assess({ status: "parsed", ir: parse(id, value) }).warnings;
    expect([warnings(1048576), warnings(65536), warnings(10)]).toEqual([[], [], [expect.stringContaining("この上限が効かない")]]);
  }
});

it("keeps whether portals lead to the Nether (#2063)", () => {
  const rules: Record<string, number> = { allow_entering_nether_using_portals: 1 };
  const state = new RuntimeState({ entities: () => [], gameRule: (name: string) => rules[name], keepGameRule: (name: string, value: number) => { rules[name] = value; } } as unknown as ExecutionHost);
  const run = (...args: Parameters<typeof parse>) => executeCommand(state, parse(...args));
  const name = "allow_entering_nether_using_portals";
  expect(run(name, false)).toEqual({ success: true, result: 0 });
  expect(rules[name]).toBe(0);
  expect(run(name, false)).toMatchObject({ success: false });
  expect(run(`minecraft:${name}`)).toEqual({ success: true, result: 0 });
  expect(run("allowEnteringNetherUsingPortals", true, "1.21.10")).toEqual({ success: true, result: 1 });
  const warnings = (value: boolean) => gameRuleRuntime.assess({ status: "parsed", ir: parse(name, value) }).warnings;
  expect(warnings(false)).toEqual([expect.stringContaining("元の位置へ戻す")]);
  expect(warnings(true)).toEqual([]);
});

/** The BE command, or the reported difference. */
function rewrite(name: string, value?: number | boolean): string {
  const ir = parse(name, value);
  let command = ir.source;
  let message: string | undefined;
  // Edits go from the end of the line to its start, so earlier positions stay valid.
  const edits: [number, number, string][] = [];
  rewriteGameRule(ir.command!.nodes, { kind: "literal", name: "gamerule", start: 0, end: 8 }, { replace: (...edit) => { edits.push(edit); }, unsupported: text => { message = text; } });
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0])) command = command.slice(0, start) + text + command.slice(end);
  return message ?? command;
}

it("rewrites the fire spread radius to doFireTick only for off and the default", () => {
  for (const name of ["fire_spread_radius_around_player", "minecraft:fire_spread_radius_around_player"]) {
    expect(rewrite(name, 0)).toBe("gamerule doFireTick false");
    expect(rewrite(name, 128)).toBe("gamerule doFireTick true");
    for (const value of [undefined, -1, 1, 127, 129]) {
      expect(rewrite(name, value), String(value)).toContain("延焼距離に対応する設定が BE にない");
      expect(evaluatesInRuntime(parse(name, value)), String(value)).toBe(false);
    }
  }
});

it("returns Java's radius after BE accepts doFireTick, and fails an unchanged one since 26.3", () => {
  const host = { entities: () => [], gameRule: (name: string) => name === "doFireTick" ? true : undefined, runNative: () => ({ success: true, result: 1 }) } as unknown as ExecutionHost;
  const run = (value: number, version?: string) => executeCommand(new RuntimeState(host), parse("fire_spread_radius_around_player", value, version));
  expect(run(0)).toEqual({ success: true, result: 0 });
  expect(run(128)).toMatchObject({ success: false });
  expect(run(128, "26.2")).toEqual({ success: true, result: 128 });
});

it("turns patrols and wandering traders on and off with mobevent (#1017)", () => {
  for (const [names, event] of [[["spawn_patrols", "minecraft:spawn_patrols", "doPatrolSpawning"], "minecraft:pillager_patrols_event"], [["spawn_wandering_traders", "doTraderSpawning"], "minecraft:wandering_trader_event"]] as const) for (const name of names) {
    expect(rewrite(name, false)).toBe(`mobevent ${event} false`);
    expect(rewrite(name, true)).toBe(`mobevent ${event} true`);
    expect(rewrite(name)).toContain("名前指定で照会できない");
    expect(evaluatesInRuntime(parse(name)), name).toBe(false);
  }
  const host = { entities: () => [], gameRule: () => undefined, runNative: () => ({ success: true, result: 1 }) } as unknown as ExecutionHost;
  // The runtime cannot read the event, so it does not see an unchanged value.
  for (const value of [false, true]) expect(executeCommand(new RuntimeState(host), parse("spawn_patrols", value))).toEqual({ success: true, result: Number(value) });
});

it("accepts spawnChunkRadius with a warning", () => {
  expect(rewrite("spawnChunkRadius", 0)).toContain("スポーンチャンクの範囲の設定が BE にない");
  expect(rewrite("spawnChunkRadius")).toContain("スポーンチャンクの範囲の設定が BE にない");
  expect(setup().run("spawnChunkRadius", 0)).toEqual({ success: true, result: 0 });
});
