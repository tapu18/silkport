import { deserializeStorage, interactionSizeEvent } from "@je2be/core";
import { visitSerializedCommands } from "./serialized-commands.ts";

const interactionIds = new Set(["interaction", "minecraft:interaction", "je2be:interaction"]);
/** Necessary words of the commands read below: `summon interaction`, and `data ... entity` writing a width or height. */
const maySizeInteraction = (serialized: string): boolean =>
  serialized.includes("summon") && serialized.includes("interaction")
  || serialized.includes("data") && serialized.includes("entity") && (serialized.includes("width") || serialized.includes("height"));

/** The type that an interaction runs as is clicked where vanilla's own box is, unless its hit box is given (#1864). */
const box = (width: number, height: number) => ({
  "minecraft:collision_box": {width, height},
  "minecraft:custom_hit_test": {hitboxes: [{width, height, pivot: [0, height / 2, 0]}]},
});

/**
 * Collect the (width, height) pairs interactions can take: placed interaction NBT and literal `summon interaction`
 * give exact pairs (missing axis = Java default 1). Literal `data` writes to an entity's width or height alone
 * change one axis, so only those values are combined with the other axis values already known.
 * Other NBT (displays, storage, unrelated commands) is ignored.
 */
export function interactionDefinition(input: {placed: (string | undefined)[]; commands: unknown[]}) {
  const pairs = new Map<string, [number, number]>();
  const dynamicWidths = new Set<number>(), dynamicHeights = new Set<number>();
  const size = (tag: any): number | undefined => {
    const value = tag?.value;
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.fround(value) : undefined;
  };
  const addPair = (width: number, height: number) => pairs.set(interactionSizeEvent(width, height), [width, height]);
  /** A compound written to an interaction: both axes fixed together; a lone axis is dynamic. */
  function addCompound(compound: any, summoned: boolean) {
    if (!(compound?.value instanceof Map)) return;
    const width = size(compound.value.get("width")), height = size(compound.value.get("height"));
    if (summoned || (width !== undefined && height !== undefined)) addPair(width ?? 1, height ?? 1);
    else if (width !== undefined) dynamicWidths.add(width);
    else if (height !== undefined) dynamicHeights.add(height);
  }
  function command({name, nodes = []}: {name: string; nodes?: any[]}) {
    if (name === "summon") {
      const id = nodes.find(n => n.value?.kind === "resource")?.value.id;
      if (interactionIds.has(id)) addCompound(nodes.find(n => n.value?.kind === "nbt")?.value.value, true);
    } else if (name === "data" && nodes.some(n => n.kind === "literal" && n.name === "entity")) {
      // Literal data modify/merge on an entity; execute store cannot enumerate dynamic results.
      const path = nodes.find(n => n.value?.kind === "nbtPath")?.value.path;
      const tag = nodes.find(n => n.value?.kind === "nbt")?.value.value;
      if (path?.length === 1 && path[0].kind === "key" && (path[0].key === "width" || path[0].key === "height")) {
        const value = size(tag);
        if (value !== undefined) (path[0].key === "width" ? dynamicWidths : dynamicHeights).add(value);
      } else if (!path?.length) addCompound(tag, false);
    }
  }
  addPair(1, 1);
  for (const encoded of input.placed) if (encoded) addCompound(deserializeStorage(encoded), true);
  visitSerializedCommands(input.commands, maySizeInteraction, command);
  const widths = new Set([...pairs.values()].map(([w]) => w).concat([...dynamicWidths]));
  const heights = new Set([...pairs.values()].map(([, h]) => h).concat([...dynamicHeights]));
  for (const width of dynamicWidths) for (const height of heights) addPair(width, height);
  for (const height of dynamicHeights) for (const width of widths) addPair(width, height);

  const component_groups: Record<string, unknown> = {}, events: Record<string, unknown> = {"je2be:clicked": {}};
  const groups = [...pairs.keys()].map(event => event.slice(6));
  for (const [event, [width, height]] of pairs) {
    const group = event.slice(6);
    component_groups[group] = box(width, height);
    events[event] = {sequence: [{remove: {component_groups: groups}}, {add: {component_groups: [group]}}]};
  }
  return {format_version: "1.21.0", "minecraft:entity": {
    // Players can place blocks where this vanilla type is, and still click it (#1816). `llama_spit` takes the clicks up to a
    // block around its box, and so those meant for the interaction beside it, and `balloon` pops when something hits it (#1864).
    description: {identifier: "je2be:interaction", runtime_identifier: "minecraft:shulker_bullet", is_spawnable: false, is_summonable: true},
    components: {
      ...box(1, 1),
      "minecraft:physics": {has_gravity: false, has_collision: false},
      "minecraft:persistent": {}, "minecraft:health": {value: 20, max: 20},
      // Explosions neither move nor remove one in Java (#1742).
      "minecraft:knockback_resistance": {value: 1}, "minecraft:damage_sensor": {triggers: [{cause: "all", deals_damage: false}]},
      "minecraft:interact": {interactions: [{on_interact: {event: "je2be:clicked"}, swing: false}]},
    }, component_groups, events,
  }};
}
