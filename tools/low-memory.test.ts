import { expect, it } from "vitest";
import { LOW_MEMORY_MB, memoryCell, memoryShort, parseMemory, watchMemory, type MemorySample } from "./low-memory.ts";

it("reads the memory that is available, not the unused part, and the count of the OOM killer", () => {
  expect(parseMemory("MemTotal:        8049844 kB\nMemFree:          216020 kB\nMemAvailable:    2097152 kB\nSwapTotal:       2097152 kB\nSwapFree:          10240 kB\n", "pswpin 5\noom_kill 83\n"))
    .toEqual({ availableMb: 2048, swapFreeMb: 10, oomKills: 83 });
  expect(() => parseMemory("MemTotal: 1 kB\n", "")).toThrow("MemAvailable");
});

it("keeps the lowest values in between, and counts only the kills since the start", async () => {
  const samples: (MemorySample | undefined)[] = [
    { availableMb: 3000, swapFreeMb: 100, oomKills: 83 }, { availableMb: 700, swapFreeMb: 50, oomKills: 83 }, undefined, { availableMb: 2000, swapFreeMb: 0, oomKills: 84 },
  ];
  let left = samples.length;
  const watch = watchMemory(() => samples[samples.length - Math.max(1, left--)], 1);
  await expect.poll(() => left).toBeLessThan(1);
  expect(watch.stop()).toEqual({ availableMb: 700, swapFreeMb: 0, oomKills: 1 });
  expect(watchMemory(() => undefined).stop()).toBeUndefined();
});

it("marks little free memory or a kill, but not a full swap or a run without a record", () => {
  const low = { availableMb: LOW_MEMORY_MB, swapFreeMb: 0, oomKills: 0 };
  expect(memoryShort(low)).toBe(false);
  expect(memoryShort({ ...low, availableMb: LOW_MEMORY_MB - 1 })).toBe(true);
  expect(memoryShort({ ...low, oomKills: 1 })).toBe(true);
  expect(memoryShort(undefined)).toBe(false);
  expect([memoryCell({ ...low, oomKills: 2 }), memoryCell(undefined)]).toEqual([`${LOW_MEMORY_MB} / 0（OOM killer 2 回）`, "—"]);
});
