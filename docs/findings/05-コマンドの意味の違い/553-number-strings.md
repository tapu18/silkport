# `string storage` の float・double の表記（#553）

Java 26.3（JRE 25.0.5）で `data modify storage … string storage …` に float・double を渡し、シナリオ [`datapack/storage-number-strings`](../../../scenarios/datapack/storage-number-strings.json)（`.java.json`）に記録した。`packages/bridge/src/runtime-storage-ir.data.test.ts` が中核を、`packages/bridge/src/scenario/scenarios.servers.test.ts` が BDS 1.26.71.1 を、値・result・success ごとこの記録と照合する。

**表記は `Float.toString`・`Double.toString` に `f`・`d` を付けたもの。** 絶対値が 0.001 以上 1000 万未満なら小数、それ以外は `E` の指数表記になる。

| 元の値 | 文字列 |
| --- | --- |
| `0.1f` | `0.1f` |
| `-0.0f`・`-0.0d` | `0.0f`・`0.0d` |
| `9999999.0f`・`1.0E7f` | `9999999.0f`・`1.0E7f` |
| `0.001f`・`9.9999994E-4f` | `0.001f`・`9.999999E-4f` |
| `16777216.0f` | `1.6777216E7f` |
| 最小の非正規化数 | `1.4E-45f`・`4.9E-324d` |
| `131072.125f`・`131072.375f` | `131072.12f`・`131072.38f` |
| float に収まらない `execute store … float` | `Infinityf`・`-Infinityf` |
| double に収まらない `execute store … double` | `Infinityd`・`-Infinityd` |

- 桁数は、同じ値に読み戻せる最も短いもの（2 桁以上）。同じ短さなら元の値に最も近いものを選び、ちょうど中間なら末尾が偶数の方にする（`131072.12`）。JavaScript の `toPrecision` は中間で切り上げるので、そのままでは違う値になる。
- 切り出しの位置は、型の接尾辞まで含めた文字列で数える。`1.0E10f` の `0 -1` は `1.0E10`、`4.9E-324d` の `-5 -1` は `-324`。`0.1f`（4 文字）の開始 4 は空文字列で成功し、開始 5・終了 5・開始 -5 は失敗する（result・success とも 0）。
- 中核の書式（`packages/core/src/features/text/nbt-format.ts`）を JRE 25.0.5 の出力と比べた。各指数の境界と乱数の計 564 万値（seed 553 と 7）で差はなかった。直す前は、非正規化数・中間の値・2 の累乗の float に差があった。この書式は `tellraw` などの `nbt` コンポーネントと共通。代表の値は `packages/core/src/features/text/nbt-format.test.ts` に残した。
- NaN の表記は、JRE の `NaN` との一致を上の比較で確かめた。storage に置いたときは [#1951 の実測](1951-infinite-storage.md)。
- シナリオは無限大を関数の中で作り、読んだ後に消す。作った当時は非有限の値を保存できなかったため。残したままの保存は `datapack/storage-infinite-saved` で確かめる（#1951）。
