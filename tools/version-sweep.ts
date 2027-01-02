// 版別の記録（<名前>.java.<版>.json）を固定版の記録と比べ、差と、記録できなかったシナリオの理由を一覧にする（#2237、docs/scenarios.md「作品の版で全件を流す」）。
// 使い方: node tools/version-sweep.ts <版> [記録のログ…]
import { readFileSync } from "node:fs";
import { loadScenarios, readGolden } from "../packages/bridge/src/scenario/load.ts";

export interface Difference { path: string; version: unknown; fixed: unknown }

/** 値の違う一番深い場所。配列は番号ごとに比べる */
export function differences(version: unknown, fixed: unknown, path = ""): Difference[] {
  const object = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (object(version) && object(fixed) && Array.isArray(version) === Array.isArray(fixed)) {
    return [...new Set([...Object.keys(version), ...Object.keys(fixed)])].flatMap((key) => differences(version[key], fixed[key], path ? `${path}.${key}` : key));
  }
  return JSON.stringify(version) === JSON.stringify(fixed) ? [] : [{ path, version, fixed }];
}

/** Vitest のログの「FAIL … > scenario <ID> > java matches …」と、続くエラー */
export function failures(log: string): Map<string, string> {
  const plain = log.replace(/\u001b\[[0-9;]*m/g, "");
  return new Map([...plain.matchAll(/^ *FAIL .* > scenario (\S+) > java matches the golden data\n([\s\S]*?)(?=\n ❯ |\n⎯|\n *FAIL )/gm)].map((m) => [m[1]!, m[2]!.trim()]));
}

if (import.meta.main) {
  const [version, ...logs] = process.argv.slice(2);
  if (!version) throw new Error("使い方: node tools/version-sweep.ts <版> [記録のログ…]");
  const show = (v: unknown): string => (JSON.stringify(v) ?? "なし").slice(0, 200);
  const failed = new Map(logs.flatMap((path) => [...failures(readFileSync(path, "utf8"))]));
  let same = 0, different = 0;
  const missing: string[] = [];
  for (const s of loadScenarios().filter((s) => !s.java)) {
    const old = readGolden(s, undefined, version), fixed = readGolden(s);
    if (!old || !fixed || failed.has(s.id)) { missing.push(s.id); continue; }
    const diff = differences(old.state, fixed.state);
    if (!diff.length) { same++; continue; }
    different++;
    console.log(`## ${s.id}（${diff.length}）`);
    for (const d of diff) console.log(`  ${d.path}: ${show(d.version)} ← ${show(d.fixed)}`);
  }
  for (const id of missing) console.log(`-- ${id}: ${(failed.get(id) ?? "記録なし").slice(0, 600)}`);
  console.log(`差なし ${same}、差あり ${different}、記録なし ${missing.length}`);
}
