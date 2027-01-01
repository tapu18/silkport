# ワールドに保存された `schedule` の予約と、変換後の引き継ぎ（#1830）

2027-01-02。Java が保存した 22 版（1.20〜26.3）のワールド（[記録](../23-Java-版別シナリオの記録-216/1786-saved-data-by-version.md)）の予約を読み、変換後の BDS（版は `tools/servers.json`）で、残りの時間どおりに動くことを確かめた。

## 保存形式

| 項目 | 1.20〜1.21.11 | 26.1 以降 |
| --- | --- | --- |
| 場所 | `level.dat` の `Data.ScheduledEvents` | `data/minecraft/scheduled_events.dat` の `data.events` |
| 予約 | `{Name, TriggerTime, Callback {Type, Name}}` | `{id, trigger_time, callback {type, id}}` |
| 期限の起点（ゲーム時刻） | `level.dat` の `Data.Time` | 同じ |

期限はゲーム時刻の絶対値で、残りは「期限 − `Time`」になる。`schedule function w:later 10000` の予約は、22 版すべてで残り 9,900 tick より多く 10,000 tick 以下と読めた（保存までに進んだ分だけ減る。`packages/bridge/src/saved-data.data.test.ts`）。

## 変換後の実行

`scenarios/convert/saved-schedules`（Java 26.3）と `saved-schedules-1-21-4`（Java 1.21.4）で、tick を止めて予約し、保存したワールドを変換した。保存から数えた tick（`#minecraft:tick` の関数で数える）が、Java の続きの結果と BDS の結果で一致した。固定版を上げた Java 26.4.1 でも、`saved-schedules` の記録は 26.3 と同じ値だった（#994）。

| 保存した予約 | 実行した tick |
| --- | --- |
| 1 tick 後 | 1 |
| 同じ関数を `append` で 20・33 tick 後 | 20 と 33 |
| 関数タグを 26 tick 後 | 26 |
| 5 tick 後に始まり、7 tick ごとに自分を予約し直す関数（5 回） | 最後は 33 |
| 同じ 30 tick 後の 2 つの関数 | 予約した順 |
| 12 tick 後の関数が `schedule clear` する、40 tick 後の予約 | 実行しない（`clear` は成功） |
| 12 tick 後の関数が 9 tick 後に `replace` する、50 tick 後の予約 | 21 だけ |
