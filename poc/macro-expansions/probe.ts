import { system } from "@minecraft/server";
import type { CommandIR } from "../../packages/core/src/command/parser.ts";
import { nbt } from "../../packages/core/src/nbt/nbt.ts";
import { LineClosures } from "../../packages/core/src/runtime/closures.ts";
import { executeCommand, RuntimeState } from "../../packages/core/src/runtime/command.ts";
import type { ExecutionHost, RuntimeEntity } from "../../packages/core/src/runtime/context.ts";
import { functions } from "./fixture.js";

const MARK = "MACROS ";
export interface Request { id: number; name: string; /** 1 つの値で続けて呼ぶ回数。 */ repeat: number; /** 0 は展開を使い回さない。 */ limit: number; /** 新しい値だけが続いたときに、値だけを覚えるまでの数。null は疑わない。 */ doubt: number | null; /** 組み立てる回。0 は組み立てない。 */ assembleAt: number; ms: number }

/** Script API を呼ばないホスト。時間は中核の JS だけになる。 */
function makeState({limit, doubt, assembleAt}: Request): RuntimeState {
  const entity: RuntimeEntity = {id: "e", type: "minecraft:armor_stand", tags: ["one"], position: [1, 2, 3], rotation: [0, 0], dimension: "minecraft:overworld", eyeHeight: 1.7};
  const state = new RuntimeState({entities: () => [entity], entityById: () => entity, readBlock: () => undefined, unsupportedLine: error => { throw Error(error); }, functionFailure: (id, line, error) => { if (error !== "nothing changed") throw Error(`${id}:${line} ${error}`); }} as Partial<ExecutionHost> as ExecutionHost);
  state.scores.addObjective("bench");
  state.scores.set("#value", "bench", 0);
  for (const [id, lines] of Object.entries(functions)) state.functions.setEncoded(id, lines);
  state.macros.limit = limit;
  state.macros.doubt = doubt ?? Infinity;
  const closures = state.closures = new LineClosures(state);
  if (assembleAt !== 1) {
    // 製品は 1 回目で組み立てる。遅らせたときと比べるために、それより前の呼び出しを解釈に回す。
    const calls = new WeakMap<object, number>(), run = closures.run.bind(closures);
    closures.run = (id, execution, context, depth, expansion) => {
      if (expansion) {
        const call = (calls.get(expansion) ?? 0) + 1;
        calls.set(expansion, call);
        if (!assembleAt || call < assembleAt) return;
      }
      return run(id, execution, context, depth, expansion);
    };
  }
  return state;
}
const callWith = (id: string, value: number): CommandIR => ({source: `function ${id}`, context: [], command: {name: "function", nodes: [
  {kind: "argument", name: "name", start: 9, end: 9 + id.length, value: {kind: "resource", id, tag: false}},
  {kind: "argument", name: "arguments", start: 9 + id.length, end: 9 + id.length, value: {kind: "nbt", value: nbt.compound({x: nbt.int(value), y: nbt.int(value % 7), z: nbt.int(3)})}},
]}} as CommandIR);

function measure(request: Request) {
  const state = makeState(request), {name, repeat, ms} = request;
  let value = 0, calls = 0, elapsed = 0, most = 0;
  const run = (values: number) => {
    // 呼び出しの IR は計時の外で作る。
    const irs = Array.from({length: values}, () => callWith(name, value++)), start = Date.now();
    for (const ir of irs) for (let i = 0; i < repeat; i++) if (executeCommand(state, ir).success === undefined) throw Error("unknown");
    return Date.now() - start;
  };
  run(2);
  let batch = 4;
  while (elapsed < ms) {
    const took = run(batch);
    most = Math.max(most, state.macros.lines);
    if (took < 25 && !calls) { batch *= 2; continue; }
    calls += batch * repeat; elapsed += took;
  }
  return {us: elapsed * 1000 / calls, calls, score: state.scores.get("#value", "bench"), counts: state.macros.counts, lines: most, expansions: (state.closures as LineClosures).expansions};
}

system.afterEvents.scriptEventReceive.subscribe(event => {
  if (event.id !== "je2be:macros") return;
  const request = JSON.parse(event.message) as Request;
  system.run(() => {
    let result: object;
    try { result = measure(request); } catch (error) { result = {error: String(error)}; }
    console.warn(MARK + JSON.stringify({id: request.id, ...result}));
  });
});
