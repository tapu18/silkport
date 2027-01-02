# BE のコマンドで指定できないブロック（#2202）

対象: BDS 1.26.71.1、対応表は Geyser `4d3f66f`（2027-01-02）。
根拠: `poc/command-block-ids/results.bedrock.json`（`poc/command-block-ids/command-block-ids.servers.test.ts` が BDS と照合する）。変換器の一覧との一致は `packages/bridge/src/unnamed-blocks.data.test.ts` が確かめる。

対応表の BE のブロック ID 1,325 個を 1 つずつコマンドに書いた。40 個が構文エラーになった。次の 7 通りで、エラーになる ID は同じだった。

- `setblock` と `fill` の置くブロック。それぞれ、状態の指定なしと、対応表の最初の行の状態付き
- `fill … replace <ID>`、`execute if block … <ID>`、`clone … filtered normal <ID>`

| エラーになる ID | 個数 |
| --- | ---: |
| `<色>_wool_double_slab` | 16 |
| `<色>_concrete_double_slab` | 16 |
| `calcite`・`polished_calcite`・`polished_calcite_brick`・`packed_ice_brick`・`snow_brick` の `_double_slab` | 5 |
| `moving_block`・`end_gateway`・`unknown` | 3 |

`BlockPermutation.resolve` は 1,325 個すべてを受け付けた。

ほかの 1,285 個のうち、`setblock` の直後に別のブロックになっていたのは `fire`・`soul_fire`・`bubble_column`・`flowing_water`・`flowing_lava` の 5 個だった。空中に支えなしで置いたもので、構文エラーではない。

変換器は、これらを置く行と条件に書く行を「BE のコマンドで指定できない」として変換レポートに出す。`execute if|unless block` はランタイムが判定し、シナリオ `convert/unnamed-block-conditions` で Java の記録と一致した（連続 3 回）。
