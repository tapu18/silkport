# 目的の数値の書式（numberformat、#810）

Java 26.3。根拠は `packages/runtime-host/src/score-display.servers.test.ts`。各行を `execute store success`・`execute store result` で包んで実行し、保存データと中核の状態を 1 行ごとに比べた。

| `scoreboard objectives modify` の行 | 成否 | 結果の値 | スコア・表示名・表示スロット |
| --- | --- | ---: | --- |
| `shown numberformat blank`（同じ設定の 2 回目も同じ） | 成功 | 0 | 変わらない |
| `shown numberformat fixed 'Fixed'` | 成功 | 0 | 変わらない |
| `shown numberformat styled {color:'red'}` | 成功 | 0 | 変わらない |
| `shown numberformat`（解除。設定がないときの 2 回目も同じ） | 成功 | 0 | 変わらない |
| `missing numberformat blank`（目的がない） | 失敗 | — | 変わらない |

BDS は `numberformat` を構文エラーにする（[#386 の記録](scoreboard-の表示設定-386.md)）。そのため、ランタイムは書式を保存せず、上の成否と結果だけを Java に合わせ、BE の表示は数値のままにして警告を出す。

クライアントの画面は比べていない。
