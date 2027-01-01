import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  child, deserializeCommandIR, deserializeStorage, displayModel, displayModelProperty, displaySummonInput,
  irTextFormat, modelDisplayKinds, nbt, prepareDisplay, serializeStorage,
  type CommandIR, type Datapacks, type DisplayModel, type ItemModelNode, type ItemModels, type ModelPlacement, type NbtCompound, type NbtTag, type PackDisplayModel, type PlacedEntity, type RuntimeChain,
} from "@je2be/core";
import { MIN_ENGINE_VERSION } from "./bedrock-target.ts";
import { copySource, DisplaySources, mayWriteSource, namedTags, writtenIds } from "./display-sources.ts";
import type { PackGeometry, ResourcePackModels } from "./resource-pack.ts";
import type { References } from "./warning-references.ts";
import { registerWorldPack, stableUuid } from "./world-packs.ts";

type Kind = typeof modelDisplayKinds[number];
export interface DisplayCommandWarning {
  area: "command_block" | "datapack";
  where: string;
  command: string;
  reason: string;
  /** 召喚する個体を選ぶ行（#1800） */
  references?: References;
}

type Command = NonNullable<CommandIR["command"]>;
type Shown = "item" | "block_state";
const shownKeys: Record<Kind, Shown> = {item_display: "item", block_display: "block_state"};

/**
 * Whether the selector of a `data` command names one type that is no display with a model (#2139). Type tags, negations
 * and a type that a macro decides can still select a display.
 */
function selectsOtherType(target: Command["nodes"][number] | undefined, macro: CommandIR["macro"]): boolean {
  if (target?.value?.kind !== "selector") return false;
  const slot = macro?.arguments.find(slot => slot.start === target.start);
  const written = (id: string) => !slot || slot.parts.some(part => typeof part === "string"
    && [...part.matchAll(/[[,\s]type\s*=\s*([\w:./-]+)\s*[,\]]/g)].some(([, type]) => type === id || `minecraft:${type}` === id));
  return target.value.selector.arguments.some(({key, negated, value}) => key === "type" && !negated && value.kind === "resource" && !value.tag
    && !modelDisplayKinds.some(kind => value.id === `minecraft:${kind}`) && written(value.id));
}

/**
 * The part of a display that a `data` command writes: the whole item or block, or only the string that names it, as in
 * `item.id`. `root` is a merge into the entity itself.
 */
function displayTarget({name, nodes}: Command, macro: CommandIR["macro"]): { kinds: Kind[]; part: "whole" | "name" | "root" } | undefined {
  if (name !== "data" || nodes[1]?.name !== "entity" || nodes[0]?.name !== "modify" && nodes[0]?.name !== "merge") return;
  if (selectsOtherType(nodes[2], macro)) return;
  const path = nodes[3]?.value?.kind === "nbtPath" ? nodes[3].value.path : [];
  const [first, ...rest] = path;
  if (!first || first.kind === "filter" && !rest.length) return {kinds: [...modelDisplayKinds], part: "root"};
  const kind = modelDisplayKinds.find(kind => first.kind === "key" && first.key === shownKeys[kind]);
  if (!kind) return;
  if (!rest.length) return {kinds: [kind], part: "whole"};
  const last = rest.at(-1)!;
  const named = last.kind === "key" && (rest.length === 1 ? last.key === "id"
    : kind === "item_display" && rest.length === 2 && rest[0]!.kind === "key" && rest[0]!.key === "components" && /^(minecraft:)?item_model$/.test(last.key));
  return named ? {kinds: [kind], part: "name"} : undefined;
}

/**
 * Necessary words of the commands read below, as `serializeCommandIR` writes them: `summon`, and `data` writing an item
 * or block state, or merging a copy into the entity itself (`{}`). Decoding the other lines took seconds on the largest map (#936).
 */
const mayShowModel = (serialized: string): boolean => serialized.includes('"summon"')
  || serialized.includes('"data"') && (serialized.includes('"item"') || serialized.includes('"block_state"') || serialized.includes('"from"') && serialized.includes('["compound",true]'));

/** Whether a line can change the item of a display that exists, model data included (#1639). */
const mayWriteItem = (serialized: string): boolean => serialized.includes('"item"') && (serialized.includes('"data"') || serialized.includes('"store"'));

/** Elements of the models generated only for values that commands may write. */
const MAX_WRITTEN_ELEMENTS = 100_000;

/** Models generated for the items and blocks that `data` commands write, each in the places of the world's displays (#1905). */
const MAX_WRITTEN_MODELS = 4096;

/** Every pack model that model data can select. */
function* packModels(node: ItemModelNode): Generator<string> {
  if (typeof node === "string") yield node;
  else if (node && "by" in node) {
    for (const [, next] of node.cases) yield* packModels(next);
    yield* packModels(node.fallback);
  }
}

/** Use the same normalized NBT and model definition as the host, including inside execute ... run. */
export function collectDisplayModels(entities: readonly Pick<PlacedEntity, "type" | "displayNbt" | "markerNbt" | "interactionNbt">[], chains: Record<string, RuntimeChain>, datapacks?: Datapacks, resources?: ResourcePackModels, savedStorage: () => [id: string, value: NbtCompound][] = () => []) {
  const models = new Map<Kind, Map<string, DisplayModel | PackDisplayModel>>(modelDisplayKinds.map(kind => [kind, new Map()]));
  const shown = new Map<string, Map<string, ModelPlacement>>();
  // The displays without their item or block, one for each position and size that a model can have.
  const places = new Map<Kind, Map<string, NbtCompound>>(modelDisplayKinds.map(kind => [kind, new Map()]));
  const written = new Map<Kind, Map<string, NbtCompound>>(modelDisplayKinds.map(kind => [kind, new Map()]));
  const copies: { kinds: Kind[]; part: "whole" | "name" | "root"; from: NonNullable<ReturnType<typeof copySource>>; warn: (reason: string) => void }[] = [];
  let firstWrite: ((reason: string) => void) | undefined;
  let writesItem = false;
  const warnings: DisplayCommandWarning[] = [];
  function add(type: string, display: NbtCompound) {
    const catalog = models.get(type.split(":")[1] as Kind);
    if (!catalog) return;
    const projection = displayModel(type, display, resources?.items), model = projection.packed ?? projection.model;
    if (model) catalog.set(JSON.stringify(model), model);
    if (projection.item) {
      const {id, placement} = projection.item, places = shown.get(id) ?? new Map<string, ModelPlacement>();
      shown.set(id, places.set(JSON.stringify(placement), placement));
    }
    return projection;
  }

  /** Also keep where the display is, for the items and blocks that commands write into it. */
  function addDisplay(type: string, display: NbtCompound) {
    const kind = type.split(":")[1] as Kind, transform = child(display, "transformation");
    const key = JSON.stringify([child(display, "item_display")?.value, child(transform, "translation"), child(transform, "scale")]);
    if (!places.get(kind)!.has(key)) places.get(kind)!.set(key, nbt.compound(new Map([...display.value].filter(([key]) => key !== shownKeys[kind]))));
    return add(type, display);
  }
  /** Keep an item or block that a command can write. Returns the model without the transformation. */
  function addWritten(kind: Kind, tag: NbtTag) {
    const type = `minecraft:${kind}`, display = prepareDisplay(type, nbt.compound({[shownKeys[kind]]: tag}));
    const value = display.value.get(shownKeys[kind]);
    const projection = displayModel(type, display, resources?.items);
    if (value && (projection.model || projection.packed || projection.item)) written.get(kind)!.set(JSON.stringify([projection.model, projection.item?.id, projection.packed]), nbt.compound({[shownKeys[kind]]: value}));
    return projection;
  }

  const displays = entities.flatMap(({type, displayNbt}) => displayNbt && type !== "je2be:text_display" ? [{type, display: deserializeStorage(displayNbt)}] : []);
  for (const {type, display} of displays) addDisplay(type, display);
  function visit(ir: CommandIR, area: DisplayCommandWarning["area"], where: string, macro = ir.macro): void {
    if (ir.command?.run) visit(ir.command.run, area, where, macro);
    const entry = displaySummonInput(ir);
    const warn = (reason: string) => warnings.push({area, where, command: ir.source, reason});
    if (ir.command?.name === "data") {
      const target = displayTarget(ir.command, macro);
      if (!target) return;
      const from = copySource(ir.command, macro);
      if (from) copies.push({...target, from, warn});
      const node = ir.command.nodes.find(node => node.value?.kind === "nbt");
      if (!node || node.value?.kind !== "nbt") return;
      const known = writtenIds(node, macro);
      for (const kind of target.kinds) {
        const tag = target.part === "root" ? child(node.value.value, shownKeys[kind]) : node.value.value;
        if (!tag) continue;
        const named = target.part === "name" || tag.type === "string" ? tag : child(tag, "id");
        if (known && !(tag.type === "compound" && !tag.value.size) && !(named?.type === "string" && known(named.value))) {
          warn("モデルを集められない: 書き込む値がマクロで決まる。同じアイテム・ブロックのモデルがほかで集まった場合だけ描画する");
          continue;
        }
        if (target.part === "name" && tag.type !== "string") continue;
        firstWrite ??= warn;
        for (const reason of addWritten(kind, target.part === "name" ? nbt.compound({id: tag}) : tag).warnings) warn(reason);
      }
      return;
    }
    if (ir.command?.name !== "summon") return;
    const kind = entry?.type.split(":")[1] as Kind | undefined;
    const hasModelKind = kind !== undefined && models.has(kind);
    const dynamic = (name: string) => macro?.arguments.some(slot =>
      ir.command!.nodes.some(node => node.start === slot.start && node.name === name));
    if (dynamic("entity") || hasModelKind && dynamic("nbt")) {
      warn("マクロで決まるモデルは変換時に収集できない。同じモデルを使う静的な召喚または保存個体がある場合に描画する");
      return;
    }
    if (!entry || !hasModelKind) return;
    let normalized;
    try {
      normalized = prepareDisplay(entry.type, entry.initial, irTextFormat(ir));
    } catch {
      return; // The summon capability reports rejected initial NBT.
    }
    const projection = addDisplay(entry.type, normalized);
    for (const reason of projection?.warnings ?? []) warn(reason);
    const rotation = child(entry.initial, "Rotation");
    if ((projection?.model ?? projection?.packed) && rotation?.type === "list" && Number(rotation.value[1]?.value ?? 0)) {
      warn("個体の pitch は保持するが描画には反映しない");
    }
  }

  for (const chain of Object.values(chains)) for (const block of chain.blocks) if (block.command) {
    writesItem ||= mayWriteItem(block.command);
    if (!mayShowModel(block.command)) continue;
    const decoded = deserializeCommandIR(block.command);
    if (decoded.ok) visit(decoded.document.ir, "command_block", `${chain.dimension} (${block.pos.join(", ")})`);
  }

  // Runtime uses the highest priority definition of each function.
  const functions = new Map<string, string[]>();
  for (const pack of datapacks?.packs ?? []) for (const [id, lines] of Object.entries(pack.functions)) functions.set(id, lines);
  for (const [id, lines] of functions) for (const line of lines) {
    writesItem ||= mayWriteItem(line);
    if (!mayShowModel(line)) continue;
    const decoded = deserializeCommandIR(line);
    if (decoded.ok) visit(decoded.document.ir, "datapack", `function ${id}`);
  }

  if (copies.length) {
    const sources = new DisplaySources();
    for (const [id, value] of savedStorage()) sources.add(`storage:${id}`, value);
    for (const {display} of displays) sources.add("entity", display);
    for (const {markerNbt, interactionNbt} of entities) for (const saved of [markerNbt, interactionNbt]) if (saved) sources.add("entity", deserializeStorage(saved));
    const read = (ir: CommandIR, macro = ir.macro): void => {
      if (ir.command?.run) read(ir.command.run, macro);
      if (ir.command) sources.read(ir.command, macro);
    };
    const lines = [...Object.values(chains).flatMap(({blocks}) => blocks.flatMap(({command}) => command ? [command] : [])), ...[...functions.values()].flat()];
    for (const line of lines) if (mayWriteSource(line)) {
      const decoded = deserializeCommandIR(line);
      if (decoded.ok) read(decoded.document.ir);
    }
    /** Keep what a copy can write, and say what is missing. */
    const collect = ({kinds, part, from}: typeof copies[number]): string[] => {
      const {values, unresolved} = sources.find(from), missing: string[] = [];
      const reasons = new Set(unresolved), unsupported = new Set<string>(), seen = new Set<string>();
      let any = false;
      for (const {tag, known} of values) for (const candidate of namedTags(tag)) {
        const named = candidate.type === "string" ? candidate : child(candidate, "id") as Extract<NbtTag, {type: "string"}>;
        // Only a block state can be a plain string. Others are text, unless the command writes a name.
        if (part === "name" ? candidate.type !== "string" : candidate.type === "string" && !kinds.includes("block_display")) continue;
        if (known && !known(named.value)) {
          if (candidate.type === "compound") reasons.add("マクロで決まる値");
          continue;
        }
        const key = serializeStorage(nbt.compound({v: candidate}));
        if (seen.has(key)) continue;
        seen.add(key);
        for (const kind of kinds) {
          if (candidate.type === "string" && part !== "name" && kind === "item_display") continue;
          const {model, packed, item} = addWritten(kind, part === "name" ? nbt.compound({id: candidate}) : candidate);
          if (model || packed || item) any = true;
          else if (part !== "root" && !/^(minecraft:)?(cave_|void_)?air$/.test(named.value) && (candidate.type === "compound" || named.value.startsWith("minecraft:"))) unsupported.add(named.value);
        }
      }
      if (part === "root" && !any) return [];
      if (reasons.size) missing.push(`モデルを集められない: 写し元に${[...reasons].join("・")}が入り得るため、変換時に見つかったアイテム・ブロックだけを描画する`);
      else if (!any && !unsupported.size) missing.push("モデルを集められない: 写し元に入るアイテム・ブロックが見つからない");
      if (unsupported.size) {
        const ids = [...unsupported].sort();
        missing.push(`写し元に入り得る ${ids.slice(0, 5).join("、")}${ids.length > 5 ? ` など ${ids.length} 種` : ""} のモデルは生成対象外`);
      }
      return missing;
    };
    // Lines often read the same place, one for each display.
    const collected = new Map<string, string[]>();
    for (const copy of copies) {
      const id = JSON.stringify([copy.kinds, copy.part, copy.from]), missing = collected.get(id) ?? collect(copy);
      collected.set(id, missing);
      firstWrite ??= copy.warn;
      for (const reason of missing) copy.warn(reason);
    }
  }

  // Which display a command writes to is not known here, so each item and block needs the place of each display. The
  // host falls back to the untransformed model, so those come first.
  let left = MAX_WRITTEN_MODELS;
  for (const kind of modelDisplayKinds) {
    const type = `minecraft:${kind}`, values = [...written.get(kind)!.values()];
    for (const value of values) add(type, prepareDisplay(type, value));
    for (const place of places.get(kind)!.values()) for (const value of values) {
      if (left-- > 0) add(type, nbt.compound(new Map([...place.value, ...value.value])));
    }
  }
  if (left < 0) firstWrite!(`コマンドで書き込むアイテム・ブロックと表示の大きさ・位置の組が ${MAX_WRITTEN_MODELS} を超えるため、残りは既定の位置・大きさで描画する`);

  // A command can write other model data into a display that has its place already, so each model needs that place too.
  let limited = false;
  if (writesItem) {
    const items = models.get("item_display")!;
    let budget = MAX_WRITTEN_ELEMENTS;
    for (const [id, places] of shown) for (const pack of new Set(packModels(resources!.items[id]!))) {
      const contexts = new Set([...places.values()].map(({context}) => context));
      // The host falls back to the untransformed model, so that one comes first.
      for (const placement of [...[...contexts].map((context): ModelPlacement => ({context, offset: [0, 0, 0], scale: [1, 1, 1]})), ...places.values()]) {
        const model: PackDisplayModel = {pack, ...placement}, key = JSON.stringify(model);
        if (items.has(key)) continue;
        budget -= resources!.elementCount(pack);
        if (budget < 0) limited = true;
        else items.set(key, model);
      }
    }
  }
  const packed = [...models.get("item_display")!.values()].filter(model => "pack" in model);
  const resourceIssues = resources?.usedIssues(shown.keys(), new Set(packed.map(({pack}) => pack))) ?? [];
  if (limited) resourceIssues.push("コマンドで切り替わり得るモデルが多すぎるため、一部を作らない。切り替えた後に表示されないことがある");
  for (const pack of new Set(packed.filter(model => resources!.sheared(model)).map(({pack}) => pack))) resourceIssues.push(`モデル ${pack}: 回転と不均一な拡大の組み合わせは近似`);
  const itemModels: ItemModels | undefined = shown.size ? Object.fromEntries([...shown.keys()].sort().map(id => [id, resources!.items[id]!])) : undefined;

  const catalog = modelDisplayKinds.map(kind => ({
    kind, models: [...models.get(kind)!].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0),
  }));
  return {catalog, warnings, resourceIssues, ...(itemModels && {itemModels})};
}

const allFaces = ["north", "south", "east", "west", "up", "down"];

function geometry(identifier: string, model?: DisplayModel, end = false) {
  const bounds = model ? Math.max(16, ...model.origin.map((v, i) => Math.max(Math.abs(v), Math.abs(v + model.size[i]!)))) / 8 : 2;
  const description = {identifier, texture_width: 16, texture_height: 16, visible_bounds_width: bounds,
    visible_bounds_height: bounds, visible_bounds_offset: [0, 0, 0]};
  if (!model) return {description, bones: [{name: "root", pivot: [0, 0, 0]}]};
  const faces = end ? model.ends! : model.faces ?? allFaces;
  const uv = Object.fromEntries(faces.map(face => [face, {uv: [0, 0], uv_size: [16, 16]}]));
  return {description, bones: [{name: "root", pivot: [0, 0, 0], cubes: [{origin: model.origin, size: model.size, uv}]}]};
}

interface ModelPart { texture: string; geometry: { description: { identifier: string } }; formatVersion: string }

const packGeometry = (identifier: string, {texture, bounds, bone}: PackGeometry) => ({
  description: {identifier, texture_width: texture.width, texture_height: texture.height, visible_bounds_width: bounds, visible_bounds_height: bounds, visible_bounds_offset: [0, 0, 0]},
  bones: [bone],
});

/** Build only the geometry and client definitions used by this world, with built-in textures and those of its resource pack. */
export function writeDisplayPack(worldDir: string, catalog: ReturnType<typeof collectDisplayModels>["catalog"], resources?: ResourcePackModels) {
  const files = new Map<string, unknown>();
  const images = new Map<string, Buffer>();
  const modelIds: [string, number][] = [];
  const counts = new Map<Kind, number>();
  /** One geometry for each texture of a model. */
  function modelParts(identifier: string, model: DisplayModel | PackDisplayModel): ModelPart[] {
    const name = (index: number) => index ? `${identifier}_${index}` : identifier;
    if ("pack" in model) return resources!.bake(model).map((baked, index) => {
      if (baked.texture.file) images.set(`${baked.texture.path}.png`, baked.texture.file);
      return {texture: baked.texture.path, geometry: packGeometry(name(index), baked), formatVersion: baked.formatVersion};
    });
    const base = {texture: model.texture, geometry: geometry(identifier, model), formatVersion: "1.12.0"};
    return model.endTexture ? [base, {texture: model.endTexture, geometry: geometry(name(1), model, true), formatVersion: "1.12.0"}] : [base];
  }
  for (const {kind, models} of catalog) {
    if (!models.length) continue;
    counts.set(kind, models.length);
    const empty = `geometry.je2be.${kind}.empty`;
    // Only the format that turned faces need reads `uv_rotation`.
    const geometries = new Map<string, unknown[]>([["1.12.0", [geometry(empty)]]]);
    const clientGeometries: Record<string, string> = {empty};
    const textures: Record<string, string> = {};
    const parts = models.map(([key, model], index) => {
      modelIds.push([`${kind}:${key}`, index + 1]);
      return modelParts(`geometry.je2be.${kind}.model_${index + 1}`, model);
    });
    textures.empty = parts[0]![0]!.texture;
    const controllers: Record<string, unknown> = {};
    for (let part = 0; part < Math.max(...parts.map(({length}) => length)); part++) {
      const entries = ["empty", ...parts.map((model, index) => {
        const found = model[part];
        if (!found) return "empty";
        const name = part ? `model_${index + 1}_${part}` : `model_${index + 1}`;
        clientGeometries[name] = found.geometry.description.identifier;
        textures[name] = found.texture;
        const sameFormat = geometries.get(found.formatVersion);
        if (sameFormat) sameFormat.push(found.geometry);
        else geometries.set(found.formatVersion, [found.geometry]);
        return name;
      })];
      const selector = `[q.property('${displayModelProperty}')]`;
      controllers[`controller.render.je2be.${kind}_${part}`] = {
        arrays: {
          geometries: {"Array.models": entries.map(entry => `Geometry.${entry}`)},
          textures: {"Array.skins": entries.map(entry => `Texture.${entry}`)},
        },
        geometry: `Array.models${selector}`, textures: [`Array.skins${selector}`], materials: [{"*": "Material.default"}],
      };
    }
    for (const [format, found] of geometries) files.set(`models/entity/${kind}${format === "1.12.0" ? "" : "_turned"}.geo.json`, {format_version: format, "minecraft:geometry": found});
    files.set(`render_controllers/${kind}.json`, {format_version: "1.8.0", render_controllers: controllers});
    files.set(`entity/${kind}.entity.json`, {format_version: "1.10.0", "minecraft:client_entity": {
      description: {identifier: `je2be:${kind}`, materials: {default: "entity_alphatest"}, textures,
        geometry: clientGeometries, render_controllers: Object.keys(controllers)},
    }});
  }
  if (!files.size) return {modelIds, counts};

  // Textures are named by their content, so the definitions cover them.
  const uuid = stableUuid(`display:${JSON.stringify([...files])}`);
  const version = [0, 1, 0];
  const dir = join(worldDir, "resource_packs", "je2be_display");
  for (const [file, content] of files) {
    const path = join(dir, file);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, JSON.stringify(content));
  }
  for (const [file, image] of images) {
    const path = join(dir, file);
    mkdirSync(dirname(path), {recursive: true});
    writeFileSync(path, image);
  }
  const manifestPath = join(dir, "manifest.json");
  const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, "utf8")).header.uuid as string : undefined;
  writeFileSync(manifestPath, JSON.stringify({
    format_version: 2,
    header: {name: "Silkport displays", description: "Generated item and block display models", uuid, version, min_engine_version: MIN_ENGINE_VERSION},
    modules: [{type: "resources", uuid: stableUuid(`resources:${uuid}`), version}],
  }));
  registerWorldPack(worldDir, "resource", {pack_id: uuid, version}, previous);
  return {modelIds, counts, dependency: {uuid, version}};
}
