import type { Container } from "@minecraft/server";

// Java keeps the items of each half of a large chest by itself; Bedrock shows both halves one container of 54 slots. Which half
// has the first 27 follows from how the chests came into the world, which no script can tell (#889), so the callers normally
// refuse large chests. A LOAD structure block places halves whose order the converter chose (#1171).

/** The part of a container that reads and writes by slot. */
export type SlotContainer = Pick<Container, "size" | "emptySlotsCount" | "getItem" | "setItem" | "clearAll">;
const HALF = 27;
let chosen: "first" | "second" | undefined;

/** Runs a write to the half of a large chest whose place among the 54 slots is known. */
export function inHalf<T>(half: "first" | "second" | undefined, run: () => T): T {
  const before = chosen;
  chosen = half;
  try { return run(); } finally { chosen = before; }
}

/** The container of one Java block: the whole container, or the known half of a large chest. Undefined for an unknown half. */
export function singleContainer(container: Container): SlotContainer | undefined {
  if (container.size <= HALF) return container;
  if (!chosen || container.size !== 2 * HALF) return;
  const from = chosen === "first" ? 0 : HALF, slots = Array.from({length: HALF}, (_, slot) => from + slot);
  return {
    size: HALF,
    get emptySlotsCount() { return slots.filter(slot => !container.getItem(slot)).length; },
    getItem: slot => container.getItem(from + slot),
    setItem: (slot, stack) => container.setItem(from + slot, stack),
    clearAll: () => { for (const slot of slots) container.setItem(slot); },
  };
}
