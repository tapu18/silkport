import type { ParsedNode } from "../../command/parser.ts";
import type { CapabilityInput, CapabilityResult } from "../capability.ts";
import { plainNumber } from "../../command/bedrock-number.ts";
import { invalidCapability } from "../capability.ts";
import type { SoundAdjustment } from "../../mappings/mappings.ts";

export interface SoundPlan {
  id: string;
  sound: ParsedNode;
  category: ParsedNode | undefined;
  targets: ParsedNode | undefined;
  hasPosition: boolean;
  /** Replacements for the written numbers, and the text of the ones the source leaves out. */
  adjusted: { numbers: { argument: ParsedNode; text: string }[]; appended: string };
}

const scaled = (value: number, factor: number): string => plainNumber(Number((value * factor).toPrecision(6)));

/**
 * Both editions send a sound up to 16 × max(1, volume) blocks away, so a factor on a volume above 1 would leave out
 * players that Java reaches (#993). Such a volume stays as it is. Bedrock sends a sound beyond that range whenever the
 * minimum volume is above 0, whatever its value.
 */
function adjust(nodes: ParsedNode[], { volume = 1, pitch = 1 }: SoundAdjustment): SoundPlan["adjusted"] & { keptVolume: boolean } {
  const numbers: { argument: ParsedNode; text: string }[] = [], omitted: { text: string; factor: number }[] = [];
  let keptVolume = false;
  for (const [name, factor] of [["volume", volume], ["pitch", pitch], ["minVolume", volume]] as const) {
    const node = nodes.find((n) => n.kind === "argument" && n.name === name);
    if (node?.value?.kind !== "number") {
      // Java's default is 1 for the volume and the pitch, and 0 for the minimum volume.
      if (name !== "minVolume") omitted.push({ text: scaled(1, factor), factor });
      continue;
    }
    if (factor === 1) continue;
    if (name === "volume" && node.value.value > 1) keptVolume = true;
    else numbers.push({ argument: node, text: scaled(node.value.value, factor) });
  }
  while (omitted.at(-1)?.factor === 1) omitted.pop();
  return { numbers, appended: omitted.map(({ text }) => ` ${text}`).join(""), keptVolume };
}

/** 対応表を注入し、書き換えと将来のランタイムで同じ判定を使えるようにする。 */
export function assessSound(
  input: CapabilityInput,
  soundMapping: (id: string) => string | undefined,
  soundAdjustment: (id: string) => SoundAdjustment | undefined = () => undefined,
): CapabilityResult<SoundPlan> {
  if (input.status === "invalid") return invalidCapability(input);
  const command = input.ir.command;
  const nodes = command?.nodes ?? [];
  const sound = nodes.find((n) => n.kind === "argument" && n.name === "sound");
  if (command?.name !== "playsound" || sound?.value?.kind !== "resource") {
    return { status: "unsupported", reason: "playsound の解析結果がない", warnings: [], requiredContext: [] };
  }
  const id = soundMapping(sound.value.id);
  if (!id) return { status: "unsupported", reason: `BE に対応のないサウンド ${sound.value.id}`, warnings: [], requiredContext: [] };
  const category = nodes.find((n) => n.kind === "literal");
  const targets = nodes.find((n) => n.kind === "argument" && n.name === "targets");
  const { keptVolume, ...adjusted } = adjust(nodes, soundAdjustment(sound.value.id) ?? {});
  return {
    status: "native", reason: "対応表にサウンドがある", requiredContext: ["position"],
    warnings: [
      `BE の playsound では Java のサウンドカテゴリ ${category?.name ?? "master（既定）"} を指定できない`,
      "対応する音や、音量・ピッチ・距離による聞こえ方は版によって変わり得る",
      ...(keptVolume ? ["聞こえる範囲を Java と同じにするため、1 を超える音量には音の対応表の音量の補正を掛けない（近くでは Java より大きく聞こえ得る）"] : []),
    ],
    value: { id, sound, category, targets, hasPosition: nodes.some((n) => n.kind === "argument" && n.name === "pos"), adjusted },
  };
}
