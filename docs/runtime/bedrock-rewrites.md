# BE 側の実装の呼び出し（#1152）

[ランタイムの構成](../runtime-architecture.md) の一部。

Tier3 の書き直し（[設計 5.12](../design/tier3-rewrites.md#512-tier3-の書き直し)）は、関数の中身を TypeScript の実装に置き換えられる。`Datapacks.bedrock` に載った関数を呼ぶと、中核は行の代わりにホストの `bedrockFunction` を呼ぶ。関数タグ・`schedule`・`execute if function`・`return run`・マクロの引数の扱いは Java の関数と同じで、整数を返せば `return` の値、返さなければ結果なしになる。

- 実装はパックの `scripts/rewrites/<番号>.js` に置き、入口の `scripts/rewrites.js` が `registerRewrite` でワールドの読み込み前に登録する。書き直しがないパックの構成は変わらない
- 実装が動くのは書き込み可能な段階だけ。実装に届くチェーンは丸ごとその tick の後に回し（`CHAIN_RUNTIME_DEFERRED_BEDROCK`）、`je2be:run <関数>` の直接の起動も同じ列に積む
- 実装が何を読み書きするかは静的にわからないので、変換器は実装を呼ぶチェーンを、どのスコア・タグ・storage・進捗・ブロック NBT とも重なる読み書きとして数える（#1173）。同じ状態を扱う BE ネイティブ・即時ランタイムのチェーンを推移的にその tick の後へ移し（`CHAIN_RUNTIME_DEFERRED_SHARED`）、移せないものは `runtime_native_state` で報告する。同じチェーンの後ろの命令から見ると、エンティティとブロックの変化が不明な委譲として扱う
- スコアと storage はランタイムが正本。実装は渡された `scores`・`storage` で読み書きし、`runCommand` と Java の関数の呼び出しの前に、変えたスコアを BE へ投影する。`start` で登録したイベントやタイマーからの書き込みは、次の tick の先頭で投影する
- 例外はその呼び出しだけの失敗とし、`BEDROCK_FAILED` を出してランタイムは続ける。実装の中の無限ループは止められない（BDS の watchdog の対象）。呼び出しの前後の時間は tick の期限に数える
- `start` で登録したイベントやタイマーから呼んだ Java の関数は、`je2be:run <関数>` の直接の起動と同じ予算（分岐 10,000・1,000 ms）で動かす。超えたら途中の状態を確定させないよう、警告を出してランタイムを止める（#1173）
