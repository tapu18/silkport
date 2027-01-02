import { lstatSync, readFileSync } from "node:fs";
import { basename } from "node:path";
import { CommandParser, readPackFormatRange, runtimeBlockTable, selectCommandGrammar } from "@je2be/core";
import { loadBlockDefaults } from "./block-defaults.ts";
import { BlockTags, readBlockTags } from "./block-tags.ts";
import { checkBlockTags, checkDamageTypes, checkFunctionCalls, checkReferences, namedDamageTags, omittedFunctions, reportNativeDelegation, resolveNativeDelegation, settleFunctionTags } from "./datapack-checks.ts";
import { newCollection, type CollectedPack, type DatapackCollection, type DatapackRewrite, type PackReader } from "./datapack-collection.ts";
import { resolveDamageTypes } from "./damage-types.ts";
import { applyOverlays, readPackMetadata, type PackEntries } from "./datapack-metadata.ts";
import { readPackFile, unreadResourceDirectory } from "./datapack-resources.ts";
import { collectEntityTypeTags } from "./entity-type-tags.ts";
import { missingGrammarGuidance } from "./grammar-guidance.ts";
import { loadGrammarTree, loadJavaGrammars, parseCommandTree } from "./java-grammars.ts";
import { applyPackFilter } from "./pack-filter.ts";
import { convertRecipes, craftedRoutes, craftingRecipe, type ConvertedRecipes } from "./recipes.ts";
import { TemplateStructures, templatePath } from "./template-structures.ts";
import { dropUnloadedFunctions, noteDefinitions, refusedLootTables } from "./unloaded-functions.ts";
import { readJavaValidationContext } from "./validation-context.ts";
import { loadVanillaRecipes } from "./vanilla-recipes.ts";
import { blocksJsonFor, overriddenGrammarVersion } from "./world-grammar.ts";
import { readDatapackDirectory, readDatapackZip } from "./zip.ts";

export { lineRejectionReasons, macroRejectionReasons, type Diagnostic } from "./datapack-diagnostics.ts";

/**
 * Preserve pack order and tag definitions, including replace and optional references.
 * `implemented` are the functions that the adopted Bedrock implementations provide.
 */
export function collectDatapacks(world: string, rewrite?: DatapackRewrite, implemented?: readonly string[]) {
  const collection = newCollection();
  const { packs, diagnostics } = collection;
  const inputs = loadInputs(world, rewrite);
  const { context, templates } = inputs;
  for (const entry of context.packOrder) if ("builtin" in entry && entry.builtin !== "vanilla") {
    diagnostics.push({ pack: entry.builtin, path: "", reason: "builtin pack not bundled" });
    collection.unknownPacks.add(entry.builtin);
  }
  for (const path of context.datapacks) readPack(path, inputs, collection);
  templates?.reportPackCollisions();

  // Before what the lines name resolves: nothing of a function that Java does not load counts.
  const refusedLoot = refusedLootTables(collection.lootNeeds);
  const macroReferences = collection.loadSites.length ? dropUnloadedFunctions(collection, loadVanillaRecipes(), rewrite !== undefined) : undefined;

  const converted = rewrite && collection.recipeSources.size ? convertRecipes(collection.recipeSources, collection.itemTags, rewrite.mappings, loadVanillaRecipes(), collection.blockedRecipes) : undefined;
  for (const problem of converted?.problems ?? []) diagnostics.push(problem);
  if (rewrite) resolveCrafts(collection, converted?.recipes.known ?? {}, rewrite);
  resolveUnlocks(collection, rewrite && (converted?.recipes.known ?? {}));
  for (const { report } of collection.recipeLines) report(converted?.recipes.known ?? {});
  const blockTags = new BlockTags(() => readBlockTags(context, inputs.worldGrammar, collection.tagPacks), rewrite?.mappings);
  const native = resolveNativeDelegation(collection, blockTags, converted?.recipes.known);
  settleFunctionTags(collection);
  const entityTypeTags = collectEntityTypeTags(context, inputs.worldGrammar, collection.tagPacks, diagnostics);
  checkBlockTags(blockTags, collection);
  const damage = resolveDamageTypes(context, inputs.worldGrammar, collection.tagPacks, namedDamageTags(collection), diagnostics);
  checkDamageTypes(damage, collection);
  checkReferences(collection);
  checkFunctionCalls(collection, implemented);
  const nativeLines = reportNativeDelegation(native, collection);

  const { macroBlocks } = collection;
  return {
    packs, templates, blockTags, functionSites: collection.functionSites, omittedFunctions: omittedFunctions(collection), lootProblems: collection.lootProblems, ...(converted && {recipes: converted.recipes}), ...(collection.blockedRecipes.size && {blockedRecipes: [...collection.blockedRecipes]}),
    ...((entityTypeTags || Object.keys(damage.tags).length) && {registryTags: {...(entityTypeTags && {entity_type: entityTypeTags}), ...(Object.keys(damage.tags).length && {damage_type: {tags: damage.tags}})}}),
    ...(Object.keys(damage.types).length && {damageTypes: damage.types}),
    ...(macroReferences && {macroReferences}), ...(refusedLoot.size && {refusedLootTables: refusedLoot}),
    ...(rewrite && {craftedRoutes: (needs: ReadonlySet<string> | "all") => craftedRoutes(needs, { sources: collection.recipeSources, known: converted?.recipes.known ?? {}, blocked: collection.blockedRecipes, mappings: rewrite.mappings, vanilla: loadVanillaRecipes() })}),
    nativeCommands: [...native.commands].filter((entry): entry is [string, string] => entry[1] !== null),
    ...(rewrite && macroBlocks.size ? { macroBlocks: runtimeBlockTable(macroBlocks.keys(), rewrite.mappings, id => macroBlocks.get(id)?.(id)) } : {}),
    report: { functions: packs.reduce((n, p) => n + Object.keys(p.functions).length, 0), omitted: [...collection.omitted].sort(), nativeLines, diagnostics,
      ...(converted && {recipes: {converted: converted.recipes.files.map(([id]) => id), unsupported: converted.problems.filter(problem => problem.reason === "recipe unsupported").length}}) },
  };
}

/** Give each `recipe_crafted` criterion the recipes it names, or the reason why it is never met (#1633). */
function resolveCrafts({ packs, recipeSources, diagnostics }: DatapackCollection, known: ConvertedRecipes["known"], { mappings }: DatapackRewrite): void {
  for (const pack of packs) for (const [id, { triggers = {} }] of Object.entries(pack.advancements ?? {})) for (const [criterion, trigger] of Object.entries(triggers)) {
    if ("reason" in trigger || !trigger.recipes) continue;
    const reasons: string[] = [], crafts: NonNullable<typeof trigger.crafts> = {};
    for (const recipe of trigger.recipes) {
      const craft = craftingRecipe(recipe, recipeSources, known, mappings, loadVanillaRecipes());
      if (typeof craft === "string") reasons.push(craft);
      else crafts[recipe] = craft;
    }
    const met = Object.keys(crafts).length > 0;
    if (met) trigger.crafts = crafts;
    else triggers[criterion] = { reason: reasons.join("; ") };
    if (reasons.length) diagnostics.push({ pack: pack.name, path: id, reason: met ? "advancement trigger approximated" : "advancement trigger unsupported", error: `${criterion}: ${reasons.join("; ")}` });
  }
}

/**
 * Leave each advancement the recipes to unlock that the output pack has, and report those it lacks (#1097). Java passes
 * over a recipe that no pack defines. Without `known`, no recipe was read.
 */
function resolveUnlocks({ packs, diagnostics }: DatapackCollection, known: ConvertedRecipes["known"] | undefined): void {
  for (const pack of packs) for (const [id, definition] of Object.entries(pack.advancements ?? {})) {
    const { recipes = [] } = definition;
    const kept = recipes.filter(recipe => known && Object.hasOwn(known, recipe) && known[recipe]);
    const lost = recipes.filter(recipe => !known || Object.hasOwn(known, recipe) && !known[recipe]);
    if (kept.length) definition.recipes = kept;
    else delete definition.recipes;
    if (lost.length) diagnostics.push({ pack: pack.name, path: id, reason: "advancement recipe reward unsupported", error: lost.join(", ") });
  }
}

/** What every pack of the world is read with. */
function loadInputs(world: string, rewrite: DatapackRewrite | undefined) {
  const context = readJavaValidationContext(world);
  const templates = rewrite && (rewrite.templates ?? new TemplateStructures(rewrite.mappings));
  const grammars = loadJavaGrammars();
  // An explicit --commands applies to every pack, read as the same version as the command blocks (#843).
  const commandsJson = rewrite?.overrides?.commandsJson;
  const version = commandsJson ? overriddenGrammarVersion(grammars, context.dataVersion, commandsJson) : undefined;
  const tree = commandsJson && version ? parseCommandTree(readFileSync(commandsJson, "utf8")) : undefined;
  return {
    context, rewrite, templates, grammars, explicit: commandsJson ? { version, tree } : undefined,
    worldGrammar: grammars.find(grammar => grammar.dataVersion === context.dataVersion),
  };
}
type Inputs = ReturnType<typeof loadInputs>;

function readPack(path: string, inputs: Inputs, collection: DatapackCollection): void {
  const name = basename(path);
  const entries: PackEntries = lstatSync(path).isDirectory() ? readDatapackDirectory(path) : readDatapackZip(path);
  const metadata = readPackMetadata(entries);
  applyPackFilter(name, metadata, inputs.context.dataVersion, loadVanillaRecipes, collection);
  applyOverlays(name, metadata, entries, inputs.grammars, inputs.context.dataVersion, collection);
  for (const key of entries.keys()) {
    const [, namespace, path] = /^data\/([^/]+)\/(.*[^/])$/.exec(key) ?? [];
    if (namespace && path) collection.lowerFiles.push({ namespace, path });
  }
  const reader = openPack(name, metadata, inputs, collection);
  noteDefinitions(entries, reader?.grammar.source.functionDirectory, collection.definitions);
  if (!reader) { skipPack(name, entries, inputs, collection); return; }
  collection.tagPacks.push({name, entityTypeTags: reader.entityTypeTags, blockTags: reader.blockTags, damageTypes: reader.damageTypes, damageTypeTags: reader.damageTypeTags});
  for (const [key, bytes] of [...entries].sort(([a], [b]) => a.localeCompare(b))) readPackFile(reader, key, bytes);
  collection.packs.push(reader.pack);
}

/** Choose the pack's grammar. Without one, the pack is reported and cannot be read. */
function openPack(name: string, metadata: unknown, { context, rewrite, templates, grammars, explicit, worldGrammar }: Inputs, collection: DatapackCollection): PackReader | undefined {
  // Java reads every enabled pack with the world's version, whatever its pack.mcmeta declares (#629).
  // The pack's own range is only a fallback for worlds without a DataVersion.
  const range = context.dataVersion === undefined ? readPackFormatRange(metadata) : undefined;
  const selection = selectCommandGrammar(grammars, context.dataVersion !== undefined ? { dataVersion: context.dataVersion } : range ? { packFormatRange: range } : {});
  const installed = selection.ok ? selection.grammar : undefined;
  const grammar = explicit ? explicit.version : installed;
  if (!grammar) {
    const reason = context.dataVersion !== undefined || range ? selection.ok ? "" : selection.reason : "invalid pack format";
    collection.diagnostics.push({ pack: name, path: "pack.mcmeta", reason, ...(reason === "unavailable" && { error: missingGrammarGuidance({ dataVersion: context.dataVersion, packFormatRange: range }) }) });
    return;
  }
  const parser = new CommandParser(explicit?.tree ?? loadGrammarTree(installed!), grammar);
  const nativeContext = rewrite ? {
    parser, sourceVersion: grammar.version, mappings: rewrite.mappings,
    blockDefaults: loadBlockDefaults(blocksJsonFor(grammar, rewrite.blocksJson, rewrite.overrides)),
    ...(templates && {placeTemplate: templates.rewrite}), ...(rewrite.savedMaps && {savedMaps: rewrite.savedMaps}), ...(rewrite.packTexts && {packTexts: rewrite.packTexts}),
  } : undefined;
  const nativeLines: PackReader["nativeLines"] = [];
  if (nativeContext) collection.pendingNative.push({pack: name, context: nativeContext, sites: nativeLines});
  const pack: CollectedPack = { name, grammar: grammar.version, functions: {}, tags: {} };
  const templateDirectory = (worldGrammar ?? installed ?? grammar).source.functionDirectory === "functions" ? "structures" : "structure";
  return { name, grammar, parser, pack, entityTypeTags: {}, blockTags: {}, damageTypes: {}, damageTypeTags: {}, collection, rewrite, nativeContext, nativeLines, templates, templateDirectory };
}

/**
 * Nothing in the pack can be read: one diagnostic stands for all of it (#772). The empty entries keep
 * the pack order that `packOrder` indexes.
 */
function skipPack(name: string, entries: PackEntries, { templates }: Inputs, { packs, tagPacks, omitted, unreadFunctions }: DatapackCollection): void {
  packs.push({ name, functions: {}, tags: {} });
  tagPacks.push({ name, entityTypeTags: {}, blockTags: {}, damageTypes: {}, damageTypeTags: {} });
  for (const key of entries.keys()) {
    const [, namespace, path, tag] = /^data\/([^/]+)\/(?:functions?\/(.*)\.mcfunction|tags\/functions?\/(.*)\.json)$/.exec(key) ?? [];
    if ((path ?? tag) !== undefined) unreadFunctions.add(tag !== undefined ? `#${namespace}:${tag}` : `${namespace}:${path}`);
    if (templates && templatePath.test(key)) continue;
    if (/^data\/[^/]+\/(?:predicates?|loot_tables?|advancements?|recipes?|damage_type|tags\/(?:functions?|entity_types?|blocks?|damage_type))\//.test(key)) continue;
    const directory = unreadResourceDirectory(key);
    if (directory) omitted.add(directory);
  }
}
