/** What the animation controllers watch. `query` is Molang; the script side of each is in probe.ts. */
export const playerStates = {
  gliding: "query.is_gliding",
  in_water: "query.is_in_water",
  in_lava: "query.is_in_lava",
  sneaking: "query.is_sneaking",
  blocking: "query.blocking",
} as const;
export const standInStates = {
  in_water: "query.is_in_water",
  in_lava: "query.is_in_lava",
  on_fire: "query.is_on_fire",
} as const;
export const hunterStates = { has_target: "query.has_target" } as const;

type States = Readonly<Record<string, string>>;

/** One controller per state. Each change goes to the script by a tag, by a script event and by an entity property. */
export function controllers(kind: string, states: States) {
  return {
    format_version: "1.10.0",
    animation_controllers: Object.fromEntries(Object.entries(states).map(([name, query]) => {
      const report = (on: boolean) => [`/tag @s ${on ? "add" : "remove"} seen_${name}`, `/scriptevent probe:molang ${name} ${on}`, `@s probe:${name}_${on ? "on" : "off"}`];
      return [`controller.animation.probe_${kind}.${name}`, {
        initial_state: "off",
        states: {
          off: {transitions: [{on: query}]},
          on: {on_entry: report(true), on_exit: report(false), transitions: [{off: `!${query}`}]},
        },
      }];
    })),
  };
}

/** Adds the controllers, and the properties and events they use, to an entity definition. */
export function watch(definition: any, kind: string, states: States) {
  const result = structuredClone(definition), entity = result["minecraft:entity"], names = Object.keys(states);
  const added = {
    properties: Object.fromEntries(names.map(name => [`probe:${name}`, {type: "bool", default: false}])),
    animations: Object.fromEntries(names.map(name => [`probe_${name}`, `controller.animation.probe_${kind}.${name}`])),
  };
  for (const [key, value] of Object.entries(added)) entity.description[key] = {...entity.description[key], ...value};
  entity.description.scripts = {...entity.description.scripts, animate: [...entity.description.scripts?.animate ?? [], ...names.map(name => `probe_${name}`)]};
  entity.events = {...entity.events, ...Object.fromEntries(names.flatMap(name => [true, false].map(on =>
    [`probe:${name}_${on ? "on" : "off"}`, {set_property: {[`probe:${name}`]: on}}])))};
  return result;
}
