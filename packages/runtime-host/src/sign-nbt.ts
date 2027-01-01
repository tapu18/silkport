import { DyeColor, SignSide, world, type Block, type BlockSignComponent, type RawMessage } from "@minecraft/server";
import {
  blankSign, containerLockKey, deserializeStorage, dimensionId, equalSignSide, loadSign, nbt, newestSignRules, serializeStorage, shownCharacters, shownExactly, shownSide,
  signFace, signNbt, signSideNbt, signSides, type ExecutionResult, type KeptSign, type NbtCompound, type Position, type SignData, type SignFace, type SignLineResolver, type SignRules, type SignSideData, type SignSideKey, type SignTextTable,
} from "@je2be/core/host";
import { followWrite } from "./block-writes.ts";
import { rewrittenSignLines, placedSignClicks } from "./sign-clicks.ts";
import { versionRules } from "./version-rules.ts";

// The text of signs as Java's NBT (#1141). A Bedrock sign holds one text per side and gives it back exactly as it was
// set, so the pack keeps only what that text does not tell: components, glow, and the flag of Java 26.3.

const prefix = "je2be:sign_text:";
/** Bedrock's limit for one text, and for a string in a dynamic property with room for the rest of the entry. */
const TEXT_LIMIT = 512, KEPT_LIMIT = 30_000;
type Save = (key: string, value: string | undefined) => void;
/**
 * Signs from the converter plus the changes of this world. A change is stored in a dynamic property per position ("null"
 * removes a converted entry), so it survives a restart.
 */
export class SignTextRegistry {
  private readonly initial: ReadonlySet<string>;
  private readonly signs: Map<string, KeptSign>;
  private readonly save: Save;
  constructor(initial: SignTextTable, stored: Iterable<[string, string]>, save: Save) {
    this.initial = new Set(initial.map(([key]) => key));
    this.signs = new Map(initial);
    this.save = save;
    for (const [key, value] of stored) {
      const kept = JSON.parse(value) as KeptSign | null;
      if (kept) this.signs.set(key, kept); else this.signs.delete(key);
    }
  }
  get size(): number { return this.signs.size; }
  keys(): IterableIterator<string> { return this.signs.keys(); }
  get(key: string): KeptSign | undefined { return this.signs.get(key); }
  set(key: string, kept: KeptSign | undefined): void {
    if (!kept && !this.signs.has(key)) return;
    if (kept) this.signs.set(key, kept); else this.signs.delete(key);
    this.save(prefix + key, kept ? JSON.stringify(kept) : this.initial.has(key) ? "null" : undefined);
  }
}

let registry: SignTextRegistry | undefined;
export function setSignTexts(value: SignTextRegistry | undefined): void { registry = value; }
const rules = (): SignRules => versionRules.signRules ?? newestSignRules;
export function* storedSignTexts(): Generator<[string, string]> {
  for (const id of world.getDynamicPropertyIds()) {
    const value = id.startsWith(prefix) ? world.getDynamicProperty(id) : undefined;
    if (typeof value === "string") yield [id.slice(prefix.length), value];
  }
}
/** Another block is at the position now. */
export function forgetSignText(dimension: string, {x, y, z}: {x: number; y: number; z: number}): void { registry?.set(containerLockKey(dimensionId(dimension), [x, y, z]), undefined); }
/** Follow the texts through a delegated block write (#1199). Call the result after the command. */
export function trackSignTexts(dimension: string, origin: Position | undefined, command: string): (() => void) | undefined {
  const texts = registry;
  return texts && followWrite<KeptSign>({
    get size() { return texts.size; }, keys: () => texts.keys(), get: key => texts.get(key), drop: key => texts.set(key, undefined),
    copy: (key, kept) => texts.set(key, kept), blockType: kept => kept.id,
  }, dimension, origin, command);
}

const sideOf = (key: SignSideKey): SignSide => key === "front_text" ? SignSide.Front : SignSide.Back;
/** Bedrock's names of the dyes differ from Java's in one color. */
const dyeOf = (color: string): DyeColor | undefined =>
  color === "black" ? undefined : DyeColor[(color === "light_gray" ? "Silver" : color.replace(/(?:^|_)([a-z])/g, (_, c: string) => c.toUpperCase())) as keyof typeof DyeColor];
const javaColor = (dye: DyeColor | undefined): string => dye === undefined ? "black" : dye === DyeColor.Silver ? "light_gray" : dye.replace(/(?!^)[A-Z]/g, c => "_" + c).toLowerCase();

const shownOn = (sign: BlockSignComponent, side: SignSide): string => sign.getText(side) ?? JSON.stringify(sign.getRawText(side) ?? "");
const keyOf = (block: Block) => containerLockKey(dimensionId(block.dimension.id), [block.location.x, block.location.y, block.location.z]);

function readSide(sign: BlockSignComponent, key: SignSideKey, kept: KeptSign | undefined): SignSideData {
  const side = sideOf(key), dye = sign.getTextDyeColor(side), color = javaColor(dye), known = kept?.[key];
  if (known) {
    // Every kept side was read once, so it loads.
    const exact = loadSign(nbt.compound({[key]: deserializeStorage(known.nbt)}), blankSign(), newestSignRules)[key];
    if (known.shown === undefined) {
      const face = signFace(exact);
      if (typeof face === "string" && shownCharacters(face) === shownCharacters(sign.getText(side) ?? "")) return dye === undefined ? exact : {...exact, color};
    } else if (known.shown === shownOn(sign, side)) return {...exact, color};
  }
  return shownSide(sign.getText(side) ?? "", color);
}

/** What Java saves for the sign. */
export function readSign(block: Block, sign: BlockSignComponent): SignData {
  const entry = registry?.size ? registry.get(keyOf(block)) : undefined, kept = entry?.id === block.typeId ? entry : undefined;
  return {front_text: readSide(sign, "front_text", kept), back_text: readSide(sign, "back_text", kept), waxed: sign.isWaxed, op: rules().gated && kept?.op === true};
}
export const signRoot = (block: Block, sign: BlockSignComponent): NbtCompound => signNbt(readSign(block, sign), rules().json);

const shownLength = (face: SignFace) => typeof face === "string" ? face.length : JSON.stringify(face).length + 1;

/** Write the sides that differ from `before`. A text that Bedrock cannot hold throws and leaves the sign as it was. */
export function writeSign(block: Block, sign: BlockSignComponent, next: SignData, before?: SignData): void {
  const changed = signSides.filter(key => !before || !equalSignSide(before[key], next[key])).map(key => ({key, side: sideOf(key), face: signFace(next[key])}));
  const key = keyOf(block), old = registry?.get(key), kept: KeptSign = {id: block.typeId, ...(old?.id === block.typeId && before && old), ...(next.op && {op: true as const})};
  if (!next.op) delete kept.op;
  const saved = new Map<SignSideKey, string>();
  for (const {key, face} of changed) {
    if (shownLength(face) > TEXT_LIMIT) throw Error(`unsupported block NBT: the text of ${key} is longer than ${TEXT_LIMIT} characters`);
    if (shownExactly(next[key], face)) continue;
    const data = serializeStorage(signSideNbt(next[key], false));
    if (data.length > KEPT_LIMIT / 2) throw Error(`unsupported block NBT: the data of ${key} is too long to keep`);
    saved.set(key, data);
  }
  for (const {key, side, face} of changed) {
    sign.setText(face as string | RawMessage, side);
    const color = next[key].color;
    if (javaColor(sign.getTextDyeColor(side)) !== color) sign.setTextDyeColor(dyeOf(color), side);
    const data = saved.get(key);
    if (data === undefined) delete kept[key]; else kept[key] = {nbt: data, shown: shownOn(sign, side)};
  }
  if (sign.isWaxed !== next.waxed) sign.setWaxed(next.waxed);
  const needed = kept.op || signSides.some(side => kept[side]);
  if (needed ? JSON.stringify(old) !== JSON.stringify(kept) : old) registry?.set(key, needed ? kept : undefined);
}

/** `data merge|modify|remove block` and `execute store … block` on a sign. */
export function editSign(block: Block, sign: BlockSignComponent, position: Position, change: (root: NbtCompound) => ExecutionResult, resolve: SignLineResolver | undefined): ExecutionResult {
  const before = readSign(block, sign), root = signNbt(before, rules().json);
  for (const [axis, key] of ["x", "y", "z"].entries()) root.value.set(key, nbt.int(position[axis]!));
  const result = change(root);
  if (!result.success) return result;
  const next = loadSign(root, before, rules(), resolve);
  writeSign(block, sign, next, before);
  // Java takes the click from the text and needs the flag to run it.
  if (rules().gated && before.op && !next.op) placedSignClicks(block.dimension.id, position, undefined);
  else rewrittenSignLines(block.dimension.id, position, before, next);
  return result;
}

/** The rules for a sign that the converter wrote in the newest form. */
export const placedSignRules = (): SignRules => ({...newestSignRules, gated: rules().gated});
/** The sign that a `setblock` describes. */
export const placedSign = (placement: {front: string; back: string; waxed: boolean; data?: SignPlacementData}): SignData =>
  placement.data?.type === "compound" ? loadSign(placement.data, blankSign(), placedSignRules())
    : {front_text: shownSide(placement.front, "black"), back_text: shownSide(placement.back, "black"), waxed: placement.waxed, op: false};
type SignPlacementData = NonNullable<import("@je2be/core/host").SignPlacement["data"]>;

export const sameSign = (a: SignData, b: SignData): boolean => a.waxed === b.waxed && a.op === b.op && signSides.every(key => equalSignSide(a[key], b[key]));
