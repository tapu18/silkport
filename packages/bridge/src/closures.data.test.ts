import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { expect, it } from "vitest";
import { CommandParser, compileMacroTemplate, type CommandTreeNode } from "@je2be/core";
import { defaultExecutionBudget, executeCommand, functionCall, LineClosures, nbt, RuntimeState, type NbtCompound, type CommandIR, type CommandResult, type EntityHint, type ExecutionBudget, type ExecutionContext, type ExecutionHost, type Outcome, type RewardCall, type RuntimeEntity } from "@je2be/core/host";
import { paths } from "./paths.ts";
import { selectorParser } from "./scenario/entity-nbt-selector.ts";

// 関数をクロージャに組み立てる切り替え（#1627）と、マクロの展開の使い回し（#1856）が、毎回展開して解釈したときと同じ結果・報告・変更の順・残量・止まる場所になること。Script API のないホストで比べる。

const parse = selectorParser();
const templates = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
function template(source: string): CommandIR {
  const compiled = compileMacroTemplate(templates, source, "26.3");
  if (!compiled.ok) throw new Error(`${source}: ${compiled.reason}`);
  return compiled.ir;
}
const parsed = new Map<string, CommandIR>();
/** 行の IR。実行は IR を変えないので使い回す。 */
const line = (source: string): CommandIR => { let ir = parsed.get(source); if (!ir) parsed.set(source, ir = source.startsWith("$") ? template(source) : parse(source)); return ir; };

type Functions = Record<string, readonly string[]>;
interface Setup {
  functions: Functions; id?: string; times?: number; budget?: Partial<ExecutionBudget>;
  /** コマンドブロックのチェーンから呼ばれたことにする。 */
  chain?: boolean;
  /** 変更の操作をこの回数だけ行うと、時間の上限を超える。 */
  slowAfter?: number;
  /** ブロックの読み取りも時間を使う。 */
  slowReads?: boolean;
  /** 行の観測（#1593）を入れる。 */
  observe?: boolean;
  /** 観測が、2 回目以降の同じ行に覚えた結果で答える。 */
  replay?: boolean;
  depth?: number;
  /** 関数の呼び出しを、Java 1.20.3 より前のパックのものにする（#1666）。 */
  legacy?: boolean;
  /** 新しい値がこれだけ続いた関数では、2 度目に見た値の展開だけを持つ。 */
  doubt?: number;
  /** 展開した行を持つ上限。 */
  limit?: number;
  prepare?: (state: RuntimeState, host: ExecutionHost) => void;
}

/** 変換が Java 1.20.3 より前のパックに付ける印。同じ行には同じ IR を返す。 */
const marked = new Map<CommandIR, CommandIR>();
function legacyLine(ir: CommandIR): CommandIR {
  const {command} = ir;
  if (!command || command.name !== "function" && !command.run) return ir;
  let made = marked.get(ir);
  if (!made) marked.set(ir, made = {...ir, command: {...command, ...(command.name === "function" && {legacyResult: true as const}), ...(command.run && {run: legacyLine(command.run)})}});
  return made;
}

/** 実行の文脈。項目の順は問わない。 */
const place = ({executor, position, rotation, anchor, dimension}: ExecutionContext) => JSON.stringify([executor ?? "server", position, rotation, anchor, dimension]);
const plain = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null, (_, part: unknown) => part instanceof Map ? [...part] : typeof part === "bigint" ? `${part}` : part));

/** `interpreted` はマクロを毎回展開する。`reused` は展開を使い回して解釈する。 */
function run(setup: Setup, mode: "interpreted" | "reused" | "closures") {
  const {functions, id = "t:main", times = 2, budget, chain, slowAfter = Infinity, slowReads, observe, replay, depth, legacy, doubt, limit, prepare} = setup;
  const changes: string[] = [], reads: string[] = [], lines: string[] = [], used: number[][] = [];
  let clock = 0;
  const own = Array.from({length: 6}, (_, i): string[] => ["bench", ...(i < 3 ? ["few"] : []), ...(i === 0 ? ["one"] : []), ...(i % 2 ? ["odd"] : [])]);
  const entities = own.map((tags, i): RuntimeEntity => ({id: `e${i}`, type: i === 5 ? "minecraft:player" : "minecraft:armor_stand", ...(i === 5 && {name: "Alice"}), get tags() { return [...tags]; }, position: [i + .5, -59, .5], rotation: [i * 10, 0], dimension: "minecraft:overworld", eyeHeight: 1.7}));
  const data = new Map<string, NbtCompound>();
  const matching = (hint?: EntityHint) => entities.filter(e => !hint || (!hint.playersOnly || e.type === "minecraft:player") && (!hint.type || e.type === hint.type) && hint.tags.every(tag => e.tags.includes(tag)) && !hint.without?.some(tag => e.tags.includes(tag)));
  const host = {
    entities: (hint?: EntityHint) => { reads.push(`entities ${JSON.stringify(hint)}`); return matching(hint); },
    entityById: (id: string) => entities.find(e => e.id === id),
    readBlockCandidates: (_: string, [x, y]: readonly number[]) => { reads.push(`block ${x} ${y}`); if (slowReads) clock++; return x! > 90 ? {success: false, error: "block position not loaded"} : [{kind: "block", id: y! < -59 ? "minecraft:stone" : "minecraft:air", tag: false, states: {}}]; },
    readEntityField: (id: string, key: string) => key === "data" ? {value: data.get(id) ?? nbt.compound({})} : key === "Invisible" ? {value: nbt.byte(0)} : {error: "no elements match the path"},
    writeEntityFields: (id: string, fields: {data?: NbtCompound}) => { changes.push(`write ${id} ${JSON.stringify(plain(fields))}`); clock++; if (fields.data) data.set(id, fields.data); return {success: true, result: 1}; },
    writeEntityTransform: (id: string, transform: {position?: RuntimeEntity["position"]}) => { changes.push(`move ${id} ${JSON.stringify(transform)}`); clock++; if (transform.position) entities.find(e => e.id === id)!.position = transform.position; return {success: true, result: 1}; },
    diagnostic: (message: string) => { changes.push(`diagnostic ${message} ${JSON.stringify(state.executing)}`); },
    runNative: (command: {name: string}, context: ExecutionContext, source: string, origin: unknown) => {
      changes.push(`${place(context)} ${source} ${JSON.stringify(origin)}`);
      clock++;
      const tag = /run tag @s (add|remove) (\w+)$|^tag @s (add|remove) (\w+)$/.exec(source), at = entities.findIndex(e => e.id === context.executor);
      if (tag && at >= 0) {
        const add = (tag[1] ?? tag[3]) === "add", name = tag[2] ?? tag[4]!, had = own[at]!.includes(name);
        if (had === add) return {success: false, error: "native command failed"};
        if (add) own[at]!.push(name); else own[at]!.splice(own[at]!.indexOf(name), 1);
      }
      if (command.name === "gamerule") return source.includes("stone") ? {success: true, result: 1} : {success: false, error: "native command failed"};
      return command.name === "say" ? undefined : {success: true, result: 1};
    },
    // チェーンが BE の条件を用意しているのは石だけ。もう一方は読んで決める。
    hasNativeBlockCondition: (source: string) => source.includes("stone"),
    ...(chain && {nativeBlockConditions: true}),
    blockWriteRun: (open: boolean) => { changes.push(open ? "(" : ")"); },
    functionStarted: (id: string) => { changes.push(`start ${id}`); },
    functionFailure: (...args: unknown[]) => { changes.push(`failure ${JSON.stringify(args)}`); },
    unsupportedLine: (...args: unknown[]) => { changes.push(`unsupported ${JSON.stringify(args)}`); },
    executionCharged: (...args: number[]) => { used.push(args); },
  } as unknown as ExecutionHost;
  const state = new RuntimeState(host);
  for (const name of ["o", "p"]) state.scores.addObjective(name);
  for (const [holder, value] of [["#zero", 0], ["#one", 1], ["#three", 3]] as const) state.scores.set(holder, "o", value);
  state.storage.values.set("s:s", nbt.compound({value: nbt.int(0), phase: nbt.int(1)}));
  for (const [id, lines] of Object.entries(functions)) state.functions.set(id, lines.map(source => legacy ? legacyLine(line(source)) : line(source)));
  prepare?.(state, host);
  const closures = mode === "closures" ? state.closures = new LineClosures(state, depth) : undefined;
  if (doubt !== undefined) state.macros.doubt = doubt;
  if (mode === "interpreted") state.macros.limit = 0; else if (limit !== undefined) state.macros.limit = limit;
  if (observe) {
    const kept = new Map<string, Outcome>(), stack: string[] = [];
    state.lines = {
      enter(ir, context, keep, name, number) {
        const key = `${name}:${number} ${ir.source} ${keep} ${place(context)}`, outcome = replay ? kept.get(key) : undefined;
        lines.push(`enter ${key}`);
        if (!outcome) stack.push(key);
        return outcome;
      },
      leave(outcome) { const key = stack.pop()!; kept.set(key, outcome); lines.push(`leave ${key} ${JSON.stringify({...outcome, calledCommands: outcome.calledCommands || undefined}, ["success", "result", "error", "returned", "explicitReturn", "abandoned", "calledCommands"])}`); },
    };
  }
  const results: CommandResult[] = [];
  for (let i = 0; i < times; i++) {
    results.push(executeCommand(state, functionCall(id), {...defaultExecutionBudget, ...budget}, undefined, request => { changes.push(`before ${request.kind}`); return undefined; }, false, () => clock >= slowAfter));
  }
  return {state, closures, reads: reads.length, seen: {results, used, changes, lines, scores: [...state.scores.objectives].map(([name, scores]) => [name, [...scores].sort()]), storage: plain(state.storage.values), tags: own, data: plain(data), positions: entities.map(({position}) => position)}};
}
/** 項目ごとの最初の違い。全体の差分は長すぎて読めない。 */
function difference(closures: Record<string, unknown>, interpreted: Record<string, unknown>) {
  const found = Object.keys(interpreted).flatMap(part => {
    if (isDeepStrictEqual(closures[part], interpreted[part])) return [];
    const [a, b] = [closures[part], interpreted[part]].map(value => (Array.isArray(value) ? value : [value]).map(one => typeof one === "string" ? one : JSON.stringify(one))) as [string[], string[]];
    const at = b.findIndex((one, i) => one !== a[i]), from = at < 0 ? b.length : at;
    return [{part, before: b.slice(Math.max(0, from - 2), from), closures: a.slice(from, from + 3), interpreted: b.slice(from, from + 3)}];
  });
  return found.length ? found : undefined;
}
/** 両方で動かして比べ、クロージャに入ったことを確かめる。 */
function same(setup: Setup, entered = true) {
  const interpreted = run(setup, "interpreted"), closures = run(setup, "closures");
  expect(difference(closures.seen, interpreted.seen), JSON.stringify({...setup, functions: undefined})).toBeUndefined();
  if (entered) expect(closures.closures!.entered).toBeGreaterThan(0);
  return closures;
}
/** 止まった場所と、使った量。 */
const stops = ({seen}: ReturnType<typeof run>) => seen.results.map(result => "budget" in result ? result.budget : undefined);

const workload: Functions = {
  "t:shape": [
    "execute if data storage s:s {phase:1} as @e[tag=few,type=minecraft:armor_stand] run function t:unit",
    "execute if data storage s:s {phase:2} as @e[tag=few,type=minecraft:armor_stand] run function t:unit",
    "execute if data storage s:s {phase:1} positioned as @e[tag=one,limit=1] if entity @e[tag=few,distance=..8] run function t:area",
    "execute positioned 1 -59 1 if block ~ ~-1 ~ minecraft:stone as @e[tag=few,distance=..6] run function t:unit",
    "execute positioned 1 -59 1 if block ~ ~ ~ minecraft:stone run function t:area",
    "execute if data storage s:s {phase:1} positioned ~1 ~ ~ unless block ~ ~ ~ minecraft:stone run data modify storage s:s hit set value 1b",
    "data modify storage s:s hit set value 0b",
    "execute as @e[tag=few] if score @s o >= #zero o run tag @s add marked",
    "execute as @e[tag=marked] run tag @s remove marked",
    "function t:scores",
    "execute unless entity @e[tag=none] as @e[tag=one] at @s positioned ~ ~1 ~ align xyz run function t:area",
  ],
  "t:unit": [
    "execute store result score @s o run data get entity @s Pos[1] 10",
    "execute if data entity @s {Invisible:0b} run data modify storage s:s value set value 1",
    "execute at @s positioned ~ ~-1 ~ if block ~ ~ ~ minecraft:stone run scoreboard players add #ground o 1",
    "execute if entity @s[tag=one] run function t:scores",
    "data modify storage s:s value set value 2",
    "tag @s add seen",
  ],
  "t:area": [
    "execute if data storage s:s {phase:1} if entity @e[tag=few,distance=..4] run data modify storage s:s value set value 3",
    "data modify storage s:s copy set from storage s:s value",
    "scoreboard players operation #sum o = #three o",
    "scoreboard players operation #sum o += #one o",
  ],
  "t:scores": [
    "scoreboard players operation #a o = #one o",
    "scoreboard players operation #a o *= #three o",
    "execute if score #a o matches 3 if score #one o matches 1 run scoreboard players set #b o 5",
    "execute if score #a o > #b o run scoreboard players set #b o 7",
    "execute unless score #b o = #a o run scoreboard players remove #b o 1",
  ],
  "t:failures": [
    "execute as @e[tag=few] run data modify storage s:s value set value 5",
    "execute as @e[tag=few] run data modify storage s:s value set value 5",
    "execute as @e[tag=few] store result score @s o run data modify storage s:s value set value 5",
    "execute as @e[tag=few] run scoreboard players get @s nothing",
    "execute as @e[tag=few] run data remove storage s:s copy",
    "execute as @e[tag=one] run data modify storage s:s value set value 5",
    "execute as @e[tag=few] run function t:failing",
    "execute as @e[tag=few] run function t:unsupported",
    "function t:failing", "function t:unsupported", "function t:none", "function #t:none", "function t:macro", "function t:macro {a:1}",
    "execute as @e[tag=few] run function t:macro", "execute as @e[tag=few] run say a", "say b",
    "execute as @e[tag=few] if score @s nothing matches 1 run say c", "execute if score #one nothing matches 1 run say d",
    "execute as @e[tag=few] if block 99 0 0 minecraft:stone run say e", "execute if block 99 0 0 minecraft:air run say f",
    "execute as @e[tag=few] store result score @e[tag=one,scores={o=9}] o run say g", "scoreboard players add @s o 1",
    "execute as @e[tag=few] if data entity @s Fire run say h", "data get entity @s Pos[0]", "execute as @e[tag=few] run data get entity @s Motion", "execute as @s run say i",
  ],
  "t:failing": ["data modify storage s:s value set value 5", "return fail"],
  "t:unsupported": ["say first", "return run say second", "say never"],
  "t:variety": [
    "scoreboard players set @e[tag=few] o 4",
    "execute as @e[tag=few,sort=nearest,limit=2] at @s rotated ~10 20 anchored eyes if score @s o = @s o run scoreboard players operation @s o += #three o",
    "execute as @e[tag=few] unless score @s o matches 5.. run scoreboard players remove @s o 1",
    "execute as @e[scores={o=1..6},tag=!one] run scoreboard players operation #sum o += @s o",
    "execute if score @e[tag=one,limit=1] o < #three o run scoreboard players add #value o 1",
    "execute if score #three o <= #none o run scoreboard players add #value o 1",
    "execute unless score #none o matches 1 run scoreboard players add #value o 1",
    "execute store result score @e[tag=few] o store success score #ok o store result score @e[tag=one] o run scoreboard players get #three o",
    "execute as @e[tag=few] store result score #count o store success score @s o run function t:give_back",
    "execute store result score #none_back o run function t:scores",
    "execute store result score #x nothing run scoreboard players get #three o",
    "execute positioned as @e[tag=one] facing 0 0 0 run scoreboard players add #value o 1",
    "execute in minecraft:the_nether if dimension minecraft:overworld run scoreboard players add #value o 1",
    "execute if data storage s:s value if data storage s:s {value:9,phase:1} run scoreboard players add #value o 1",
    "execute if data entity @e[tag=few,limit=1] Pos[0] run data modify storage s:s deep.list set value [1,2]",
    "execute as @e[tag=few] if block ~ ~ ~ minecraft:air run setblock 20 -59 0 minecraft:gold_block",
    "execute if entity @e[tag=few,distance=..0.6,sort=furthest] run scoreboard players add #value o 1",
    "execute as @a run scoreboard players add @s o 1", "execute as @p at @s run function t:scores", "execute rotated as @e[tag=one] run tag @s add x",
    "execute as @e[type=!minecraft:player,tag=!few] run scoreboard players set @s p 2", "execute if entity @e[tag=] run scoreboard players set #untagged o 1",
    "setblock 1 0 0 minecraft:stone", "fill 1 0 0 2 0 0 minecraft:stone", "scoreboard players add #w o 1", "setblock 1 0 0 minecraft:stone", "function t:writes", "setblock 1 0 0 minecraft:stone",
    "execute as @e[tag=few] if score @s o matches 1.. run return run scoreboard players get @s o",
    "scoreboard players add #unreached o 1",
  ],
  "t:entity_stores": [
    "execute as @e[tag=few] store result entity @s data.k int 2 run scoreboard players get #three o",
    "execute as @e[tag=few] store success entity @s data.ok byte 1 run scoreboard players get @s nothing",
    // 同じ書き込み先と、選んだ物の並び。
    "execute as @e[tag=few] store result entity @s data.k int 1 store success entity @s data.k int 1 run scoreboard players get #three o",
    "execute as @e[tag=few] store result score @s o store result entity @e[tag=one,limit=1] data.first int 1 store result score @e[tag=odd] p store result entity @s data.last short 1.5 run data get entity @s data.k 5",
    "execute as @e[tag=few] store result entity @s data.calls int 1 store result score @s p run function t:give_back",
    "execute as @e[tag=few] store result entity @s data.none int 1 run function t:leaf",
    "execute as @e[tag=few] store result entity @s data.none int 1 run function t:abandoned",
    "execute as @e[tag=few] store result entity @s data.missing int 1 run function t:none",
    "execute as @e[tag=few] store result entity @s data.macro int 1 run function t:macro {a:1}",
    // 書き込み先を選べない行と、書けずに終わる書き込み。
    "execute store result entity @s data.k int 1 run say a",
    "execute as @e[tag=few] store result entity @e[tag=none,limit=1] data.k int 1 run scoreboard players add #n o 1",
    "execute as @e[tag=few] store result entity @s data.k.under int 1 run scoreboard players get #three o",
    "execute as @e store result entity @s data.p int 1 run function t:give_back", "execute store result entity @p data.k int 1 run scoreboard players get #three o",
    "execute as @e[tag=few] store result entity @s Fire short 1 run scoreboard players get #three o",
    // 段が分岐を落とす行、位置を変える行、行全体を解釈に戻す終端。
    "execute as @e[tag=few] store result entity @s data.near int 1 at @s if entity @e[tag=one,distance=..0.5] run scoreboard players get #three o",
    "execute as @e[tag=few] if data entity @s data.none store result entity @s data.never int 1 run scoreboard players get #three o",
    "execute as @e[tag=few] at @s store result entity @s Pos[1] double 0.5 run data get entity @s Pos[1] 3",
    "execute as @e[tag=few] store success entity @s data.said byte 1 run say b", "execute as @e[tag=few] store success entity @s data.tagged byte 1 run tag @s add stored",
    "execute as @e[tag=one] run return run execute store result entity @s data.back int 1 run function t:give_back",
  ],
  "t:writes": ["setblock 1 0 0 minecraft:stone", "clone 0 0 0 1 1 1 5 5 5", "return run setblock 1 0 0 minecraft:stone"],
  "t:give_back": ["execute if entity @s[tag=one] run return 3", "execute unless entity @s[tag=one] run return fail"],
  "t:back": ["execute store result score #ret o run function t:variety", "execute store success score #ret2 o run function t:return_fan", "execute store result score #ret3 o run function t:abandoned", "execute as @e[tag=few] run function t:return_line",
    "function t:abandoned", "execute store result score #ret4 o run function t:abandons_too", "return run function t:leaf"],
  "t:leaf": ["scoreboard players add #leaf o 1"],
  "t:return_fan": ["return run execute as @e[tag=few] run scoreboard players add @s o 1"],
  "t:return_line": ["scoreboard players add #line o 1", "execute if entity @s[tag=one] run return run function t:failing", "return run execute if entity @s[tag=none] run function t:leaf"],
  "t:abandoned": ["say in", "return run function t:none"],
  "t:abandons_too": ["return run function t:abandoned", "say never"],
  "t:returns_term": ["return run execute as @e[tag=few] run say x"],
  // 関数タグと、return run が最初の関数で終わる形（#1653）。
  "t:tags": ["execute store result score #tag o run function #t:values", "execute store result score #tag2 o run function t:tag_return", "execute store result score #tag3 o run function t:tag_fan",
    "execute store result score #tag4 o run function t:tag_steps", "execute store result score #tag5 o run function t:tag_empty", "execute store result score #tag6 o run function t:fan_plain", "execute if function #t:values run say if", "execute unless function #t:empty run say never"],
  "t:zero": ["scoreboard players add #zeros o 1", "return 0"],
  "t:tag_return": ["return run function #t:values"],
  "t:tag_fan": ["return run execute as @e[tag=few] run function #t:values"],
  "t:tag_steps": ["return run execute as @e[tag=few] if block 99 0 0 minecraft:air run function #t:values"],
  "t:tag_empty": ["return run function #t:empty"],
  "t:fan_plain": ["return run execute as @e[tag=few] run function t:leaf"],
};
const macros = (state: RuntimeState) => { state.functionTags.set("t:values", ["t:leaf", "t:zero", "t:give_back", "t:failing"]); state.functionTags.set("t:empty", []); const source = "scoreboard players set #m o 1"; state.functions.set("t:macro", [{...line(source), macro: {arguments: [], version: "26.3", textFormat: "snbt"}} as unknown as CommandIR]); };

it("has the results, reports, changes and budget use of the interpreter", () => {
  for (const id of Object.keys(workload)) for (const chain of [false, true]) for (const observe of [false, true]) {
    same({functions: workload, id, chain, observe, prepare: macros}, !["t:abandoned", "t:tag_empty"].includes(id));
  }
});

it("answers with the outcome that a line observer kept, and reports it like the interpreter", () => {
  for (const id of Object.keys(workload)) same({functions: workload, id, observe: true, replay: true, times: 3, prepare: macros}, !["t:abandoned", "t:tag_empty"].includes(id));
});

it("gives the results that functions had before Java 1.20.3 (#1666)", () => {
  for (const id of Object.keys(workload)) for (const observe of [false, true]) for (const replay of [false, true]) {
    same({functions: workload, id, observe, replay, legacy: true, times: 3, prepare: macros}, false);
  }
  const {closures, seen} = same({functions: {
    "t:main": ["execute store result score #got o run function t:a", "function t:a"],
    "t:a": ["scoreboard players set #n o 4", "function t:b", "scoreboard players get #n o"], "t:b": ["scoreboard players set #n o 6"],
  }, legacy: true, observe: true});
  expect(closures!.reasons).toEqual({"function before 1.20.3": 2});
  expect(Object.fromEntries(seen.scores as [string, unknown][]).o).toContainEqual(["#got", 6]);
});

it("assembles these lines, and leaves the others to the interpreter", () => {
  const {closures} = run({functions: {...workload, "t:main": Object.keys(workload).map(id => `function ${id}`)}, prepare: macros}, "closures");
  expect(closures!.kinds).toMatchInlineSnapshot(`
    {
      "family": 3,
      "full": 124,
      "line": 7,
      "native": 13,
      "term": 22,
    }
  `);
  expect(closures!.reasons).toMatchInlineSnapshot(`
    {
      "execute facing": 1,
      "execute in": 1,
      "if function": 2,
      "store of say": 3,
    }
  `);
  expect([...closures!.refused]).toMatchInlineSnapshot(`
    [
      [
        "t:macro",
        "macro",
      ],
      [
        "t:abandoned",
        "return run of a missing function",
      ],
      [
        "t:tag_empty",
        "return run of a missing function",
      ],
    ]
  `);
});

const limits: Functions = {
  "t:forever": ["scoreboard players add #n o 1", "function t:forever"],
  // `return run` と段は 1 段を深くする。
  "t:steps": ["scoreboard players add #n o 1", "execute as @e[tag=one] at @s positioned ~ ~ ~ if score #n o matches 1.. if entity @s run return run execute as @e[tag=one] at @s align xyz run function t:steps"],
  // 解釈に戻す行を通る再帰。
  "t:line": ["scoreboard players add #n o 1", "execute as @e[tag=one] facing 0 0 0 run function t:line"],
  "t:wide": ["function t:wide1", "function t:wide1", "function t:wide1"],
  "t:wide1": ["execute as @e[tag=few] run function t:wide2", "say x", "setblock 0 0 0 minecraft:stone"],
  "t:wide2": ["scoreboard players add #n o 1", "execute as @e as @e run scoreboard players add #n o 1", "execute facing 0 0 0 as @e run scoreboard players add #n o 1", "tag @s add t", "tag @s remove t", "return run function t:leaf"],
  "t:leaf": ["scoreboard players add #leaf o 1", "execute if block ~ ~-1 ~ minecraft:stone run say deep", "execute as @e[tag=few] at @s if block ~ ~-1 ~ minecraft:stone run fill 0 0 0 1 1 1 minecraft:stone"],
};
it("stops at the depth limit at the line and with the numbers of the interpreter", () => {
  for (const id of ["t:forever", "t:steps", "t:line"]) for (const depth of [undefined, 3, 200]) for (const budget of [{}, {depth: 5}, {depth: 32}, {depth: 33}, {depth: 0}, {depth: 1}]) {
    const closures = same({functions: limits, id, times: 1, budget, ...(depth && {depth})}, budget.depth !== 0 || undefined);
    expect(stops(closures)[0]).toMatchObject({limit: "depth", depth: (budget.depth ?? 128) + 1});
  }
});
it("stops at every number of instructions and branches where the interpreter does", () => {
  const all = run({functions: limits, id: "t:wide", times: 1}, "interpreted").seen.used[0]!;
  for (const [i, limit] of (["instructions", "branches"] as const).entries()) for (let n = 0; n <= all[i]!; n++) {
    const closures = same({functions: limits, id: "t:wide", times: 1, budget: {[limit]: n}}, n > 1);
    expect(stops(closures)[0]?.limit).toBe(n < all[i]! ? limit : undefined);
  }
});
it("stops at every number of Java's commands where the interpreter does, and goes on after it (#2238)", () => {
  for (const [functions, id] of [[limits, "t:wide"], [workload, "t:variety"], [workload, "t:back"], [workload, "t:failures"], [workload, "t:entity_stores"]] as const) {
    const all = run({functions, id, times: 1, prepare: macros}, "interpreted").seen.used[0]![2]!;
    expect(all).toBeGreaterThan(50);
    for (let commands = 1; commands <= all + 1; commands += functions === limits || commands < 60 ? 1 : 7) {
      const {seen} = same({functions, id, budget: {commands}, prepare: macros, observe: commands % 2 === 0}, commands > 1);
      if (commands < all) expect(seen.results[0]).toEqual({success: false, error: "stopped at the command limit"});
      expect(seen.used[0]![2]).toBeGreaterThanOrEqual(Math.min(commands, all));
    }
  }
});
it("fails the lines with too many branches that the interpreter does (#2238)", () => {
  for (const id of [...Object.keys(workload), "t:wide"]) for (let forks = 0; forks <= 8; forks++) for (const chain of [false, true]) {
    same({functions: {...workload, ...limits}, id, budget: {forks}, chain, prepare: macros, observe: forks % 2 === 0}, false);
  }
});
it("stops at the time limit where the interpreter does, whatever operation took the time", () => {
  for (const chain of [false, true]) for (const slowReads of [false, true]) for (let slowAfter = 0, stopped = true; stopped; slowAfter++) {
    const closures = same({functions: limits, id: "t:wide", times: 1, slowAfter, slowReads, chain}, slowAfter > 0);
    const [stop] = stops(closures);
    if (stop) expect(stop.limit).toBe("time"); else expect(slowAfter).toBeGreaterThan(50);
    stopped = !!stop;
  }
});

it("runs the functions that a command earned after its stores, as the interpreter does", () => {
  const functions: Functions = {"t:main": ["execute store result score #got o run kill @s", "execute as @e[tag=few] store success score @s p run tag @s add r", "return run tag @s add q"], "t:reward": ["say reward", "scoreboard players operation #seen o = #got o", "scoreboard players add #n o 1"]};
  const prepare = (_: RuntimeState, host: ExecutionHost) => {
    let pending: RewardCall[] = [];
    const {runNative} = host;
    host.runNative = (...args) => { if (args[0].name !== "say") pending.push({id: "t:reward", context: args[1]}); return runNative!(...args); };
    host.takeRewards = () => { const taken = pending; pending = []; return taken; };
  };
  same({functions, prepare});
});

it("stores nothing in an entity that the command removed, and finds the others after it", () => {
  const functions: Functions = {"t:main": ["execute as @e[tag=few] store result entity @s data.k int 1 store result entity @e[tag=few,tag=!one,limit=1] data.l int 1 run function t:kills"], "t:kills": ["execute if entity @s[tag=one] run kill @s", "return 4"]};
  const prepare = (_: RuntimeState, host: ExecutionHost) => {
    const removed = new Set<string>(), {entities, entityById, runNative} = host;
    host.entities = hint => entities(hint).filter(({id}) => !removed.has(id));
    host.entityById = id => removed.has(id) ? undefined : entityById!(id);
    host.runNative = (...args) => { if (args[0].name === "kill") removed.add(args[1].executor!); return runNative!(...args); };
  };
  const {closures, seen} = same({functions, prepare, times: 1});
  expect(closures!.kinds.line).toBe(0);
  expect((seen.data as [string, unknown][]).map(([id]) => id).sort()).toEqual(["e1", "e2"]);
});

it("drops what it assembled when a function or the host is replaced", () => {
  const {closures} = run({functions: {"t:main": ["function t:a"], "t:a": ["scoreboard players add #n o 1"]}}, "closures");
  const state = (closures as unknown as {state: RuntimeState}).state;
  state.functions.set("t:a", [line("scoreboard players set #n o 40")]);
  executeCommand(state, functionCall("t:main"));
  expect(state.scores.get("#n", "o")).toBe(40);
  const seen: string[] = [];
  state.host = {...state.host!, functionStarted: id => { seen.push(id); }};
  executeCommand(state, functionCall("t:main"));
  expect(seen).toEqual(["t:main", "t:a"]);
});

it("leaves a chain whose commands run later, and a host that stops at unsupported lines, to the interpreter", () => {
  const {closures} = run({functions: {"t:main": ["tag @s add x"]}}, "closures"), {state} = closures as unknown as {state: RuntimeState};
  const {entered} = closures!;
  executeCommand(state, functionCall("t:main"), undefined, undefined, undefined, true);
  delete state.host!.unsupportedLine;
  executeCommand(state, functionCall("t:main"));
  expect(closures!.entered).toBe(entered);
});

const macroWork: Functions = {
  "t:calls": [
    // 同じ引数、違う引数、型だけ違う引数、足りない引数、使わない引数、展開できない値。
    ...["{n:1,k:\"a\"}", "{n:1,k:\"a\"}", "{n:2,k:\"a\"}", "{n:1b,k:\"a\"}", "{n:1.0d,k:\"a\"}", "{n:1.0f,k:\"a\"}", "{n:\"1\",k:\"a\"}", "{n:1L,k:\"b\"}", "{n:1,k:\"a\",unused:7}", "{k:\"a\",n:1}", "{n:1}", "{n:[1],k:\"a\"}", "{n:\"1 2\",k:\"a\"}", "{n:3000000000L,k:\"a\"}", "{n:1,k:\"a b\"}"]
      .flatMap((args, i) => [`function t:fill ${args}`, `execute store result score #r${i} o store success score #s${i} p run function t:fill ${args}`]),
    "function t:fill", "function t:fill with storage s:s none", "function t:fill with storage s:s args", "data modify storage s:s args set value {n:4,k:\"c\"}", "function t:fill with storage s:s args",
    "data modify storage s:s args.n set value 5", "function t:fill with storage s:s args", "function t:fill with storage s:s args",
    "execute as @e[tag=few] run function t:fill {n:6,k:\"d\"}", "function #t:fills {n:1,k:\"a\"}", "function t:plain {n:1}", "return run function t:fill {n:7,k:\"e\"}",
  ],
  "t:fill": [
    "scoreboard players add #runs o 1", "$scoreboard players set #$(k) o $(n)", "$execute as @e[tag=few] if score @s o matches ..$(n) run data modify storage s:s $(k) set value {got:$(n),name:\"$(k)\"}",
    "$say $(k) $(n)", "$execute if score #runs o matches 5.. run return $(n)", "$execute facing 0 0 0 run scoreboard players add #$(k) o $(n)", "$function t:$(k)", "$execute as @e[tag=one] run function t:deeper {k:\"$(k)\",n:$(n)}",
  ],
  "t:deeper": ["$scoreboard players add @s o $(n)", "$execute if score @s o matches ..20 run return run function t:deeper {k:\"x$(k)\",n:$(n)}", "$tag @s add $(k)"],
  // 小数は文字にした形で置き換わる。-0.0 は 0.0 と同じ文字になる（scenarios/datapack/macro-decimals、#1657）。
  "t:decimals": ["{x:0.0d}", "{x:-0.0d}", "{x:-0.0f}", "{x:0}", "{x:0.1f}", "{x:0.1d}", "{x:1e20d}", "{x:\"0\"}", "{x:\"-0\"}"].flatMap(args => [`function t:decimal ${args}`, `function t:decimal ${args}`]),
  "t:decimal": ["$say $(x)", "$data modify storage s:s x set value \"$(x)\""],
  // 値の区切りが動いただけの引数。
  "t:borders": ["{a:\"1:x\",b:\"y\"}", "{a:\"1\",b:\"x1:y\"}", "{a:\"1,\",b:\"2\"}", "{a:1,b:\",2\"}", "{a:12,b:3}", "{a:1,b:23}"].flatMap(args => [`function t:border ${args}`, `function t:border ${args}`]),
  "t:border": ["$say $(a)|$(b)"],
  "t:a": ["scoreboard players add #a_ran o 1"], "t:plain": ["scoreboard players add #plain o 1"],
};
const macroTags = (state: RuntimeState) => { state.functionTags.set("t:fills", ["t:plain", "t:fill", "t:fill"]); };

it("reuses expanded macros with the results, reports and budget use of expanding them for every call (#1856)", () => {
  for (const id of ["t:calls", "t:decimals", "t:borders"]) for (const limit of [undefined, 8, 20]) for (const observe of [false, true]) for (const legacy of [false, true]) {
    const setup: Setup = {functions: macroWork, id, observe, legacy, times: 3, prepare: macroTags, ...(limit !== undefined && {limit})};
    const interpreted = run(setup, "interpreted"), reused = run(setup, "reused");
    expect(difference(reused.seen, interpreted.seen)).toBeUndefined();
    expect(interpreted.state.macros.counts.reused).toBe(0);
    if (limit !== 8) expect(reused.state.macros.counts.reused).toBeGreaterThan(5);
    for (const doubt of [0, 2, 32]) {
      const {closures} = same({...setup, doubt}, !legacy);
      if (!legacy && limit === undefined) expect(closures!.expansions).toBeGreaterThan(1);
    }
    for (const mode of ["reused", "closures"] as const) same({...setup, replay: true, observe: true}, mode === "closures" && !legacy);
  }
  const {closures} = run({functions: macroWork, id: "t:calls", prepare: macroTags}, "closures");
  expect(closures!.reasons).toEqual({"execute facing": closures!.reasons["execute facing"]});
  expect(run({functions: macroWork, id: "t:decimals", prepare: macroTags}, "closures").seen.changes.filter(text => / say /.test(text)).map(text => / say (\S+)/.exec(text)![1]))
    .toEqual(Array.from({length: 2}, () => ["0", "0", "0", "0", ".100000001490116", ".1", "100000000000000000000", "0", "-0"].flatMap(text => [text, text])).flat());
});

it("stops expanded macros where the interpreter does", () => {
  const functions: Functions = {"t:main": ["function t:rec {n:1}", "function t:rec {n:1}"], "t:rec": ["$scoreboard players add #n o $(n)", "$execute if score #n o matches ..400 as @e[tag=one] run function t:rec {n:$(n)}", "$say $(n)"]};
  for (const budget of [{}, {depth: 5}, {depth: 32}, {depth: 33}, {depth: 1}, {instructions: 7}, {instructions: 20}, {branches: 3}]) for (const doubt of [0, 32]) for (const depth of [3, 32]) {
    const closures = same({functions, times: 2, budget, doubt, depth}, false);
    expect(stops(closures)[0]).toBeDefined();
  }
  for (let slowAfter = 0; slowAfter < 12; slowAfter++) same({functions: macroWork, id: "t:calls", prepare: macroTags, times: 2, slowAfter}, false);
});

it("expands again after a reload or a change of the function", () => {
  const {state, closures} = run({functions: {"t:main": ["function t:m {n:1}", "function t:m {n:1}"], "t:m": ["$scoreboard players add #n o $(n)"]}}, "closures");
  expect(state.scores.get("#n", "o")).toBe(4);
  expect([state.macros.counts, state.macros.lines, closures!.expansions]).toEqual([{reused: 3, made: 1}, 1, 1]);
  state.functions.set("t:m", [line("$scoreboard players set #n o 5$(n)")]);
  executeCommand(state, functionCall("t:main"));
  expect(state.scores.get("#n", "o")).toBe(51);
  // `/reload` のように、全部を読み直す。
  state.functions.clear();
  state.functions.set("t:main", [line("function t:m {n:1}")]).set("t:m", [line("$scoreboard players set #n o 6$(n)")]);
  executeCommand(state, functionCall("t:main"));
  expect(state.scores.get("#n", "o")).toBe(61);
  expect([state.macros.counts, state.macros.lines, closures!.expansions]).toEqual([{reused: 4, made: 3}, 1, 3]);
  // ホストが変わると、組み立てたものだけを捨てる。
  const said: string[] = [];
  state.host = {...state.host!, functionStarted: id => { said.push(id); }};
  executeCommand(state, functionCall("t:main"));
  expect([said, state.macros.counts, closures!.expansions]).toEqual([["t:main", "t:m"], {reused: 5, made: 3}, 4]);
});

/** 少ない種類の状態を読み書きする行でできた関数。 */
function randomFunctions(random: () => number, macros = false): Functions {
  const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
  const n = () => pick([0, 1, 2]), key = () => pick(["k", "l", "m"]), tag = () => pick(["few", "one", "odd", "a", "b"]), objective = () => random() < 0.03 ? "missing" : pick(["o", "p"]);
  const one = () => pick(["#x", "#y", "@s", "@s", `@e[tag=${tag()},limit=1]`]), holder = () => pick([one, one, () => `@e[tag=${tag()}]`])();
  const select = () => pick([`@e[tag=${tag()}]`, `@e[tag=${tag()},tag=!${tag()}]`, `@e[tag=${tag()},limit=1]`, `@s[tag=${tag()}]`, "@s", `@e[tag=${tag()},scores={o=${n()}..}]`, `@e[distance=..${pick([2, 4])}]`, "@e[sort=furthest,limit=2]", "@a", "@p", `@e[type=!minecraft:player,tag=!${tag()}]`, `@e[name=Alice]`]);
  const at = () => pick(["~ ~ ~", "~ ~-1 ~", "1 -60 1", "~1 -59 ~", "99 0 0"]);
  const entityStore = () => ` store ${pick(["result", "success"])} entity ${pick(["@s", "@s", `@e[tag=${tag()},limit=1]`, "@e[distance=..2,limit=1,sort=nearest]", "@e[name=Alice,limit=1]", "@p"])} ${pick([`data.${key()}`, `data.${key()}`, `data.${key()}.${key()}`, "Pos[1]", "Fire"])} ${pick(["int 1", "byte 100", "double 0.5"])}`;
  const condition = () => pick([() => `score ${one()} ${objective()} matches ${n()}..`, () => `score ${one()} o ${pick(["=", "<", "<=", ">", ">="])} ${one()} ${objective()}`, () => `entity ${select()}`, () => `entity ${select()}`, () => `data storage s:s ${key()}`,
    () => `data storage s:s {${key()}:${n()}}`, () => `data storage s:s ${key()}.${key()}`, () => `block ${at()} minecraft:${pick(["air", "stone"])}`, () => `data entity ${pick(["@s", `@e[tag=${tag()},limit=1]`])} ${pick(["Pos[0]", "{Invisible:0b}", "Fire", `data.${key()}`])}`, () => "dimension minecraft:overworld", () => `function t:c`])();
  const step = () => pick([() => ` as ${select()}`, () => ` as ${select()}`, () => ` at ${select()}`, () => ` positioned ${at()}`, () => ` positioned as ${select()}`, () => " align xz", () => " anchored eyes", () => " rotated ~5 10", () => ` rotated as ${select()}`, () => " facing 0 0 0", () => " in minecraft:the_nether",
    () => ` store ${pick(["result", "success"])} score ${holder()} ${objective()}`, () => ` store result storage s:s ${key()} int 1`, entityStore, entityStore, () => ` ${pick(["if", "unless"])} ${condition()}`, () => ` ${pick(["if", "unless"])} ${condition()}`, () => ` ${pick(["if", "unless"])} ${condition()}`])();
  const command = (deeper: string[]): string => pick([() => `scoreboard players set ${holder()} ${objective()} ${n()}`, () => `scoreboard players ${pick(["add", "remove"])} ${holder()} o ${n()}`, () => `scoreboard players operation ${holder()} o ${pick(["=", "+=", "-=", "*=", "/=", "%=", "<", ">", "><"])} ${holder()} ${objective()}`, () => `scoreboard players get ${one()} o`, () => `scoreboard players reset ${holder()} o`,
    () => `tag @s ${pick(["add", "remove"])} ${pick(["a", "b"])}`, () => `data modify storage s:s ${key()} set value ${pick(["1", "2b", '"x"', "{k:1}", "[1,2]", "[1,{k:2}]"])}`, () => `data modify storage s:s ${key()}.${key()} set value ${n()}`, () => `data get storage s:s ${key()} ${n()}`, () => `data remove storage s:s ${key()}`, () => `data modify storage s:s ${key()} set from storage s:s ${key()}`,
    () => `data get entity @s ${pick(["Pos[1]", "Pos", "Fire", "Invisible", `data.${key()}`])}`, () => "say x", () => "setblock 0 0 0 minecraft:stone", () => "fill 0 0 0 1 1 1 minecraft:stone", () => "kill @s", () => "effect clear @s", ...deeper.map(id => () => `function ${id}`), ...deeper.map(id => () => `function ${id}`), ...deeper.map(id => () => `function ${id}`)])();
  const line = (deeper: string[], returns = true): string => {
    let steps = "";
    for (let i = random() < 0.75 ? 1 + Math.floor(random() * 3) : 0; i; i--) steps += step();
    const last = returns && random() < 0.12 ? pick([() => `return ${n()}`, () => "return fail", () => `return run ${line(deeper, false)}`, () => `return run ${line(deeper, false)}`, () => "return run function t:missing"])() : command(deeper);
    return `${steps ? `execute${steps} run ` : ""}${last}`;
  };
  const lines = (count: number, deeper: string[]) => Array.from({length: count}, () => line(deeper));
  if (macros) {
    const args = () => pick([() => `{n:${n()},k:"${key()}"}`, () => `{n:${n()},k:"${key()}"}`, () => `{n:${n()}${pick(["b", "L", ".0d", ".5d"])},k:"${key()}"}`, () => `{n:"${n()}",k:"${key()}",other:${n()}}`, () => `{n:${n()}}`, () => "with storage s:s k"])();
    // 自分を呼ぶ関数は、多くが深さの上限で全体を止める。
    const again = random() < 0.15 ? "t:m" : "t:n";
    const hole = () => pick([() => `$scoreboard players ${pick(["set", "add"])} ${one()} o $(n)`, () => "$scoreboard players set #$(k) o $(n)", () => `$execute as ${select()} if score @s o matches $(n).. run ${command(["t:c"])}`, () => "$data modify storage s:s $(k) set value $(n)", () => "$execute if data storage s:s {$(k):$(n)} run say $(k)",
      () => `$execute ${pick(["if", "unless"])} data storage s:s $(k) run return $(n)`, () => `$execute as ${select()} run function ${again} {n:$(n),k:"$(k)"}`, () => "$tag @s add $(k)", () => `$execute store result score ${holder()} o run data get storage s:s $(k) $(n)`, () => line(["t:c"])])();
    const call = (id: string) => `${pick(["", "", `execute as ${select()} run `, "execute store result score #x o run ", random() < 0.2 ? "return run " : ""])}function ${id} ${args()}`;
    const some = Array.from({length: 3}, () => call("t:m"));
    return {"t:main": [...some, ...lines(2, ["t:a"]), ...some, call("t:b"), ...some], "t:m": [hole(), ...lines(1, ["t:c"]), hole(), hole(), hole()], "t:a": [...some, ...lines(2, ["t:c"])], "t:b": [...lines(2, ["t:c"]), call("t:m")], "t:n": [hole(), line(["t:c"])].map(text => text.replace("function t:n", "function t:c")), "t:c": lines(3, [])};
  }
  return {"t:main": [...lines(5, ["t:a", "t:b"]), "function t:a", "execute as @e[tag=few] run function t:b", "execute as @e at @s run function t:a"], "t:a": lines(5, ["t:b", "t:c"]), "t:b": lines(4, ["t:c", "t:b"]), "t:c": lines(3, [])};
}
const seeded = (seed: number) => () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

it("does what the interpreter does for random functions, also when a budget stops them", () => {
  const kinds: Record<string, number> = {};
  const first = Number(process.env.JE2BE_CLOSURE_FIRST_SEED ?? 1);
  for (let seed = first; seed < first + Number(process.env.JE2BE_CLOSURE_SEEDS ?? 300); seed++) {
    const random = seeded(seed), functions = randomFunctions(random), budget = {instructions: 3_000, branches: 2_000, depth: 12};
    const {closures, seen} = same({functions, budget, chain: seed % 5 === 0, observe: seed % 2 === 0, depth: seed % 3 ? 32 : 4, legacy: seed % 7 === 0}, false);
    for (const [kind, count] of Object.entries(closures!.kinds)) kinds[kind] = (kinds[kind] ?? 0) + count;
    // 途中の、どこか 1 か所で止める。
    same({functions, times: 1, budget: {...budget, instructions: Math.floor(random() * seen.used[0]![0]!)}}, false);
    same({functions, times: 1, budget, slowAfter: Math.floor(random() * 30)}, false);
  }
  expect(Math.min(...Object.values(kinds))).toBeGreaterThan(100);
});

it("does what expanding and interpreting every macro call does for random functions", () => {
  const first = Number(process.env.JE2BE_CLOSURE_FIRST_SEED ?? 1), total = {reused: 0, made: 0, expansions: 0};
  for (let seed = first; seed < first + Number(process.env.JE2BE_CLOSURE_SEEDS ?? 300); seed++) {
    const random = seeded(seed), functions = randomFunctions(random, true), budget = {instructions: 3_000, branches: 2_000, depth: 12};
    const setup: Setup = {functions, budget, times: 3, chain: seed % 5 === 0, observe: seed % 2 === 0, replay: seed % 4 === 0, depth: seed % 3 ? 32 : 4, legacy: seed % 7 === 0, doubt: [0, 2, 32][seed % 3]!, limit: seed % 4 ? 2048 : 12};
    const {state, closures, seen} = same(setup, false);
    expect(difference(run(setup, "reused").seen, seen), JSON.stringify({seed})).toBeUndefined();
    total.reused += state.macros.counts.reused; total.made += state.macros.counts.made; total.expansions += closures!.expansions;
    same({...setup, times: 1, budget: {...budget, instructions: Math.floor(random() * seen.used[0]![0]!)}}, false);
    same({...setup, times: 2, slowAfter: Math.floor(random() * 30)}, false);
  }
  expect(Math.min(...Object.values(total))).toBeGreaterThan(300);
});
