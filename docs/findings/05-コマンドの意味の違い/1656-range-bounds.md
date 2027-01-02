# Java が読まない範囲の引数（#1656）

2027-01-03、Java 26.4.1。シナリオ `datapack/range-bounds` と `packages/bridge/src/unloaded-functions/java.json` の記録。下の表はこの版の結果。`matches`・`scores`・`distance` を拒むこと、`y_rotation=170..-170` を読むこと、マクロの行の扱いは、1.20.4・1.20.5・1.21.1・1.21.11・26.2・26.3 でも同じだった（同じ場所の `java-earlier.json`、#2249。`level` は流していない）。

| 引数 | int に収まらない数 | 最小が最大より大きい | 負の数 |
| --- | --- | --- | --- |
| `matches`、セレクタの `scores` | 拒む（`2147483648`、`..2147483648`、`-2147483649..` など） | 拒む（`5..2`） | 読む |
| セレクタの `level` | 拒む | 拒む | 拒む（`-1..`、`..-1`） |
| セレクタの `distance` | 読む（小数の範囲） | 拒む（`5..2`、`1.5..1.4`） | 拒む |
| セレクタの `x_rotation`・`y_rotation` | 確かめていない | 読む。±180 をまたぐ範囲になり、`y_rotation=170..-170` は向き 175 に一致する | 読む |

- 「拒む」引数を持つ静的な行があると、関数ごと読み込まれない（`matches`・`scores`・`distance` で確認。`level` はマクロだけで確認）
- マクロの行では具体化に失敗し、関数の 1 行目から動かない。`store result`・`store success` には 0 を書く
- マクロの行の、穴のない引数が不正なとき（`$execute if score … matches 5..2 run say $(x)`）は、関数は読み込まれるが、どの値で呼んでも動かない。範囲のほか、`tellraw` の `color:"nocolor"` でも同じ
