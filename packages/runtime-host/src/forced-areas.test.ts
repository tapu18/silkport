import { beforeEach, expect, it, vi } from "vitest";

/** Bedrock's areas: names stay taken until the tick is over (`forced-areas.servers.test.ts`). */
const bedrock = vi.hoisted(() => {
  const system = {currentTick: 0};
  const areas = new Map<string, {removed?: number}>();
  const live = (key: string) => { const area = areas.get(key); return area && (area.removed === undefined || area.removed === system.currentTick) ? area : undefined; };
  const commands: string[] = [];
  const run = (dimension: string, command: string): number => {
    commands.push(command);
    const words = command.split(" "), key = `${dimension} ${words.at(-1)}`;
    if (words[1] === "remove_all") {
      const own = [...areas].filter(([name]) => name.startsWith(`${dimension} `) && live(name));
      for (const [, area] of own) area.removed ??= system.currentTick;
      return own.length ? 1 : 0;
    }
    const area = live(key);
    if (words[1] === "remove") { if (area) area.removed ??= system.currentTick; return area ? 1 : 0; }
    if (area || [...areas.values()].filter(({removed}) => removed === undefined).length >= 10) return 0;
    areas.set(key, {});
    return 1;
  };
  return {system, areas, commands, run, names: () => [...areas].filter(([, {removed}]) => removed === undefined).map(([name]) => name)};
});
vi.mock("@minecraft/server", () => ({system: bedrock.system, world: {getDimension: (id: string) => ({runCommand: (command: string) => ({successCount: bedrock.run(id, command)})})}}));

let runTickingArea: typeof import("./forced-areas.ts").runTickingArea;
/** A restart of the scripts: the areas stay. */
const restart = async () => { vi.resetModules(); ({runTickingArea} = await import("./forced-areas.ts")); };
beforeEach(async () => { bedrock.areas.clear(); bedrock.commands.length = 0; await restart(); });

const add = (name = "a", dimension = "overworld") => runTickingArea(dimension, `tickingarea add 0 0 0 15 0 15 ${name}`).success;
const remove = (name = "a", dimension = "overworld") => runTickingArea(dimension, `tickingarea remove ${name}`).success;
const removeAll = (dimension = "overworld") => runTickingArea(dimension, "tickingarea remove_all");
const nextTick = () => { bedrock.system.currentTick++; };

it("adds an area again in the tick that removed it, and reports each change once", () => {
  expect([add(), add(), remove(), remove(), add(), add()]).toEqual([true, false, true, false, true, false]);
  expect(bedrock.names()).toEqual(["overworld a_2"]);
  nextTick();
  expect([add(), remove(), add()]).toEqual([false, true, true]);
  expect(bedrock.names()).toEqual(["overworld a"]);
});

it("keeps an area that a tick function removes with `remove all` and adds, also after a restart", async () => {
  for (let count = 0; count < 6; count++) {
    if (count === 3) await restart();
    expect(removeAll()).toEqual({success: true, result: 0});
    expect([remove(), add(), add()]).toEqual([false, true, false]);
    expect(bedrock.names()).toHaveLength(1);
    nextTick();
  }
});

it("finds an area with another name after a restart", async () => {
  add(); remove(); add();
  nextTick();
  await restart();
  expect([remove(), remove()]).toEqual([true, false]);
  expect(bedrock.names()).toEqual([]);
});

it("notices an area that a command block removed", () => {
  add();
  bedrock.run("overworld", "tickingarea remove a");
  nextTick();
  expect(add()).toBe(true);
});

it("keeps the dimensions apart and fails at Bedrock's limit", () => {
  expect([add("a"), add("a", "nether")]).toEqual([true, true]);
  removeAll("nether");
  expect(bedrock.names()).toEqual(["overworld a"]);
  expect(Array.from({length: 10}, (_, index) => add(`b${index}`))).toEqual([...Array<boolean>(9).fill(true), false]);
});
