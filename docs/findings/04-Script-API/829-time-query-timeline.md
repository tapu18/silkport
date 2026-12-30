## 26.x の time query time と timeline（#829）

Java 26.3 と BDS 1.26.71.1（2026-12-30）。根拠は [datapack/time-query](../../../scenarios/datapack/time-query.json)（関数）と [convert/time-query-chain](../../../scenarios/convert/time-query-chain.json)（コマンドブロック）の Java の記録と BDS の照合（各 3 回成功）。

### Java の値

| 命令 | 413000（`time set 400000`・`time add 13000`）での値 | 意味 |
| --- | --- | --- |
| `time query time` | 413000 | 時計の合計 tick。周期で折り返さない |
| `time query minecraft:day`・`minecraft:villager_schedule` | 5000 | 24000 の周期内の位置 |
| `… repetition` | 17 | 過ぎた周期の回数 |
| `time query minecraft:moon`・`… repetition` | 29000・2 | 周期は 192000 |
| `time query minecraft:early_game`・`… repetition` | 413000・0 | 周期がない。位置は合計、回数は常に 0 |

- 23999 から `time add 1` した後は、`day` の位置が 0、回数が 1、`time` は 24000 になる。
- 時計はディメンションごとの既定のものを読む。ネザーには既定の時計がなく、`time query time` も timeline もすべて失敗する（成功 0、結果 0）。ジ・エンドの既定は `minecraft:the_end` で、`time query time` は別の値を返し、上の 4 つの timeline は失敗する。
- `time of minecraft:overworld query …` は、どのディメンションからでもオーバーワールドの値を返す。`time of minecraft:the_end query minecraft:day` は失敗する。
- 合計が int の上限に届くと、`time query time` と `early_game` は 2147483647 で割った余りになる（2147483647 で 0、2147483648 で 1）。`day` の位置と回数は折り返す前の合計から求まる（2147483648 で 11648 と 89478）。リポジトリ外の一時的なシナリオで 1 回だけ記録した。

### BE での扱い

- ランタイムが `world.getDay()` と `world.getTimeOfDay()` から合計を求めて答える。上の値とネザー・ジ・エンドの失敗は、BDS で Java と一致した。
- ジ・エンドの時計は BE にない。そこでの `time query time` は、ランタイムが未対応として失敗する（シナリオの `knownDiffs`）。
- コマンドブロックでは、同じチェーンの前の `time set`・`time add` の後の値を読む。そのため、これらの照会を含むチェーンは書き込みできる段階へ移す。
