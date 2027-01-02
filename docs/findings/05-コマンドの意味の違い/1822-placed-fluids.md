# コマンドで置いた水・溶岩が流れるか（#1822）

対象: Java 26.3、BDS 1.26.71.1、Geyser mappings `03224e6f18805cfccff3bea37770320cb62193d2`。

固定版を上げた Java 26.4.1（Geyser mappings `4d3f66f`）でも、シナリオの記録は 26.3 と同じ値だった（#994）。

ガラスで囲んだ 1 マス幅の溝の端に流体を置き、200 tick 後の溝を Java と比べた。

## 変換した命令

根拠: シナリオ [`convert/placed-fluids`](../../../scenarios/convert/placed-fluids.json)（連続 3 回、スコアとブロックが Java の記録と完全に一致）。

- 関数・マクロ・コマンドブロックの `setblock` と `fill`（`replace`・`keep` を含む）、`place template`、`clone` で置いた水と溶岩が、Java と同じ水位まで流れる。
- 水源は `flowing_water ["liquid_depth"=0]`・`flowing_lava ["liquid_depth"=0]` で置く。置いた命令の次の命令から、条件には静止の ID と水位 0 で一致する。
- すでに水源・溶岩源のある位置へもう一度置く `setblock`・`fill` は、Java と同じく失敗する（0）。

## BE の命令の形ごとの違い

検証ブリッジから BE の命令を直接実行した（1 回、コミットしていない調査用スクリプト）。

| 置き方 | 静止の ID（`water`・`lava`） | `flowing_water`・`flowing_lava` |
| --- | --- | --- |
| `setblock` で 1 ブロック | 水・溶岩とも流れない | 流れる |
| `fill` で隣り合う 2 ブロック | 流れる | 流れる |
| `setblock` の後で、隣のブロックを空気にする | 流れる（水だけ測った） | — |
| その位置を `clone` で写す | 流れる（水だけ測った） | 流れる（同） |
| その位置を `structure save` して読み込む | 流れない（水だけ測った） | 流れる（同） |
| 静止の水源の上に `setblock` | — | 結果は 0 だが、流れ始める |

流れた行の 200 tick 後の水位は、どれも Java と同じだった。Java は上のどの置き方でも流れる。流れる途中の tick ごとの水位は比べていない。

## 流れない形

変換を通して 1 回測った（コミットしていないシナリオ）。Java ではどれも流れる。

| 形 | 変換後の BE | 受け持ち |
| --- | --- | --- |
| tick を止めて水源・溶岩源を置き、流れる前に保存したワールド | 水源だけが残り、流れない | 直さない（[#2222](../06-ブロック-座標/2222-saved-fluid-ticks.md)） |
| コマンドブロックの `setblock … oak_slab[waterlogged=true]` | 水没していないハーフブロックになり、水が出ない | #2223（直した。[実測](2223-placed-waterlogged.md)） |
