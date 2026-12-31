# Node・JRE を同梱した配布形の試作（#352）

2026-12-31、開発機（Intel Core i5-11400、WSL2 `5.15.167.4-microsoft-standard-WSL2`、Windows `10.0.26300`）、`b7135085` のソース。試作のスクリプトは `tools/distribution-poc/`。配布はしていない。入力は[許諾台帳](../../world-permissions.md)の「Reversi v1.1.0」（作者 Yurufu、MIT、Java 1.20.4、`Reversi.zip`）と、`tools/converter-smoke.ts` の合成ワールド（Java 26.3）。

## 作り方

`build.ts` は、`setup:converter`・`convert` の CLI と入口（`launcher.ts`）を esbuild で JS に束ね、次を1つのディレクトリに置く。

- Node.js 24.24.0 の実行ファイル（公式の配布物）
- `jlink` で作った JRE（Temurin 25.0.5+8。モジュールは `java.se`・`jdk.unsupported`・`jdk.zipfs`・`jdk.jfr`・`jdk.crypto.ec`）。Windows 用も、公式の Windows 用 jmods を使って Linux の `jlink` で作れた
- 対象の OS の esbuild・TypeScript、Script API の型、ビルド済みのランタイム

```sh
node tools/distribution-poc/build.ts linux <出力> <Linux の node> <JDK の jlink>
node tools/distribution-poc/build.ts win32 <出力> <Windows の node.exe> <JDK の jlink> <Windows の jmods>
```

| | 圧縮後 | 展開後 | 内訳（展開後、MiB） |
| --- | ---: | ---: | --- |
| Linux x64（`tar.gz`） | 104.7 MB | 241 MiB | Node 122、JRE 66、npm の依存 46、変換器 約 7 |
| Windows x64（`zip`） | 91.1 MB | 195 MiB | Node 87、JRE 54、npm の依存 46、変換器 約 7 |

## Linux: 何も入っていないコンテナから変換

`debian:stable-slim` のコンテナ。`node`・`npm`・`java`・`git`・`curl`・`unzip` はなく、リポジトリの `servers/` もキャッシュも渡していない。

```sh
tar xzf silkport.tar.gz
silkport/silkport map.zip                      # 端末で「同意しますか？ [y/N]」に y
silkport/silkport map.zip --out again.mcworld  # 2 回目
```

| 実行 | 結果 | 時間 |
| --- | --- | --- |
| 展開 | — | 2 秒 |
| 同意なし（標準入力が端末でない） | EULA の URL を示して終了コード 1。`servers/` は同梱の `jre` だけで、何も取得しない | — |
| 1 回目 | 終了コード 0。`map.mcworld`（1.86 MB）・`.report.json`・`.report.md` ができた | 準備 32.0 秒＋変換 14.0 秒 |
| 2 回目 | 終了コード 0。何も取得しない | 変換 13.5 秒 |

- 準備で取得したものは Chunker 32.0 MB、Java 1.20.4 の `server.jar` 49.2 MB、Java 26.3 の `server.jar` 62.3 MB、Geyser の対応表の元 0.5 MB の計 約 144 MB
- 準備の後、配布物のディレクトリは 553 MiB、ほかにホームの `.cache` に 138 MiB
- `.report.json` は、同じ入力をリポジトリの `convert:world` で変換した結果と、`input`・`converterVersion` を除いて一致した（要対応はどちらも 8 件）。`.mcworld` のバイト列は、同じ環境の 2 回の間でも大きさが違うので比べていない
- `converterVersion` は「不明（git のコミットを取得できない）」になった
- BE 側の実装を含む書き直しの束（`--rewrites`）も採用された。最初の試作では `@je2be/core` を `node_modules` に置いておらず、型検査に失敗して不採用になった

## Windows: `node.exe`・`java.exe` を同梱した zip から変換

WSL から PowerShell 5.1 を呼び、`PATH` を `C:\Windows\System32` だけ、`JAVA_HOME` なしにして `silkport.cmd` を実行した。置き場所は一時ディレクトリの下の `作業 フォルダ`、入力は `配布 マップ.zip`。

- 同じ作品を変換できた。終了コード 0、準備 35.1 秒＋変換 31.3 秒。`.report.json` は Linux の結果と、ファイル名と `converterVersion` を除いて一致した
- 合成ワールドと書き直しの束（`--rewrites`）の変換は 12 秒で、書き直しは採用された
- 入力を渡すだけの `cmd /c ""…\silkport.cmd" "…\map.zip" …"` でも変換できた
- 標準入力が端末でなければ、同意を求めた後に終了コード 1 で終わり、対応表も出力も作らなかった
- `Expand-Archive` での展開に 33 秒かかった

確かめていないもの: エクスプローラーでの展開とドラッグ＆ドロップ、ダウンロードした zip への SmartScreen などの警告、開発用の道具がない別の PC、Arm 版 Windows、できた `.mcworld` を BE で開くこと。

## 1 回の変換が読む資材

Linux の配布物で `strace -f -e trace=openat,execve` を付け、同じ作品（1.20.4）を変換した。`servers/` のうち開いたのは次だけだった。

- 作品の版: `commands.json`・`blocks.json`・`registries.json`・`grammar.json`・`server.jar`
- 固定版（26.3）: `commands.json`・`grammar.json`
- `mappings.json` と許諾表示 2 件、Chunker の jar、JRE

これに、存在を確かめられる 26.3 の `blocks.json` を足した 101 MiB（JRE を除く）だけを置いて変換しても、レポートは出力のファイル名と `converterVersion` を除いて一致した。準備の後に残る約 315 MiB（JRE を除く）の約 3 分の 1 にあたる。26.3 の `server.jar` はこの作品では開かなかったが、独自レシピのある作品では使う経路がある（`packages/converter/src/datapacks.ts:33`）ため、いつも要らないとは言えない。

## ほかの形

- **Node の単一実行ファイル（SEA）**: Linux で、変換の CLI を埋め込んだ実行ファイルは 129.0 MB（gzip で 44.2 MB）。`tools/`・`packages/`・`node_modules/`・`servers/` を隣に置けば合成ワールドを変換できた。隣になければ `tools/servers.json` がなく起動に失敗した。`--rewrites` は不採用になった。型検査が `process.execPath` を Node として使い（`packages/converter/src/bedrock-rewrites.ts:53`）、SEA では変換器自身が起動するため
- **npm パッケージ**: 同じ束から Node・JRE・依存を除いた `npm pack` は 2.2 MB。`node:24` のコンテナで `npm install <tgz>` が 4 秒、`npx silkport map.zip --accept-mojang-eula` が 69 秒で終わり、同じ作品を変換できた。Java はなく、Linux x64 なので `setup:converter` の JRE の取得が働いた。取得した資材は `node_modules/silkport-poc/servers/` に入った

## skill の検証と WSL2

同じ WSL2 で `tier3/bedrock-rewrite` のシナリオを流し、Java 26.3 と BDS 1.26.71.1 の照合が両方通った（47.8 秒）。Windows 版 BDS 1.26.71.1 の zip は公式の `bin-win` の URL にある（HTTP 200、93.0 MB）。ダウンロードと起動はしていない。
