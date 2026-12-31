import { expect, it } from "vitest";
import { bedrockTriggerInput, triggerInputIR, CommandParser, compileMacroTemplate, defaultExecutionContext, deserializeCommandIR, executeCommand, normalizeCommandIR, parseSnbt, prepareClickText, prepareMacroClickText, MappingLookup, RuntimeState, serializeCommandIR, toCommandIR } from "@je2be/core";
import { clickCaption } from "@je2be/core/host";
import { loadRewriteContext } from "@je2be/converter";
import { paths } from "../../bridge/src/paths.ts";
import { clickCommandIR } from "../../core/src/features/text/click-command.ts";
import { expandMacro } from "../../core/src/command/macro-arguments.ts";
import { resolveNbtText } from "../../core/src/features/text/nbt-text.ts";
import { commitState, restoreState } from "./persistence.ts";

// Only trigger/function text is compiled here; the Node CI job intentionally has no downloaded mappings.
const mappings = new MappingLookup({schemaVersion:1,source:{repository:"",revision:"",javaVersion:"26.3",bedrockVersion:"1.26.60",sha256:{}},blocks:[],items:[]});
const ctx = loadRewriteContext({commandsJson: paths.commandsReport, blocksJson: paths.blocksReport, mappingsJson: "unused"}, "snbt", mappings);
const parse = (source: string, parser = ctx.parser) => {
  const parsed = parser.parse(source); if (!parsed.ok) throw Error(parsed.error.message);
  const normalized = normalizeCommandIR(toCommandIR(source, parsed.nodes), parser.options.version ?? "26.3");
  if (!normalized.ok) throw Error(normalized.reason); return normalized.ir;
};
it("compiles inherited and overridden click commands and reports non-executable actions", () => {
  const ir = parse(`tellraw @a [{text:'A',click_event:{action:'run_command',command:'/trigger t add -2'},extra:[{text:'B'},{text:'C',click_event:{action:'run_command',command:'/function probe:c'}}]},{text:'URL',click_event:{action:'open_url',url:'https://example.org'}},{text:'no',click_event:{action:'run_command',command:'/op @s'}}]`);
  const issues = prepareClickText(ir, ctx);
  expect(issues).toEqual([expect.stringContaining("open_url"), expect.stringContaining("権限")]);
  const value = ir.command!.nodes[1]!.value;
  if (value?.kind !== "text") throw Error("not text");
  expect(value.clicks!.choices.map(c => c.label)).toEqual(["A", "B", "C"]);
  expect(value.clicks!.choices.map(c => deserializeCommandIR(c.command))).toMatchObject([
    {ok:true, document:{ir:{source:"trigger t add -2"}}}, {ok:true, document:{ir:{source:"trigger t add -2"}}}, {ok:true, document:{ir:{source:"function probe:c"}}},
  ]);
  const roundtrip = deserializeCommandIR(serializeCommandIR({grammarVersion:"26.3",textFormat:"snbt",ir}));
  expect(roundtrip).toMatchObject({ok:true,document:{ir}});
});
it("names a menu line by its text before the first choice (#1392)", () => {
  const go = "click_event:{action:'run_command',command:'/trigger t'}";
  expect([
    `["",{text:'* Cellar '},{text:' ('},{text:'Hint 1',${go}},{text:') '},{text:'Hint 2',${go}}]`,
    `{text:'Tower: ',extra:['[',{text:'Go',${go}},' tail']}`,
    `[{text:'Go',${go}},' inherits']`,
    `{text:'',${go},extra:['Go']}`,
    `[{text:'(',color:red},{text:'Go',${go}},') tail']`,
  ].map(text => clickCaption(parse(`tellraw @a ${text}`)))).toEqual(["* Cellar", "Tower", "", "", ""]);
});
it("compiles legacy JSON clickEvent/value with its source grammar", () => {
  const parser = new CommandParser(ctx.parser.root,{textFormat:"json",version:"1.20.4"});
  const ir = parse('tellraw @a {"text":"old","clickEvent":{"action":"run_command","value":"/trigger t"}}',parser);
  expect(prepareClickText(ir,{...ctx,parser,sourceVersion:"1.20.4"})).toEqual([]);
  const value = ir.command!.nodes[1]!.value;
  expect(value?.kind === "text" && value.clicks?.choices).toHaveLength(1);
});
it("persists trigger enable flags and consumes only successful player triggers", () => {
  const player = {id:"p",type:"minecraft:player",name:"Probe",tags:[],position:[0,0,0] as [number,number,number],rotation:[0,0] as [number,number],dimension:"minecraft:overworld",eyeHeight:1.62};
  const host = {entities:()=>[player],readBlock:()=>undefined};
  let state = new RuntimeState(host);
  const context = {...defaultExecutionContext(),executor:player.id};
  const run = (line: string) => executeCommand(state,parse(line),undefined,context);
  expect(run("scoreboard objectives add t trigger")).toMatchObject({success:true});
  expect(run("trigger t")).toMatchObject({success:false});
  expect(run("scoreboard players enable @s t")).toMatchObject({success:true});
  const values = new Map<string,string>();
  const properties = {get:(key:string)=>values.get(key),set:(key:string,value?:string)=>{if(value===undefined)values.delete(key);else values.set(key,value);}};
  commitState(properties,state); state = restoreState(properties,host)!;
  expect(run("trigger t add -2")).toEqual({success:true,result:-2});
  expect(run("trigger t set 8")).toMatchObject({success:false});
  commitState(properties,state); state = restoreState(properties,host)!;
  expect(run("trigger t")).toMatchObject({success:false});
  expect(run("scoreboard players enable @s t")).toMatchObject({success:true});
  expect(run("trigger t set -2147483648")).toEqual({success:true,result:-2147483648});
  expect(run("scoreboard players enable @s t")).toMatchObject({success:true});
  expect(run("scoreboard players reset @s t")).toMatchObject({success:true});
  expect(run("trigger t")).toMatchObject({success:false});
});

it("builds the player /je2be:trigger input as the IR Java parses for trigger (#724)", () => {
  for (const [source, args] of [["trigger t", ["t"]], ["trigger t add -2", ["t", "add", -2]], ["trigger repr.ready_1 set 2147483647", ["repr.ready_1", "set", 2147483647]]] as const) {
    expect(triggerInputIR(...(args as unknown as [string]))).toEqual(parse(source));
    expect(bedrockTriggerInput(source)).toBe(`je2be:${source}`);
  }
  expect(triggerInputIR("a b")).toMatchObject({error: expect.any(String)});
  expect(triggerInputIR("t", "set")).toMatchObject({error: expect.any(String)});
  expect(triggerInputIR("t", "add", 2147483648)).toMatchObject({error: expect.any(String)});
  expect(bedrockTriggerInput("function a:b")).toBeUndefined();
});

it("requires OP for an execute wrapper even when its terminal is trigger", () => {
  const ir = parse(`tellraw @a {text:'wrapped',click_event:{action:'run_command',command:'/execute as @s run trigger t'}}`);
  expect(prepareClickText(ir,ctx)).toEqual([]);
  const value = ir.command!.nodes[1]!.value;
  expect(value?.kind === "text" && value.clicks?.choices[0]?.permission).toBe("operator");
});

it("routes a click command block to the writable runtime phase", async () => {
  const {compileRuntimeChain} = await import("../../converter/src/command-chains.ts");
  const source = `tellraw @a {text:'choose',click_event:{action:'run_command',command:'/trigger t'}}`;
  const result = compileRuntimeChain([{
    dimension:"minecraft:overworld",pos:[0,0,0],kind:"impulse",facing:"south",conditional:false,auto:true,trackOutput:false,command:source,
  }],ctx,"26.3","snbt",new RuntimeState(),new Map());
  expect(result).toMatchObject({deferred:"nbt",chain:{deferred:true}});
  if (!("chain" in result)) throw Error(result.reason);
  const decoded = deserializeCommandIR(result.chain.blocks[0]!.command!);
  expect(decoded).toMatchObject({ok:true});
});

it("reports unsupported click execution contexts instead of offering failing choices", () => {
  const ir = parse(`tellraw @a {text:'unavailable',click_event:{action:'run_command',command:'/execute if loaded ~ ~ ~ run function probe:a'}}`);
  expect(prepareClickText(ir,ctx)).toEqual([expect.stringContaining("文脈")]);
  const value = ir.command!.nodes[1]!.value;
  expect(value?.kind === "text" && value.clicks?.choices).toEqual([]);
});

it("builds the IR Java parses for the commands a shown text can carry (#1116)", () => {
  for (const source of ["function probe:a", "function a", "function #probe:tag", "function probe:a {by:3,name:'x y'}", "trigger t", "trigger t set -4"]) {
    expect(clickCommandIR("/" + source, "snbt"), source).toEqual(parse(source));
  }
  for (const source of ["function", "function probe:a 3", "function probe:a {by:3} x", "function probe:a with storage a:b", "trigger t set x", "trigger t set 2147483648", "say a", "op @s", ""]) {
    expect(clickCommandIR(source, "snbt"), source).toBeUndefined();
  }
});

it("offers the choices of a filled or interpreted text as it is shown (#1116)", () => {
  const click = (command: string) => `click_event:{action:'run_command',command:'${command}'}`;
  const state = new RuntimeState();
  const choices = (ir: ReturnType<typeof parse>) => {
    const shown = resolveNbtText(state, ir, defaultExecutionContext());
    if ("error" in shown) throw Error(shown.error);
    const value = shown.command!.nodes[1]!.value;
    if (value?.kind !== "text") throw Error("not text");
    return value.clicks?.choices.map(({label, permission, command, native}) => {
      const decoded = deserializeCommandIR(command);
      return [label, permission, decoded.ok && decoded.document.ir.source, native];
    });
  };
  const fill = (source: string, args: string) => {
    const template = compileMacroTemplate(ctx.parser, source, "26.3");
    if (!template.ok) throw Error(template.reason);
    prepareMacroClickText(template.ir, ctx);
    const decoded = deserializeCommandIR(serializeCommandIR({grammarVersion: "26.3", textFormat: "snbt", ir: template.ir}));
    const input = parseSnbt(args);
    if (!decoded.ok || input.type !== "compound") throw Error("bad input");
    const filled = expandMacro(decoded.document.ir, input);
    if (!filled.ok) throw Error(filled.reason);
    return choices(filled.ir);
  };
  const line = `$tellraw @a [{text:'$(name)',${click("/trigger t set $(v)")}},{text:'B',${click("/function probe:a {by:$(v)}")}},{text:'C',${click("/execute as @s run function probe:c")}}]`;
  expect(fill(line, "{name:'one',v:7}")).toEqual([
    ["one", "trigger", "trigger t set 7", undefined], ["B", "operator", "function probe:a {by:7}", undefined], ["C", "operator", "execute as @s run function probe:c", undefined],
  ]);
  // Java shows a click that fails; the form leaves it out.
  expect(fill(line, "{name:'one',v:x}")?.map(([label]) => label)).toEqual(["B", "C"]);
  expect(fill("$tellraw @a $(text)", `{text:"{text:'W',${click("/trigger t").replaceAll('"', '')}}"}`)).toEqual([["W", "trigger", "trigger t", undefined]]);
  expect(fill("$tellraw @a $(text)", `{text:"'plain'"}`)).toBeUndefined();
  executeCommand(state, parse(`data merge storage probe:s {lines:[{text:'S',${click("/function probe:s {by:2}")}},{text:'none',${click("/op @s")}}]}`), undefined, defaultExecutionContext());
  expect(choices(parse("tellraw @a {nbt:'lines[]',storage:'probe:s',interpret:true}"))).toEqual([["S", "operator", "function probe:s {by:2}", undefined]]);
  // An interpreted value without clicks leaves the choices made at conversion as they are.
  executeCommand(state, parse("data merge storage probe:s {plain:{text:'value'}}"), undefined, defaultExecutionContext());
  const fixed = parse(`tellraw @a [{text:'go ',${click("/function probe:a")}},{nbt:'plain',storage:'probe:s',interpret:true}]`);
  prepareClickText(fixed, ctx);
  expect(choices(fixed)?.map(([label]) => label)).toEqual(["go "]);
});
