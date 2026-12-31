# 保存済み forceload の解除（#1960）

Java 26.3 と BDS（`tools/servers.json` の固定版）で確認した。根拠は、変換を通したワールドの `packages/bridge/src/saved-forceload.servers.test.ts` と、BDS だけの挙動の `packages/runtime-host/src/forced-areas.servers.test.ts`。

## 変換したワールド

Java で x=4096〜4159・z=-4096 の 4 チャンクと、ネザーの 1 チャンクを `forceload add` して保存し、変換した。オーバーワールドの解除はデータパックの関数で行い、同じ関数を Java でも実行して結果の値を比べた。

| 操作 | Java の結果の値 | BE |
| --- | --- | --- |
| 真ん中の 2 チャンクを `remove` | 2 | 同じ値 |
| 残りの端の 1 チャンクと、登録のないチャンクを含む範囲を `remove` | 1 | 同じ値 |
| 解除済みの範囲をもう一度 `remove` | 0（失敗） | 同じ値 |

- BE では、解除した 3 チャンクが読み込みから外れ、残した 1 チャンクとその防具立ては残った。再起動後も同じチャンクだけが読み込まれた。
- 続く `forceload remove all` で残りの 1 チャンクも外れ、再起動後も外れたままだった。ネザーのチャンクは読み込まれたまま残った。

## Script API の領域の作り直し

| 条件 | 観測 |
| --- | --- |
| 7 チャンクの領域を外す | `chunkCount` は同じ tick に 7 減る |
| 同じ tick に、真ん中の 2 チャンクを除いた 2 領域を別の名前で作る | 残した 5 チャンクと、そこに置いた防具立ては、続く 40 tick の間ずっと読み込まれていた。除いた 2 チャンクは外れた |
| 作成が終わる前の領域を外す | エラーにならず、領域の一覧からも消える |

## 残る違い

- BE のコマンドブロックに残した `tickingarea remove`・`remove_all` は、Script API の領域に届かない（`remove_all` は [#684](684-forceload-relative.md) の実測）。
- 上限で復元を省いたチャンクは、解除しても結果の値に入らない。
