// Maps in the frames that commands summon and write (#1849). Chunker gives a map of a saved frame its Java number as `map_uuid`, if
// the world has the data of that map. The structures of the other frames need the same.
import { isFrameType, itemWrites, mapIdKey, mapNumber, prepareSummon, type CommandIR } from "@je2be/core";

/** Every map number in commands, also in serialized ones and in serialized NBT. More numbers than needed do no harm. */
export function namedMaps(text: string): Set<number> {
  const found = text.replaceAll("\\", "").matchAll(/\bmap(?:_id)?"?(?:\s*[:=]\s*|\s+set\s+value\s+|,\["object",\["type","\w+"\],\["value",)(\d+)/g);
  return new Set([...found].map(([, number]) => Number(number)));
}

/** The maps that a line puts into frames, but that the world has no data for. */
export function frameMapWarnings(ir: CommandIR, savedMaps: ReadonlySet<number>): string[] {
  let terminal = ir;
  while (terminal.command?.run) terminal = terminal.command.run;
  const prepared = terminal.command?.name === "summon" ? prepareSummon(terminal) : undefined, numbers = new Set<number>();
  if (prepared && "special" in prepared && prepared.special?.kind === "frame" && prepared.special.frame.shown) {
    const {stack} = prepared.special.frame.shown, number = mapNumber(stack.id, stack.compared, stack.customData);
    if (number !== undefined) numbers.add(number);
  }
  if (itemWrites(ir).some(({type, source}) => (source === "named" || source === "kept") && (type === undefined || isFrameType(type)))) for (const number of namedMaps(ir.source)) numbers.add(number);
  const missing = [...numbers].filter(number => !savedMaps.has(number));
  return missing.length ? [`アイテムの見た目: ${mapIdKey} の番号 ${missing.join("・")} の地図データがワールドになく、額縁の地図は番号も絵もない地図に変わる`] : [];
}
