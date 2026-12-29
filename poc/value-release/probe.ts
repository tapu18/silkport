// 参照の切れた値を、エンジンが次の tick までに放すか、循環を集めるまで持ち続けるかを、形ごとに数える（#1927）。
import { ItemStack, system } from "@minecraft/server";
import { copyNbt, nbt, nbtOrigin, setNbtOrigin, type ExecutionHost } from "@je2be/core/host";
import { PredicateState } from "../../packages/core/src/runtime/predicates.ts";

const COUNT = 50;
const weak = new WeakMap<object, unknown>();
type Step = (n: number) => object;

/** Each uses the value and drops every reference to it before it returns. */
const shapes: Record<string, (value: object) => unknown> = {
  "no reference": value => ({value}).value,
  "WeakMap key": value => weak.set(value, 1).has(value),
  "WeakMap value, key gone": value => { const key = {}; return weak.set(key, value).get(key); },
  "object that refers to itself": value => { const one: {value: object; self?: object} = {value}; one.self = one; return one; },
  "closure that calls itself": value => { const step: Step = n => n ? step(n - 1) : value; return step(2); },
  "closure that gets itself as an argument": value => {
    type Self = (n: number, again: Self) => object;
    const step: Self = (n, again) => n ? again(n - 1, again) : value;
    return step(2, step);
  },
  "generator run to its end": value => [...(function* () { yield value; })()],
  // The product's own code.
  "product: origin of an item's NBT": value => { const tag = nbt.compound({}); setNbtOrigin(tag, value); return nbtOrigin(copyNbt(tag)); },
  "product: predicate": value => new PredicateState().evaluateValue({kind: "not", term: {kind: "random", chance: 0}},
    {position: [0, 0, 0], rotation: [0, 0], dimension: "minecraft:overworld"}, {random: () => value ? 0.5 : 0} as unknown as ExecutionHost),
};

system.runTimeout(() => {
  const refs = Object.entries(shapes).map(([name, use]) => [name, Array.from({length: COUNT}, () => {
    const value = new ItemStack("minecraft:stone");
    if (!use(value)) throw Error(name);
    return new WeakRef(value);
  })] as const);
  system.runTimeout(() => console.warn("RELEASE " + JSON.stringify(Object.fromEntries(refs.map(([name, list]) => [name, list.filter(ref => ref.deref()).length])))), 2);
}, 20);
