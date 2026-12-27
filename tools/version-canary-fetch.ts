// Version canary の detect が使う取得。一時的な失敗は downloadWithRetry がやり直す（#1678）。
import { createHash } from "node:crypto";
import { downloadWithRetry, ServiceUnavailableError } from "../packages/converter/src/download.ts";
import { GEYSER_SOURCE } from "../packages/converter/src/geyser-source.ts";

export async function get(url: string): Promise<Buffer> {
  const headers = new Headers({ "User-Agent": "je2be-version-canary", Accept: "application/json" });
  const token = process.env.GITHUB_TOKEN;
  if (token && new URL(url).origin === "https://api.github.com") headers.set("Authorization", `Bearer ${token}`);
  return Buffer.from(await downloadWithRetry(url, headers));
}

/**
 * detect の失敗のうち、失敗にせず候補の比較を飛ばすもの。PR だけで、外部のサービスの一時的な障害に限る（#1720）。
 * PR のチェックはすべてマージの条件になり、変更と関係のない障害で止まるため。定期・手動の実行では失敗させる。
 */
export const skipsDetection = (event: string | undefined, error: unknown): error is ServiceUnavailableError =>
  event === "pull_request" && error instanceof ServiceUnavailableError;

/**
 * 使っている Geyser の対応表が、固定版から変わったかを調べる。
 * 固定版と同じ revision なら中身も同じなので取得しない。raw.githubusercontent.com の 503 は再試行の間ずっと続くことがある（#1678）。
 */
export async function compareGeyserFiles(latest: string): Promise<Record<string, { changed: boolean; pinnedSha256: string; latestSha256: string }>> {
  const files: Awaited<ReturnType<typeof compareGeyserFiles>> = {};
  for (const name of ["blocks.nbt", "items.json", "sounds.json", "particles.json", "LICENSE"] as const) {
    const pinnedSha256 = GEYSER_SOURCE.sha256[name];
    // compare API のファイル一覧は 300 件で切れるため、内容のハッシュで比べる。
    const latestSha256 = latest === GEYSER_SOURCE.revision ? pinnedSha256
      : createHash("sha256").update(await get(`https://raw.githubusercontent.com/GeyserMC/mappings/${latest}/${name}`)).digest("hex");
    files[name] = { changed: latestSha256 !== pinnedSha256, pinnedSha256, latestSha256 };
  }
  return files;
}
