# スコアの見せ方だけを変える設定（rendertype・displayautoupdate・players display numberformat、#2267）

Java 26.4.1。根拠は `packages/runtime-host/src/score-display.servers.test.ts`。各行を `execute store success`・`execute store result` で包んで実行し、保存データと中核の状態を 1 行ごとに比べた。

| `scoreboard` の行 | 成否 | 結果の値 | スコア・表示名・表示スロット |
| --- | --- | ---: | --- |
| `objectives modify shown rendertype hearts`（同じ設定の 2 回目も同じ）・`integer` | 成功 | 0 | 変わらない |
| `objectives modify shown displayautoupdate true`（同じ設定の 2 回目も同じ）・`false` | 成功 | 0 | 変わらない |
| `objectives modify missing …`（目的がない。両方の形） | 失敗 | — | 変わらない |
| `players display numberformat fake shown blank`（2 回目も同じ）・`fixed 'Fixed'`・`styled {color:'red'}` | 成功 | 1 | 変わらない |
| `players display numberformat fake shown`（解除） | 成功 | 1 | 変わらない |
| `players display numberformat <スコアのない保持者> shown [blank]`（設定・解除とも） | 成功 | 1 | **0 のスコアが作られる** |
| `players display numberformat unscored missing blank`（目的がない） | 失敗 | — | 変わらない |

`players display numberformat` の結果の値と作られるスコアは、`players display name` と同じ形になる。

BDS はどの形も構文エラーにする（[#386 の記録](scoreboard-の表示設定-386.md)）。そのため、ランタイムは設定を保存せず、上の成否・結果・作られるスコアだけを Java に合わせ、BE の表示は変えずに警告を出す。

クライアントの画面は比べていない。
