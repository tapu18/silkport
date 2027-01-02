// Damage types that data packs define, and the damage type tags of commands and advancements (#1207).
import { changedDamageType, changedJavaDamageTypes, damageScalings, mergeTagDefinitions, packDamageType, resolveRegistryTags, type DamageProperties, type DamageType, type FunctionTagEntry } from "@je2be/core";
import type { Diagnostic } from "./datapack-diagnostics.ts";
import { javaTagFiles, vanillaDefinitions } from "./entity-type-tags.ts";
import type { JavaGrammarInstallation } from "./java-grammars.ts";
import type { JavaValidationContext } from "./validation-context.ts";

export const damageTypePath = /^data\/([a-z0-9_.-]+)\/(damage_type)\/([a-z0-9_./-]*)\.json$/;
export const damageTypeTagPath = /^data\/([a-z0-9_.-]+)\/tags\/(damage_type)\/([a-z0-9_./-]*)\.json$/;

/** `scaling` of a definition, the only field that changes the damage. Throws for a file that Java rejects. */
export function readDamageScaling(bytes: Uint8Array): string {
  const {scaling, message_id: message, exhaustion} = JSON.parse(Buffer.from(bytes).toString("utf8")) as Record<string, unknown>;
  if (typeof scaling !== "string" || !damageScalings.includes(scaling)) throw Error(`invalid scaling ${JSON.stringify(scaling)}`);
  if (typeof message !== "string" || typeof exhaustion !== "number") throw Error("message_id and exhaustion are required");
  return scaling;
}

type PackDefinitions = {name: string; damageTypes: Record<string, unknown>; damageTypeTags: Record<string, unknown>};
export type DamageTypes = { types: Record<string, DamageType>; tags: Record<string, string[]> };

/** Merge the vanilla and pack definitions in the world's pack order, as Java does, and choose how the runtime deals each type. */
export function resolveDamageTypes(context: JavaValidationContext, grammar: JavaGrammarInstallation | undefined, packs: readonly PackDefinitions[], namedTags: readonly string[], diagnostics: Diagnostic[]): DamageTypes {
  const result: DamageTypes = {types: changedJavaDamageTypes(context.dataVersion), tags: {}};
  const own = packs.flatMap(pack => [...Object.keys(pack.damageTypes), ...Object.keys(pack.damageTypeTags)]);
  if (!own.length && !namedTags.length) return result;
  const files = javaTagFiles(context, grammar);
  if (!files || files.missing) {
    diagnostics.push({pack: "vanilla", path: "", reason: "damage types unavailable", error: files ? `Java ${files.version}: server.jar or registries.json missing` : "the Java version of the world is unknown"});
    return result;
  }
  const vanilla = {
    types: vanillaDefinitions(files.jar, files.version, damageTypePath, readDamageScaling) as Record<string, string>,
    tags: vanillaDefinitions(files.jar, files.version, damageTypeTagPath),
  };
  const types = new Map<string, {scaling: string; pack: string}>(), definitions = new Map<string, FunctionTagEntry[]>(), sources = new Map<string, string>();
  for (const entry of context.packOrder) {
    if ("builtin" in entry && entry.builtin !== "vanilla") continue;
    const pack = "builtin" in entry ? {name: "vanilla", damageTypes: vanilla.types, damageTypeTags: vanilla.tags} : packs[entry.datapack]!;
    for (const [id, scaling] of Object.entries(pack.damageTypes)) types.set(id, {scaling: scaling as string, pack: pack.name});
    mergeTagDefinitions(definitions, pack.damageTypeTags);
    for (const id of Object.keys(pack.damageTypeTags)) sources.set(id, pack.name);
  }
  const resolved = resolveRegistryTags(definitions, id => types.has(id), id => diagnostics.push({pack: sources.get(id)!, path: id, reason: "damage type tag not loaded", error: "cycle"}));
  for (const {id, missing} of resolved.skipped) diagnostics.push({pack: sources.get(id)!, path: id, reason: "damage type tag not loaded", error: missing.join(", ")});
  for (const id of namedTags) if (resolved.tags.has(id)) result.tags[id] = resolved.tags.get(id)!;

  const before = new Map<string, FunctionTagEntry[]>();
  mergeTagDefinitions(before, vanilla.tags);
  const tagsBefore = resolveRegistryTags(before, id => Object.hasOwn(vanilla.types, id), () => {}).tags;
  const properties = (id: string, scaling: string, tags: ReadonlyMap<string, readonly string[]>): DamageProperties =>
    ({scaling, tags: new Set([...tags].flatMap(([tag, members]) => members.includes(id) ? [tag] : []))});
  for (const [id, {scaling, pack}] of [...types].sort(([a], [b]) => a < b ? -1 : 1)) {
    const now = properties(id, scaling, resolved.tags), java = Object.hasOwn(vanilla.types, id);
    const dealt = java ? changedDamageType(id, properties(id, vanilla.types[id]!, tagsBefore), now) : packDamageType(now);
    if (!dealt) continue;
    result.types[id] = dealt.type;
    diagnostics.push({pack: java && pack === "vanilla" ? packs.findLast(({damageTypeTags}) => Object.keys(damageTypeTags).length)!.name : pack, path: id, reason: "damage type approximated",
      error: [`${id}: BE の原因 ${dealt.type.cause} で与える`, ...java ? ["変えた性質は damage コマンドにだけ効き、ゲーム自身が与えるダメージには効かない"] : [], ...dealt.losses].join("。")});
  }
  return result;
}
