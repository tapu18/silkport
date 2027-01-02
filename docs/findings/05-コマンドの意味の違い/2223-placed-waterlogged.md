# コマンドで置いた水没ブロックの水（#2223）

対象: Java 26.4.1、BDS 1.26.71.1、Geyser mappings `4d3f66faca828944622b037076e63267bfc89dca`。

ガラスで囲んだ 1 マス幅の溝の端に `waterlogged=true` のブロックを置き、溝を Java と比べた。

## 変換した命令

根拠: シナリオ [`convert/placed-waterlogged`](../../../scenarios/convert/placed-waterlogged.json)（連続 3 回、スコアとブロックが Java の記録と完全に一致）。

- 関数・マクロ・コマンドブロックの `setblock`・`fill`（`keep`・`replace <条件>`・`destroy`・`hollow`・`outline` を含む）で置いたハーフブロックと塀に水が入り、200 tick 後の水位が Java と同じになる。
- 水の有無だけが違うブロックへ置くと、Java は成功し、`fill` の結果にも数える。水も同じなら失敗する（0）。`setblock … destroy` は同じブロックでも成功する。
- BE のコマンドは、水の有無だけが違うときは失敗する。ランタイムは成功に直す。

## BE で水を入れる方法

検証ブリッジから直接実行した（1 回、コミットしていない調査用スクリプト）。

| 置き方 | 水没するか | 120 tick 後に流れるか |
| --- | --- | --- |
| `setblock` の後で `Block.setWaterlogged(true)` | する | 流れる |
| `flowing_water` を `setblock`・`fill` した上に、ブロックを置く | する | 流れる |
| 静止の `water` を `setblock` した上に、ブロックを置く | する | 流れない |

対応表で `waterlogged=true` の状態を持つ 522 種（種類ごとに 1 状態）は、`setWaterlogged(true)` がすべて成功し、種類も変わらなかった。

## 水が漏れる面の違い

Java は、ブロックの形が塞いでいる面からは水を流さない。BE は塞ぐ形の一部でしか止めない。東側だけが開いた溝で 100 tick 後に比べた（1 回、コミットしていないシナリオ）。

| 置いたブロック（すべて `waterlogged=true`） | Java | BE |
| --- | --- | --- |
| `oak_leaves`・`mangrove_roots`・`copper_grate`・`barrier` | 流れない | 流れる |
| `oak_trapdoor[facing=west,open=true]`・`ladder[facing=west]` | 流れない | 流れる |
| `oak_stairs[facing=east]` | 流れない | 流れない |
| `oak_stairs[facing=west]`・`oak_slab[type=top]`・`chest`・`oak_fence`・`iron_bars`・`heavy_core`・`glow_lichen[down=true]` | 流れる | 流れる |

1 行目の種類は全面が塞がり、Java ではどこにも流れない。BE で水を入れると周りが水浸しになるため、変換後は水を入れずに置く。

## 水没ブロックの上への配置

検証ブリッジから直接実行した（1 回、同上）。Java の `setblock`・`fill` は水ごと置き換えるが、BE は水を残す。

| 水没したハーフブロックへ置くもの | BE の結果 |
| --- | --- |
| 同じハーフブロック（水没なし） | 失敗し、水没したまま |
| 階段（`setblock`・`fill`・`destroy`） | 水没した階段になる |
| 空気（`setblock`・`fill`） | 水源が残り、流れる |
| 石 | 水は消える |

ランタイムは残った水を消す（[#2262](2262-over-waterlogged.md)）。
