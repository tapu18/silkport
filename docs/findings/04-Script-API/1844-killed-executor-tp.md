# kill した実行者を動かす命令（#1844）

Java 26.3 と BDS 1.26.71.1 で 2026-12-29 に測った。根拠はシナリオ [`killed-executor-move`](../../../scenarios/datapack/killed-executor-move.json) と [Java の記録](../../../scenarios/datapack/killed-executor-move.java.json)。`marker`・`interaction`・`text_display` を `kill @s` した後、同じ関数の後の行で動かした。3 種とも同じ結果だった。

| 後の行 | Java の成否 | Java の位置・向き |
| --- | --- | --- |
| `tp @s ~ ~1 ~`、`tp ~ ~3 ~` | 成功（1） | 変わらない |
| `tp @s ~ ~2 ~ 90 0`、`tp @s … facing entity … eyes` | 成功（1） | 位置も向きも変わらない |
| `tp @s <エンティティ>` | 成功（1） | 変わらない |
| `tp @s <エンティティ>` で行き先が 0 体 | 失敗（0） | 変わらない |
| `rotate @s 45 0` | 成功（1） | 向きが変わる |
| `data modify entity @s Pos[1] set value …`、`Rotation[0]` | 成功（1） | 変わる。後の `execute at @s` も書いた位置になる |

- 動かないのは `tp` だけ。NBT の書き込みと `rotate` は、`kill` した後でも効く。
- 手当ての前の BE は `tp` で動き、向きも変わった。行き先がエンティティの `tp @s` は、BE の `@e` の命令として先に代わりのエンティティを取り除くため、失敗した。
- 今のランタイムは、`kill` した代わりのエンティティが実行者の `tp` を BE に渡さず、行き先があれば 1 体として数える。シナリオの全項目が Java と一致した。
