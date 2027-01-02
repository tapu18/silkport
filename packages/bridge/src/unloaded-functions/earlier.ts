import { isEarlierJavaRelease } from "@je2be/core";

// The loot tables, item modifiers and conditions of the cases in the form of Java before 26.3.

type Fields = Record<string, unknown>;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [value];

/** Java 1.21 renamed the entities. */
const killers: Record<string, string> = { attacker: "killer", direct_attacker: "direct_killer", attacking_player: "killer_player" };

class Unknown extends Error {}

class Earlier {
  private readonly version: string;
  constructor(version: string) { this.version = version; }
  private before(release: string): boolean { return isEarlierJavaRelease(this.version, release); }

  private entity(name: unknown): unknown {
    if ((name === "target_entity" || name === "interacting_entity") && this.before("1.21.9")) throw new Unknown();
    return this.before("1.21") ? killers[name as string] ?? name : name;
  }
  private entities(fields: Fields): Fields {
    return Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, ["entity", "source", "target"].includes(key) && typeof value === "string" ? this.entity(value)
      : key === "count" && value && typeof value === "object" ? this.entities(value as Fields) : value]));
  }

  condition(raw: unknown): Fields {
    if (typeof raw === "string") return { condition: "minecraft:reference", name: raw };
    const { type, ...rest } = raw as Fields, fields = this.entities(rest);
    // Java 1.20.4 takes only a list.
    const { predicate } = fields as { predicate?: { items?: unknown } };
    if (predicate?.items && this.before("1.20.5")) fields.predicate = { ...predicate, items: list(predicate.items) };
    if (fields.term) fields.term = this.condition(fields.term);
    if (fields.terms) fields.terms = list(fields.terms).map(one => this.condition(one));
    if (type === "minecraft:random_chance_with_enchanted_bonus" && this.before("1.21")) return { condition: "minecraft:random_chance_with_looting", chance: 1, looting_multiplier: 0 };
    return { condition: type, ...fields };
  }

  modifier(raw: unknown): Fields {
    if (typeof raw === "string") return { function: "minecraft:reference", name: raw };
    const { type, ...rest } = raw as Fields, fields = this.parts(this.entities(rest));
    if (type === "minecraft:enchanted_count_increase" && this.before("1.21")) return { function: "minecraft:looting_enchant", count: 5 };
    if (type === "minecraft:copy_custom_data" && this.before("1.20.5")) return { function: "minecraft:copy_nbt", ...fields };
    if (type === "minecraft:copy_name" && rest.source === "attacker" && !this.before("1.21") && this.before("1.21.11")) fields.source = "attacking_entity";
    // At first it copies from the block only.
    if (type === "minecraft:copy_components" && this.before("1.21.9")) throw new Unknown();
    return { function: type, ...fields };
  }

  /** What entries, pools, tables and modifiers share. */
  private parts({ modifier, condition, ...rest }: Fields): Fields {
    return {
      ...rest, ...(rest.functions !== undefined && { functions: list(rest.functions).map(one => this.modifier(one)) }),
      ...(modifier !== undefined && { functions: list(modifier).map(one => this.modifier(one)) }),
      ...(condition !== undefined && { conditions: list(condition).map(one => this.condition(one)) }),
    };
  }
  private entry(raw: unknown): Fields {
    const { children, value, ...rest } = this.parts(raw as Fields);
    if (value && typeof value === "object" && this.before("1.20.5")) throw new Unknown();
    return { ...rest, ...(children !== undefined && { children: list(children).map(one => this.entry(one)) }),
      ...(value !== undefined && { [this.before("1.20.5") ? "name" : "value"]: typeof value === "string" ? value : this.table(value) }) };
  }
  table(raw: unknown): Fields {
    const { pools, ...rest } = this.parts(raw as Fields);
    return { ...rest, pools: list(pools).map(pool => { const { entries, ...own } = this.parts(pool as Fields); return { ...own, entries: list(entries).map(one => this.entry(one)) }; }) };
  }
}

/** Undefined when the version lacks a part. From 26.3 on, the form is the current one. */
function convert(definition: object, version: string, read: (earlier: Earlier) => Fields): object | undefined {
  if (!isEarlierJavaRelease(version, "26.3")) return definition;
  try { return read(new Earlier(version)); } catch (error) { if (error instanceof Unknown) return; throw error; }
}
export const earlierTable = (definition: object, version: string): object | undefined => convert(definition, version, earlier => earlier.table(definition));
export const earlierModifier = (definition: object, version: string): object | undefined => convert(definition, version, earlier => earlier.modifier(definition));
export const earlierCondition = (definition: object, version: string): object | undefined => convert(definition, version, earlier => earlier.condition(definition));
