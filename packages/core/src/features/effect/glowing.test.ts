import { expect, it } from "vitest";
import { addLayer, elapseLayers, type EffectLayer, type EffectLayers } from "./layers.ts";
import { clearGlowing, glowingDisplayLoss, glowingRuntime, isGlowingCommand } from "./glowing.ts";
import { RuntimeState } from "../../runtime/command.ts";
import { runtimeCommandRejection } from "../../runtime/runtime-command.ts";
import { defaultExecutionContext, type RuntimeEntity } from "../../runtime/context.ts";
import type { CommandIR } from "../../command/parser.ts";

const layer = (amplifier: number, duration: number, visible = true): EffectLayer => ({amplifier, duration, visible});
const add = (...given: EffectLayer[]): EffectLayers => given.reduce<EffectLayers>((layers, next) => addLayer(layers, next).layers, []);
const pairs = (layers: EffectLayers) => layers.map(({amplifier, duration}) => [amplifier, duration]);

it("counts a stronger or longer effect, and a change of the particles, as a change (#2204)", () => {
  const changed = (before: EffectLayer, given: EffectLayer) => addLayer([before], given).changed;
  expect([changed(layer(1, 60), layer(1, 61)), changed(layer(1, 60), layer(2, 10)), changed(layer(1, 60), layer(1, -1)), changed(layer(0, -1), layer(1, 10)), changed(layer(1, 60), layer(0, 10, false))]).toEqual([true, true, true, true, true]);
  expect([changed(layer(1, 60), layer(1, 60)), changed(layer(1, 60), layer(1, 59)), changed(layer(1, 60), layer(0, 90)), changed(layer(1, -1), layer(1, -1)), changed(layer(1, -1), layer(1, 90))]).toEqual([false, false, false, false, false]);
});

it("keeps a weaker effect that lasts longer, and brings it back (#2204)", () => {
  for (const layers of [add(layer(0, 60), layer(2, 20)), add(layer(2, 20), layer(0, 60))]) {
    expect(pairs(layers)).toEqual([[2, 20], [0, 60]]);
    expect(pairs(elapseLayers(layers, 19))).toEqual([[2, 1], [0, 41]]);
    expect(pairs(elapseLayers(layers, 20))).toEqual([[0, 40]]);
    expect(elapseLayers(layers, 60)).toEqual([]);
  }
  expect(pairs(elapseLayers(add(layer(0, -1), layer(1, 20)), 1000))).toEqual([[0, -1]]);
  // The next one is over by then, and ends the one below it too.
  const buried = add(layer(0, 200), layer(1, 40), layer(2, 20), layer(3, 100));
  expect(pairs(buried)).toEqual([[3, 100], [1, 40], [0, 200]]);
  expect(elapseLayers(buried, 100)).toEqual([]);
});

const literal = (name: string) => ({kind: "literal", name, start: 0, end: 0}) as never;
const argument = (name: string, value: object) => ({kind: "argument", name, start: 0, end: 0, value}) as never;
const all = argument("targets", {kind: "selector", selector: {variable: "e", arguments: []}});
const glowing = argument("effect", {kind: "resource", id: "minecraft:glowing", tag: false});
const line = (...nodes: never[]): CommandIR => ({source: "effect", context: [], command: {name: "effect", nodes}});

function world(types: Record<string, string>, effects: readonly string[] = []) {
  const glows = new Map<string, EffectLayers>();
  const entities = Object.entries(types).map(([id, type], x): RuntimeEntity => ({id, type: `minecraft:${type}`, tags: [], dimension: "minecraft:overworld", position: [x, 0, 0], rotation: [0, 0], eyeHeight: 1}));
  const state = new RuntimeState({
    entities: () => entities, readBlock: () => undefined, readGlowing: id => glows.get(id) ?? [], writeGlowing: (id, layers) => { glows.set(id, layers); },
    anyGlowing: () => [...glows.values()].some(layers => layers.length), hasEffects: id => effects.includes(id),
  });
  const run = (...nodes: never[]) => glowingRuntime.execute(state, line(...nodes), defaultExecutionContext());
  return {state, glows, run};
}
const nothing = {success: false, error: "the effect changed no entity"};

it("gives and clears the glow of living entities, and counts those that changed (#2204)", () => {
  const {glows, run} = world({a: "cow", b: "armor_stand", marker: "marker", dragon: "ender_dragon", wither: "wither"});
  expect(run(literal("give"), all, glowing)).toEqual({success: true, result: 2});
  expect(glows.get("a")).toEqual([layer(0, 600)]);
  expect(run(literal("give"), all, glowing, argument("seconds", {kind: "number", value: 30}))).toEqual(nothing);
  expect(run(literal("give"), all, glowing, literal("infinite"), argument("amplifier", {kind: "number", value: 3}), argument("hideParticles", {kind: "bool", value: true}))).toEqual({success: true, result: 2});
  expect(glows.get("b")).toEqual([layer(3, -1, false)]);
  expect(run(literal("clear"), all, glowing)).toEqual({success: true, result: 2});
  expect(run(literal("clear"), all, glowing)).toEqual(nothing);
});

it("clears the glow with every other effect, and counts each entity once (#2204)", () => {
  const {state, glows, run} = world({a: "cow", b: "cow", c: "cow", marker: "marker"}, ["b", "c"]);
  const clear = line(literal("clear"), all).command!, context = defaultExecutionContext();
  expect(clearGlowing(state, clear, context, false)).toBeUndefined();
  run(literal("give"), all, glowing);
  glows.set("c", []);
  expect(clearGlowing(state, clear, context, true)!({success: false, error: "Bedrock had nothing to clear"})).toEqual({success: true, result: 3});
  expect(state.host!.anyGlowing!()).toBe(false);
  glows.set("a", [layer(0, 9)]);
  expect(clearGlowing(state, clear, context, false)).toBeUndefined();
  expect(glows.get("a")).toEqual([]);
});

it("warns where the glow is given, and leaves other effects to Bedrock (#2204)", () => {
  const assess = (...nodes: never[]) => glowingRuntime.assess({status: "parsed", ir: line(...nodes)});
  expect(assess(literal("give"), all, glowing)).toMatchObject({status: "runtime", warnings: [glowingDisplayLoss]});
  expect(assess(literal("clear"), all, glowing)).toMatchObject({status: "runtime", warnings: []});
  expect(assess(literal("clear"), all).status).toBe("unsupported");
  expect(runtimeCommandRejection(line(literal("clear"), all))).toBeUndefined();
});

it("does not take an effect tag of the same name for the effect (#2191)", () => {
  const tag = argument("effect", {kind: "resource", id: "minecraft:glowing", tag: true});
  expect([glowing, tag].map(effect => isGlowingCommand(line(literal("give"), all, effect).command))).toEqual([true, false]);
});
