import type { Container } from "@minecraft/server";
import { expect, it } from "vitest";
import { inHalf, singleContainer } from "./large-chests.ts";

const container = (size: number) => {
  const slots = Array<unknown>(size).fill(undefined);
  return {slots, size, emptySlotsCount: size, getItem: (slot: number) => slots[slot], setItem: (slot: number, item: unknown) => { slots[slot] = item; }} as unknown as Container & {slots: unknown[]};
};

it("gives a half of a large chest only where its place is known (#1171)", () => {
  const large = container(54), single = container(27);
  expect([singleContainer(single), singleContainer(large)]).toEqual([single, undefined]);
  for (const half of ["first", "second"] as const) inHalf(half, () => singleContainer(large)!.setItem(1, half as never));
  expect(large.slots.flatMap((item, slot) => item ? [[slot, item]] : [])).toEqual([[1, "first"], [28, "second"]]);
  inHalf("second", () => {
    const half = singleContainer(large)!;
    expect([half.size, half.emptySlotsCount, half.getItem(1)]).toEqual([27, 26, "second"]);
    half.clearAll();
    expect(singleContainer(single)).toBe(single);
  });
  expect(large.slots.filter(item => item)).toEqual(["first"]);
  expect(singleContainer(large)).toBeUndefined();
});
