## `difficulty`・`weather`・`time` の成否と結果の値（#1942）

Java 26.3 と BDS 1.26.71.1（2026-12-31）。Java の値は [`datapack/world-setting-results`](../../../scenarios/datapack/world-setting-results.java.json) で記録し、変換後の BE が同じ結果になることを同じシナリオと [`convert/world-setting-chain`](../../../scenarios/convert/world-setting-chain.json)（コマンドブロック）で確かめた。旧版は同じ内容の関数を 1.20.6・1.21.11・26.1・26.2 のサーバーで実行して比べた（1.21.11 の `time` は [`convert/time-set-1-21-11`](../../../scenarios/convert/time-set-1-21-11.json) に残した）。

### Java の成否と結果の値

| 操作 | 26.3 | 26.1・26.2 | 1.20.6・1.21.11 |
| --- | --- | --- | --- |
| `difficulty` の照会 | 0（peaceful）〜3（hard） | 同じ | 同じ |
| `difficulty` を変える・同じ値にする | 0 で成功・失敗 | 同じ | 同じ |
| `weather …` に時間を付ける・付けない | tick 数・-1 | 同じ | 同じ |
| `time set 30000` | 30000（時計の合計） | 同じ | 6000（1 日の中の時刻） |
| もう一度 `time set 30000` | 失敗 | 30000 で成功 | 6000 で成功 |
| 30000（ちょうど noon）で `time set minecraft:noon` | 失敗 | 54000 へ進む | （マーカーがない） |
| `time add`（0 を足す場合も） | 足した後の合計 | 同じ | 足した後の 1 日の中の時刻 |
| `time pause`・`time resume` | 1。既にその状態なら失敗 | 1。既にその状態でも成功 | （命令がない） |
| ネザーで `time set`・`add`・`pause`・`resume` | 失敗（既定の時計がない） | 同じ | `set` は成功し、1 日の中の時刻を返す |
| ネザーで `time of minecraft:overworld …` | オーバーワールドで実行したときと同じ | 同じ | （命令がない） |

ジ・エンドでの `time set 7` と `time of minecraft:the_end set 9` は、オーバーワールドの時刻を変えずに成功した（26.1 以降）。

### BE

- `time pause` の後、40 tick 待っても時刻は 30000 から進まず（`time of … add 1d` の分だけ増えた）、`time resume` の後は進んだ（`convert/world-setting-chain`）。
- `World.getDifficulty`・`World.getClock("minecraft:overworld").isPaused`・`getDay` と `getTimeOfDay` は、同じ関数の前の行の `difficulty`・`time` の変更をすぐに反映した。
- 時計は 1 つだけなので、ランタイムはネザーとジ・エンドで実行した `time set` などを BE に渡さずに失敗させる。

### 残る違い

- 26.1・26.2 の作品で、時計がちょうどマーカーの時刻にあるときの `time set <マーカー>` は、Java では翌日へ進み、BE では動かない。
- ジ・エンドの時計・データパックの時計・`time rate` は失敗し、レポートに出る。調査した作品では使われていない。
