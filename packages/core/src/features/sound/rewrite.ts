import type { CommandIR } from "../../command/parser.ts";
import type { SoundAdjustment } from "../../mappings/mappings.ts";
import { assessSound, assessStopSound } from "./capability.ts";

interface SoundEditor {
  replace(start: number, end: number, text: string): void;
  unsupported(message: string): void;
  warn(message: string): void;
}

export function rewriteSound(ir: CommandIR, soundMapping: (id: string) => string | undefined, ed: SoundEditor, soundAdjustment?: (id: string) => SoundAdjustment | undefined): void {
  const result = assessSound({ status: "parsed", ir }, soundMapping, soundAdjustment);
  if (result.status !== "native") return ed.unsupported(result.reason);
  const { id, sound, category, targets, hasPosition, adjusted } = result.value;
  ed.replace(sound.start, category?.end ?? sound.end, targets ? id : `${id} @s ~ ~ ~${adjusted.appended}`);
  if (targets && !hasPosition) ed.replace(targets.end, targets.end, ` ~ ~ ~${adjusted.appended}`);
  else if (targets && adjusted.appended) {
    const end = ir.command!.nodes.at(-1)!.end;
    ed.replace(end, end, adjusted.appended);
  }
  for (const { argument, text } of adjusted.numbers) ed.replace(argument.start, argument.end, text);
  for (const warning of result.warnings) ed.warn(warning);
}

export function rewriteStopSound(ir: CommandIR, soundMapping: (id: string) => string | undefined, ed: SoundEditor): void {
  const result = assessStopSound({ status: "parsed", ir }, soundMapping);
  if (result.status !== "native") return ed.unsupported(result.reason);
  const { targets, sound } = result.value;
  ed.replace(targets.end, ir.command!.nodes.at(-1)!.end, sound === undefined ? "" : ` ${sound}`);
  for (const warning of result.warnings) ed.warn(warning);
}
