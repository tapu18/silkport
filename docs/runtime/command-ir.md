# 受け渡しとビルド

[ランタイムの構成](../runtime-architecture.md) の一部。

通常の関数は変換時に解析し版付き IR で渡す。IR 版と入力文法版を記録し、未知版と非対応命令を黙って実行しない。全本文をゲーム内でパースする案は反復解析と文法依存が増えるため採らない。IR の直列化形式は下記の版 1 とする。マクロも変換時に元版の文法で解析し、IR に型付きの穴を記録する（#316）。生成パックへの Java 文法の同梱は #107 の所有者判断に従う。

## 変換元の Java の版の規則（#2004）

変換元の版で変わるランタイムの動きは、初期化パックの `versionRules` 1 つで渡す。変換器が `versionRulesFor(DataVersion)` で作り、最新版と違う規則だけを入れる。間の `convert.ts`・`init-pack-writer.ts`・`data.d.ts`・`main.ts` は中身を見ずに渡すので、規則を足しても編集しない。

規則の足し方：

1. `packages/core/src/command/version.ts` に、DataVersion から値を決める関数を書き、`versionRuleTable` に 1 行足す。最新版と同じときは `false` か `undefined` を返す。値は JSON にできる形にする
2. 使う処理で読む。ホストは `packages/runtime-host/src/version-rules.ts` の `versionRules.<名前>`、中核は `state.versionRules.<名前>`。値はワールドの読み込み時に入るので、モジュールの読み込み時に写し取らない

4 ファイルに規則の名前がないことと、表に足した規則がランタイムの読み取りまで届くことは `packages/runtime-host/src/version-rules.test.ts` が確かめる。

## CommandIR の直列化（スキーマ版 1）

`serializeCommandIR` は JSON オブジェクト `{ "schemaVersion": 1, "document": ... }` を返す。document は `grammarVersion`（入力文法の版を表す空でない文字列）、`textFormat`（`json` または `snbt`）、`ir`（`CommandIR`）を持つ。文法版を記録するだけで、版間の正規化や文法の互換性判定は行わない。マクロ行の IR は追加で `macro` を持つ。元版・テキスト形式と、穴のある引数の位置、型・読み取り条件、固定文字列と変数キーを保持する。

JSON の値は型を失わないよう再帰的に符号化する。文字列・真偽値・有限数・null はそのまま、配列は `["array", ...要素]`、通常オブジェクトは `["object", [キー, 値], ...]`、文字列キーの Map は `["map", [キー, 値], ...]` とする。整数型配列は `["int8", ...数値]`、`["int32", ...数値]`、`["int64", ...十進文字列]`、bigint は `["bigint", 十進文字列]`、負のゼロは `["number", "-0"]` とする。long は符号付き 64 ビットの範囲、配列の整数も各型の範囲に限る。オブジェクトと Map のキー重複、未知のタグ、構造不正、未知のスキーマ版は `deserializeCommandIR` が診断として拒否する。復号後の IR と引数の構造も検証し、非対応命令の実行可否は解釈器が別途判定する。

シナリオ中の通常コマンドの件数と、直列化した合計の大きさは、Java 26.3 の生成文法を使う Node テストが出す（`npx vitest run packages/bridge/src/ir-codec.data.test.ts --reporter=verbose --silent=false` の `scenario IR:` の行）。各コマンドを独立した文書として数え、マクロ行を除く。圧縮前の値であり、パック全体の大きさではない。

文法・対応表・パーサをパックに含める案の大きさと起動時間は、#141 の時点の [PoC](../../poc/runtime-load/README.md) と[実測](../findings/22-execute-の追加修飾句-134/03-ランタイム用パーサ-文法-対応表の読み込み-141.md)にある。製品のバンドルには文法・対応表を含めない。

`npm run build:pack` は runtime-host を型検査してから esbuild で `@je2be/core/runtime` と共に単一 ES モジュールに束ねる。中核の実行入口だけを参照し、文法・対応表は含めない。`@minecraft/server` と変換器が作る `data.js` は外部のままにし、変換器はバンドルとデータをパックに配置する。従来の `.js` 相対 import は tsc 出力を直接配布するためだったが、束ねる方式に合わせ `.ts` に統一した。`erasableSyntaxOnly` を維持する。ビルドは外部 import の許可リストと成果物の Node API 名を検査する。

検証・計測用のプローブ（#968）は `packages/runtime-host/src/probe/` に置き、runtime-host と一緒に型検査する。製品のバンドルには含めず、含めるとビルドが失敗する。製品側に置くのは型付きの空のフック（`probe-hooks.ts` の `probeHooks`）だけ。テストと `smoke:corpus` は `packages/bridge/src/pack-probe.ts` の `installPackProbe` で、生成済みのパックにプローブと新しいエントリを足す。エントリは元のエントリ（`main.js` か `rewrites.js`）、プローブの順に読み込み、`main.js` は書き換えない。プローブを足すときの決まり：

- ランタイムの値は `../main.js` から import する。`../host.ts` などを直接 import すると別の実体が複製されるため、`buildProbe` が拒否する（型だけの import はよい）
- Node 側から渡す設定と、やり取りする JSON の型は `packages/bridge/src/probe-contract.ts` に書く。設定は定数 `PROBE_CONFIG` として埋め込まれる

バンドルの大きさ（非圧縮、生成データ・manifest を除く）は、`npm run build:runtime-host` の後に `wc -c packages/runtime-host/pack/scripts/main.js` で出す。空ワールドの BDS の起動要求から中核の命令の結果ログまでの時間は、`packages/runtime-host/src/bundle.servers.test.ts` が3回測り、大きさと共に `servers/runtime-bundle-results.json` に書く。ワールド読み込みを含む時間であり、中核だけの初期化時間や製品の性能ではない。骨組みの時点の値は [#217 の実測](../findings/23-Java-版別シナリオの記録-216/04-中核を束ねた-BDS-パックの起動-217.md)にある。

**正規化できない行（#1384）**：元の版の文法では読めるが `normalizeCommandIR` が失敗する関数の行は、`unconvertedLine` が `source` と、ランタイムにない execute 段 `unconverted` だけの IR にして関数に残す。Java はその関数を読み込むため、関数は落とさない。実行するとその行だけが `unsupported execute step` で失敗し、後ろの行が動く。段のリテラル `store`・`return` は、その行の結果を後ろが使い得ることを変換器に伝える。`return run` の先だけが正規化できない場合は外側を残すので、命令が失敗しても関数はそこで終わる。条件の側が正規化できない場合は、`return` を含む行でも関数は終わらない。`execute store` の書き込み先は元の値のまま残る。文法で読めない行を含む関数は、Java と同じく読み込まない。
