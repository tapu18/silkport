// The texts of signs placed in the Java world that Bedrock does not show as Java saves them (#1141). Chunker keeps the
// characters and drops the rest: click events, glow, components without a Bedrock form.
import {
  blankSign, blockAt, blockEntities, child, serializeStorage, SIGN_GATE_DATA_VERSION, signClickKey, signFace, signSideNbt, signSides, textFormatFor, loadSign,
  type BlockDefaults, type KeptSign, type NbtCompound, type RewriteContext, type SignTextTable,
} from "@je2be/core";

const SIGN_ENTITIES = new Set(["minecraft:sign", "minecraft:hanging_sign"]);
const number = (tag: ReturnType<typeof child>): number => typeof tag?.value === "number" ? tag.value : NaN;

export function signTextsInChunk(chunk: NbtCompound, dimension: string, ctx: RewriteContext | undefined, worldDataVersion: number | undefined, defaults?: BlockDefaults): SignTextTable {
  const table: SignTextTable = [];
  if (!ctx) return table;
  const chunkVersion = number(child(chunk, "DataVersion")), version = Number.isFinite(chunkVersion) ? chunkVersion : worldDataVersion;
  const gated = worldDataVersion === undefined || worldDataVersion >= SIGN_GATE_DATA_VERSION;
  for (const be of blockEntities(chunk)) {
    const id = child(be, "id");
    if (id?.type !== "string" || !SIGN_ENTITIES.has(id.value)) continue;
    const pos = ["x", "y", "z"].map(axis => number(child(be, axis))) as [number, number, number];
    const state = blockAt(chunk, ...pos, defaults), mapped = state && ctx.mappings.block(state.name, state.properties);
    if (mapped?.status !== "mapped") continue;
    const sign = loadSign(be, blankSign(), {json: textFormatFor(version) === "json", gated, compact: false});
    const kept: KeptSign = {id: mapped.target.id};
    // Java 26.3 gives the flag to the signs of older versions when it loads them.
    if (gated && (sign.op || version !== undefined && version < SIGN_GATE_DATA_VERSION)) kept.op = true;
    for (const key of signSides) {
      const side = sign[key];
      try { signFace(side); } catch { continue; }
      const plain = side.messages.every(line => line.type === "string" && !/[\n§]/.test(line.value));
      if (!plain || side.filtered || side.glow || side.color !== "black") kept[key] = {nbt: serializeStorage(signSideNbt(side, false))};
    }
    if (kept.op || kept.front_text || kept.back_text) table.push([signClickKey(dimension, pos), kept]);
  }
  return table;
}
