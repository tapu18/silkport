// ワールドに保存されたカスタムボスバーを、初期化パックへ渡す形にする（#657）。
import { bossbarNbt, readSavedBossbar, serializeStorage } from "@je2be/core";
import type { JavaWorld } from "./java-world.ts";
import { localPathRemover } from "./local-paths.ts";

export interface SavedBossbarReport {
  /** ワールドからの相対パス（level.dat はキーも付ける） */
  source: string;
  /** 初期化パックに入れたボスバー。players は、引き継げない登録プレイヤーの数 */
  restored: { id: string; players: number }[];
  /** 読めなかったボスバー。id がなければ保存先全体 */
  errors: { id?: string; reason: string }[];
}

/** 読めないものは理由を残して省く。1 本もなければ report は undefined */
export function collectInitialBossbars(world: JavaWorld): { bossbars: [string, string][]; report?: SavedBossbarReport } {
  const reasonOf = (error: unknown) => localPathRemover([world.dir])(error instanceof Error ? error.message : String(error));
  let saved: ReturnType<JavaWorld["bossbars"]>;
  try {
    saved = world.bossbars();
  } catch (error) {
    return { bossbars: [], report: { source: "保存済みボスバー", restored: [], errors: [{ reason: reasonOf(error) }] } };
  }
  if (!saved?.entries.size) return { bossbars: [] };
  const version = world.dataVersion();
  const bossbars: [string, string][] = [];
  const report: SavedBossbarReport = { source: saved.source, restored: [], errors: [] };
  for (const [id, tag] of saved.entries) {
    try {
      const { bar, players } = readSavedBossbar(tag, version);
      bossbars.push([id, serializeStorage(bossbarNbt(bar))]);
      report.restored.push({ id, players });
    } catch (error) {
      report.errors.push({ id, reason: reasonOf(error) });
    }
  }
  return { bossbars, report };
}
