import type { NbtCompound } from "../nbt/nbt.ts";
import { lenientJsonText } from "./lenient-text.ts";
import type { CommandNormalization } from "./normalize-command.ts";
import type { CommandIR } from "./parser.ts";
import { idRenamer } from "./renamed-nbt.ts";

const names = idRenamer("1.20.3", source => {
  const text = lenientJsonText(source);
  return text?.changed ? JSON.stringify(text.value) : undefined;
});

/** The NBT of an entity or a block entity that Java before 1.20.3 saved or a command of it writes. */
export const upgrade1_20_3Data = (data: NbtCompound): NbtCompound => names.data(data);
/** An item's `tag` of Java before 1.20.3. */
export const upgrade1_20_3ItemTag = (tag: NbtCompound, written = true): NbtCompound => names.itemTag(tag, written);

/**
 * 1.20.2 → 1.20.3: the block and item `grass` became `short_grass`, and JSON texts are read strictly (#1667). The texts of
 * arguments are read by their release in the parser; those in NBT are strings, which are rewritten here. Values of command
 * storage are the map's own data and stay.
 */
export const normalize1_20_3Names = (ir: CommandIR): CommandNormalization => names.command(ir);

/**
 * 1.20.2 → 1.20.3: a function without `return` stopped reporting how many commands it ran, and the lines of a called
 * function stopped reporting to the caller's stores (#1666). The syntax is the same, so the call carries a mark.
 */
export function normalize1_20_3FunctionResult(ir: CommandIR): CommandIR {
  return ir.command?.name === "function" ? { ...ir, command: { ...ir.command, legacyResult: true } } : ir;
}
