import type { NbtTag } from "../nbt/nbt.ts";
import type { CommandNormalization } from "./normalize-command.ts";
import type { CommandIR, ParsedNode } from "./parser.ts";
import { idRenamer } from "./renamed-nbt.ts";

/** 1.21.8 → 1.21.9: スポーンの yaw を保ち、明示した角度に絶対 pitch 0 を加える。 */
export function normalize1_21_9SpawnRotation(ir: CommandIR): CommandIR {
  const command = ir.command;
  if (!command) return ir;
  const nodes = command.name === "setworldspawn" || command.name === "spawnpoint"
    ? command.nodes.map((node): ParsedNode => {
      if (node.kind !== "argument" || node.name !== "angle" || node.parser !== "minecraft:angle" || node.value?.kind !== "coordinates") return node;
      return {
        ...node, name: "rotation", parser: "minecraft:rotation",
        value: { kind: "coordinates", coordinates: [...node.value.coordinates, { kind: "absolute", value: 0 }] },
      };
    })
    : command.nodes;
  return { ...ir, command: { ...command, nodes, ...(command.run ? { run: normalize1_21_9SpawnRotation(command.run) } : {}) } };
}

const names = idRenamer("1.21.9");

/** The older `{Name, Properties}` of a saved block with the ID since 1.21.9. */
export const renamed1_21_9BlockState = (tag: NbtTag): NbtTag => names.block(tag);

/**
 * 1.21.8 → 1.21.9: ブロックとアイテムの `chain` が `iron_chain` に改名された。ブロックの状態の構成は同じ
 * （各版の blocks.json と registries.json、#1379、#1401）。引数と、Java が読む NBT の位置を直す（#1461、#1545）。
 */
export const normalize1_21_9Chain = (ir: CommandIR): CommandNormalization => names.command(ir);
