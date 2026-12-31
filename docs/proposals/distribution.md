# 作者向けの配布の形（未承認の提案）

2026-12-31、#352。#116 の判断の材料で、ここに書いた形はまだ決まっていない。決まっているのは次の 4 つ。

- 配布は CLI だけ、対応 OS は Linux と Windows（#116、2026-11-23）
- 変換するときに、利用者が EULA への同意を示す（#107、2026-11-22）
- 作者は端末に慣れていない前提で考える（#117）
- skill（Tier3）も製品の一部（#48、2026-12-28）

確度は**実測**・**推定**・**未確認**で分ける。実測の条件と数値の根拠は [試作の記録](../findings/01-環境-サーバー/352-distribution-prototype.md)。ライセンスの欄は各配布物の表示を写したもので、再配布の可否の解釈は所有者が決める。

## 推奨

**Node と JRE を同梱した zip を OS ごとに作り、GitHub Releases に置く（案 A）。** 作者は zip を展開し、配布マップの ZIP を渡して、EULA に同意するだけで変換できる。Mojang のデータは同梱せず、今と同じく作者の PC が取得する。

- 実測: Node も Java もない Debian のコンテナで、展開から変換まで 1 分以内に終わった。Windows でも、空白と日本語を含むパスで変換できた
- skill は zip に入れない。書き直しを**作る**環境は、Linux と Windows の WSL2 とし、リポジトリの取得を前提にする。できた書き直しの**取り込み**は、zip だけで Windows でもできる（実測）

## 所有者に決めてほしいこと

### 1. 公開の形

| 選択肢 | 作者の手順 | 得るもの・失うもの |
| --- | --- | --- |
| **A. Node と JRE を同梱した zip（推奨）** | 展開 → ZIP を渡す → 同意 | 事前に入れるものがない。1 回の更新で約 100 MB を取り直す |
| B. npm パッケージ | Node を入れる →（Windows は Java も）→ コマンド 1 行 → 同意 | 小さく、更新が楽。端末と Node に慣れた人向け |
| C. 今のまま（`git clone`） | 7 つの手順（`docs/setup.md`） | 作るものがない。#117 の作者には難しい |

A を選んでも、同じ束から B を後で足せる。

### 2. 第三者の配布物を同梱してよいか

| 選択肢 | 影響 |
| --- | --- |
| **Node・JRE・npm の依存だけ同梱する（推奨）** | JRE は GPLv2+CE なので、許諾文の同梱とソースの入手先の案内が要る（推定）。Chunker と Geyser の対応表は、今と同じく初回に取得する |
| Chunker と Geyser の元データも同梱する | どちらも表示は MIT。初回の取得が約 32 MB 減る。Geyser には Mojang の素材についての留保がある（[第三者データの調査](third-party-data.md)） |
| 何も同梱しない | 公開の形は B か C になる |

どれを選んでも、Mojang の `server.jar` と、そこから作るデータは同梱しない（#107）。

### 3. Windows のコード署名に費用をかけるか

推奨は、**最初は署名しない**。ダウンロードした zip の実行時に警告が出るかは未確認なので、公開の前に別の PC で確かめ、作者がつまずくと分かってから考える。

### 4. skill の対応 OS をどこまでにするか

| 選択肢 | 影響 |
| --- | --- |
| **Linux と、Windows の WSL2（推奨）** | 追加の実装はほぼない。Windows の作者は WSL2 を入れる必要がある |
| Windows でも直接動かす | 作者の導入は減る。ブリッジの移植と、Windows での実機テストを保守する負担が増える |
| Linux だけ | Windows の作者は、ほかの人が作った書き直しの取り込みだけができる |

## 要るものの一覧

「変換」は作者の PC で変換に要るもの、「skill」は書き直しの検証に足すもの、「開発」は開発だけに要るもの。大きさは、MB がダウンロード、MiB が展開後（`du`）。更新の頻度は、リポジトリの履歴（2026-11-15〜12-31）で固定版を上げた回数。

### 変換器の版で決まる固定の資材

| もの | 変換 | skill | 開発 | 取得元 | 大きさ | ライセンス | 更新 | 根拠 |
| --- | :-: | :-: | :-: | --- | --- | --- | --- | --- |
| Node.js 24 以上 | ○ | ○ | ○ | nodejs.org | Linux 122 MiB、Windows 87 MiB（実行ファイルだけ） | MIT ほか（同梱物の一覧が `LICENSE` にある） | 24 系の保守に合わせる | `package.json:8` |
| Java 25 以上 | ○ | ○ | ○ | Adoptium（自動取得は Linux x64 だけ） | JRE 61.7 MB。jlink で Linux 66 MiB、Windows 54 MiB | GPLv2+CE | 0 回 | `tools/servers.json:3`、`packages/converter/src/java-runtime.ts:10`、`tools/setup-assets.ts:66` |
| Chunker 1.22.1 | ○ | ○ | ○ | GitHub Releases | 32.0 MB | MIT | 1 回 | `tools/servers.json:34`、`tools/setup-assets.ts:81`、`packages/converter/src/convert-output.ts:117` |
| Geyser の対応表の元 | ○ | ○ | ○ | GitHub（固定 revision） | 0.5 MB。作った表は約 10 MiB | MIT（`NOTICE.txt` も添える） | 1 回 | `packages/converter/src/geyser-source.ts:2`、`packages/converter/src/geyser.ts:99`、`packages/converter/src/license-notices.ts:9` |
| Java 26.3 の `server.jar` と、作ったレポート | ○ | ○ | ○ | Mojang | 62.3 MB。展開後は、文法 146 MiB とレポートの写し 19 MiB | Minecraft EULA | 0 回 | `tools/servers.json:8`、`tools/setup-converter.ts`（固定版を必ず足す）、`packages/converter/src/convert-output.ts:118` |
| `typescript`・`esbuild` | ○（BE 側の書き直しを取り込むときだけ動く） | ○ | ○ | npm（OS ごとの実行ファイル） | 約 31 MiB・約 11 MiB | Apache-2.0・MIT | 依存に入れてから 0 回 | `packages/converter/package.json:15`・`:17`、`packages/converter/src/bedrock-rewrites.ts:53`・`:63` |
| `@minecraft/server`・`server-ui` の型 | ○（同上） | ○ | ○ | npm | 約 2 MiB（依存の型を含む） | MIT | BE の更新に合わせる | `packages/converter/package.json:12`、`packages/converter/src/bedrock-rewrites.ts:17` |
| `adm-zip`・`fflate` | ○ | ○ | ○ | npm | 1 MiB 前後（束に入る） | MIT | — | `packages/converter/package.json:14`・`:16` |
| ランタイム（`main.js`）と定義 | ○ | ○ | ○ | このリポジトリでビルド | 1.6 MiB | MIT（Silkport） | 変換器と同じ | `packages/converter/src/runtime-host-bundle.ts:29`、`packages/converter/src/init-pack-writer.ts:25` |

### 入力のワールドの版で決まる資材

| もの | 変換 | skill | 開発 | 取得元 | 大きさ | ライセンス | 更新 | 根拠 |
| --- | :-: | :-: | :-: | --- | --- | --- | --- | --- |
| ワールドの版の `server.jar` と、作ったレポート（22 版から 1 つ） | ○ | ○ | 全版 | Mojang | 47.8〜62.3 MB。1.20.4 は展開後 109 MiB | Minecraft EULA | 版ごとに固定。対応する版の追加だけ | `tools/java-grammars.json`、`packages/converter/src/java-grammars.ts:102`・`:191`、`packages/converter/src/convert-output.ts:112` |

### 変換には要らないもの

| もの | 変換 | skill | 開発 | 取得元 | 大きさ | ライセンス | 更新 | 根拠 |
| --- | :-: | :-: | :-: | --- | --- | --- | --- | --- |
| BDS 1.26.71.1（Linux） | — | ○ | ○ | minecraft.net | 102.1 MB、展開後 333 MiB | Minecraft EULA | 3 回 | `tools/servers.json:30`、`tools/setup-servers.ts:32` |
| Java 26.3 サーバーの実行 | — | ○ | ○ | Mojang（上と同じ jar） | 展開後 127 MiB | Minecraft EULA | 0 回 | `tools/setup-servers.ts:14`、`packages/bridge/src/java.ts:196` |
| Fabric Loader と Carpet（26.3） | — | ○（試験プレイヤー） | ○ | FabricMC、GitHub | 1.7 MB。初回の起動で Minecraft とライブラリも取得する | 未確認（配布元の表示を読んでいない） | Java の版に合わせる | `tools/servers.json:16`、`tools/setup-assets.ts:92` |
| Fabric Loader と Carpet（旧版 4 つ） | — | ○（その版で試験プレイヤーを使うとき） | ○ | 同上 | 版ごとに約 1.7 MB | MIT（`legacy-carpet.json` の注記） | 固定 | `packages/bridge/src/scenario/legacy-carpet.json`、`packages/bridge/src/scenario/legacy-carpet.ts:43` |
| 検証パックとブリッジ | — | ○ | ○ | このリポジトリでビルド | 24 KiB（パック） | MIT（Silkport） | BE の更新に合わせる | `packages/bridge/src/paths.ts:21`、`packages/bridge/src/bedrock.ts:192` |
| `vitest` | — | ○ | ○ | npm | 依存を含む `node_modules` 全体で 118 MiB | MIT | — | `package.json:46`、`.claude/skills/tier3-rewrite/SKILL.md`（手順 5・7） |

## 減らせるもの

- **ワールドの版だけを取得する**のは今もできている。残りの手間は、作者が版を調べて指定すること。試作の入口は `level.dat` から版を読み、足りない版だけを準備した（実測）
- **準備の後の置き場所は約 3 分の 1 にできる**。1.20.4 の作品の変換が読んだのは 101 MiB で、準備の後には約 315 MiB が残る（実測、どちらも JRE を除く）。残りは、データ生成が展開したライブラリと、レポートの写し。ほかに `server.jar` と Chunker の写しが、ホームの `.cache` に 138 MiB ある
- **26.3 の `server.jar`（62.3 MB）の取得は、今の作りでは省けない**。26.3 以外の作品でも、Geyser の対応表を作るのに 26.3 の `blocks.json` が要る（`tools/setup-converter.ts`）。変換用の表を先に作って同梱すれば省けるが、Mojang のデータに由来する表を配ることになり、#107 の結論に触れる。提案には含めない

## 形の比較

実測の列は、すべて同じ作品（Java 1.20.4、`Reversi.zip`）か合成ワールドで確かめた。

| | A. Node・JRE 同梱の zip | B. npm パッケージ | D. 単一の実行ファイル（SEA） | C. 今の `git clone` |
| --- | --- | --- | --- | --- |
| 事前に入れるもの | なし | Node。Windows は Java も | Java | Git・Node。Linux x64 以外は Java も |
| 初回の手順 | 展開 → 実行 → 同意 | 導入 → `npx` → 同意 | 展開 → 実行 → 同意 | 7 つ |
| 配布物の大きさ | Linux 104.7 MB、Windows 91.1 MB | 2.2 MB（依存は別） | 本体 129.0 MB（gzip で 44.2 MB）と、隣に置く資材 | 依存を含む `node_modules` 118 MiB |
| 初回の取得（1.20.4） | 約 144 MB | 約 144 MB と、Linux は JRE 61.7 MB | 約 144 MB | B と同じ |
| Linux | 変換できた（素の Debian） | 変換できた（`node:24`） | 変換だけできた | 変換できた |
| Windows | 変換できた | 未確認 | 未確認 | 合成ワールドは変換できた（#929） |
| BE 側の書き直しの取り込み | Linux・Windows でできた | 未確認 | **失敗**（変換器の修正が要る） | できる（#1174） |
| 更新 | zip を取り直す。取得済みの資材を引き継ぐには、置き場所を分ける必要がある | `npm update`。資材がパッケージの中にあるので、更新で消える見込み（推定） | A と同じ | `git pull` の後に 3 つのコマンド |
| EULA の確認 | 初回の対話。自動化には `--accept-mojang-eula` | 同じ | 同じ | `setup:converter` の引数（実装済み） |

D を推さない理由は 3 つ。

1. 1 つのファイルにならない。esbuild・TypeScript の実行ファイル、JRE、Chunker は外に要る
2. TypeScript を `process.execPath` で起動しているため、書き直しの取り込みが失敗した（実測）
3. Node を中に持つので、A より小さくならない

A の JRE を作者の Java に任せる形もあるが、Java 25 以上が要り、旧版の Minecraft を遊ぶ作者の Java が 17 や 21 なら動かない。同梱で増えるのは展開後 54〜66 MiB なので、同梱を勧める。

## EULA の確認の置き場所

同意は `setup:converter` で確かめ、同意がなければ何も取得しない（実装済み、`tools/setup-converter.ts`）。配布物では、**入口が「取得が必要になったとき」に 1 度だけ聞く**ことを提案する。試作では次の順にした（実測）。

1. 入力の版を読む
2. 足りない資材があれば、取得するものと EULA の URL を示して `[y/N]` を聞く
3. 端末がなく `--accept-mojang-eula` もなければ、何も取得せずに終わる
4. 2 回目からは、足りない資材がなければ聞かない

新しい版のワールドを変換するときは、もう 1 度聞く。同意をファイルに残して以後は省く形は、所有者が望めば足せる。

## Windows の作者が skill を使う形

| | WSL2 で動かす | Windows 版 BDS でブリッジを動かす | 書き直しは別の Linux で作り、取り込むだけ |
| --- | --- | --- | --- |
| 動いたか | 開発機が WSL2 で、Java と BDS の照合が通った（実測） | **未確認**。Windows 版 BDS の配布はある（93.0 MB） | 取り込みは Windows で採用された（実測） |
| 作者が入れるもの | WSL2、Node、Git、`jq`、エージェント | Node、Git、bash と `jq`、エージェント | zip だけ |
| 変換器に要る変更 | ほぼない | 下の一覧 | なし |
| 弱い点 | WSL2 の導入が 1 段増える。Windows 側のフォルダに置いたときの速さは未確認 | Windows の実機テストを CI に足し、保守し続ける | 作者だけでは直せない。作品を預ける相手が要る |

Windows 版 BDS で動かすときに直す場所（ソースを読んだだけ。未確認）:

- BDS の取得元が Linux だけ（`tools/servers.json:30`）
- 起動するファイル名が `./bedrock_server`（`packages/bridge/src/bedrock.ts:132`・`:234`）
- Java のパスが `servers/jre/bin/java` で、`.exe` がない（`packages/bridge/src/paths.ts:17`）
- 停止の処理が `SIGQUIT` を使う（`packages/bridge/src/process.ts:60`）
- skill の手順が bash・`jq`・`sha256sum` を使う（`.claude/skills/tier3-rewrite/SKILL.md`）

## 案 A を実装するときに要ること

- 変換器に版番号を付ける。今は git のコミットで示すため、配布物では `converterVersion` が「不明」になる（実測。`packages/converter/src/convert-output.ts:42`）
- 取得した資材を、配布物の外（利用者ごとのデータの場所）に置く。更新のたびに約 144 MB を取り直さずに済む
- 作者向けの案内を `npm run …` から配布物のコマンドに替える（`packages/converter/src/grammar-guidance.ts:22`、`packages/converter/src/convert-output.ts:121`）
- Node・JRE・npm の依存の許諾表示を同梱する。試作は Node の `LICENSE` を入れていない
- 配布物を CI で作り、Windows と Linux で変換まで確かめる
- 公開の前に、別の Windows PC で、エクスプローラーでの展開、ZIP のドラッグ＆ドロップ、実行時の警告を確かめる（未確認）
