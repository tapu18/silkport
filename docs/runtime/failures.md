# 失敗の診断（#905）

[ランタイムの構成](../runtime-architecture.md) の一部。

関数の行・委譲したコマンド・コマンドブロックの失敗は、プレイヤーのチャットに出さない。`je2be:run` は失敗の理由を `CustomCommandStatus.Failure` の `message` で返すが、BDS はこれをコマンドブロックの出力欄に残すだけで、`commandBlockOutput`・`sendCommandFeedback` が有効でも、OP にも送らない（[実測](../findings/04-Script-API/905-failure-feedback.md)）。逆に成功の `message` は `commandBlockOutput` が有効なら OP に届くため、`je2be:run` の成功は `message` を返さない。プレイヤー自身の入力（`/je2be:trigger`、クリックの選択肢）が失敗したときだけ、その人に知らせる。

`trigger` の失敗は、Java が応答で区別する3つの理由（有効化していないか使用済み、`trigger` 型でない、目的変数がない）を、`/je2be:trigger` とクリックのフォームで同じ文言にして示す（`packages/runtime-host/src/trigger-feedback.ts`、#884）。フォームのそれ以外の失敗は「選択した操作を実行できませんでした。」だけを出す。Java が応答しない `execute as … run trigger` もこちらに入る（[実測](../findings/04-Script-API/884-trigger-failure-reasons.md)）。

診断の出力先はコンテンツログ（`console.warn`）で、書式は `packages/runtime-host/src/diagnostics.ts` が決める。1件を1行に書く。

```
[je2be] <コード> function <関数のID> line <行>: <コマンド> (<理由>)
[je2be] <コード> function <関数のID>: <理由>        関数の全体が失敗した（FUNCTION_PREPARATION。マクロの展開なら理由の末尾に (line <行>)）
[je2be] <コード> command: <コマンド> (<理由>)        関数の外（コマンドブロックなど）
```

行は元の `.mcfunction` ファイルの行番号で、変換レポートの `where` と同じ数え方にする。変換器は空行・コメント・行の継続で番号が飛ぶ関数だけ、飛ぶ位置を `datapacks.js` の `functionLines`（`[命令の添字, 行番号]` の列）に入れる。ない関数は 1 から連番とみなす。予算超過の `tick stopped` が示す行も同じ番号になる。値がコマンドの形を変えるために拒んだマクロ（#615）は、理由に渡された文字列も出す（80 文字まで）。

| コード | 意味 | 出す条件 |
| --- | --- | --- |
| `UNSUPPORTED` | ランタイムが対応しない形 | 常に |
| `NO_BE_COMMAND` | 対応する BE のコマンドがない | 常に |
| `NATIVE_SYNTAX` | 委譲したコマンドを BE が構文エラーとして拒否した（変換器の誤りの疑い） | 常に |
| `FUNCTION_PREPARATION` | マクロの展開か復号に失敗し、関数のどの行も実行されなかった | 常に（1関数につき理由 5 種類まで） |
| `STORE_FAILED` | `execute store` の書き込みか、tick の終わりにまとめる `data` の書き込み（#1858）、進捗の報酬によるレシピの解放（#1097）に失敗した。または、storage・ボスバー・`data` に保存できない値があり、その値だけを落とした（#1951） | 常に |
| `BEDROCK_FAILED` | Tier3 の BE 側の実装が例外を投げた、整数以外を返した、または登録されていない | 常に |
| `NATIVE_FAILED` | 委譲したコマンドの成功件数が 0 だった | 診断モード |
| `UNKNOWN_FUNCTION` | 呼び出し先の関数がない | 診断モード |
| `BUDGET_EXCEEDED` | 実行の予算を超えた（tick の停止は別に常に出る） | 診断モード |
| `COMMAND_FAILED` | 上記以外の失敗 | 診断モード |

「常に」の失敗は変換で生じた Java との違いを示す。「診断モード」の失敗は、対象が見つからないなど Java でも起きるもので、作品が失敗を前提にしていることもあるため、ふだんは出さない。どちらも同じ行・同じコードでは最初の1回だけ出す。`execute if` の条件が偽、対象 0 件、`return fail` は失敗として扱わない。

`COMMAND_FAILED` は最後の受け皿で、Java でも起きる失敗のほかに、未ロードの位置や対応表にないブロックなど BE・変換・観測に由来する失敗も入る。`smoke:corpus` は、理由を固定の分類と区分に置き換えて数える（#1283。表は `packages/runtime-host/src/probe/failure-reasons.ts`、一覧は [smoke-corpus.md](../smoke-corpus.md#失敗の理由の分類)）。分類は計測だけに使い、診断を出す条件は変えない。新しい失敗の理由を足すときは、この表にも足す。

診断モードは `/je2be:diagnostics on`・`off` で切り替える（権限は GameDirectors）。`on` にすると、出力済みの記録を消して最初から出し直す。設定はワールドの動的プロパティ `je2be:diagnostics` に残り、再起動後の `#minecraft:load` から効く。調べるときは `on` にしてワールドを開き直し、コンテンツログを `[je2be]` で絞る。

コマンドブロックのチェーンの行（`[je2be] chain block <次元> <座標>: <理由>`）、保留した委譲（`[je2be] deferred <コマンド>: <理由>`）、結果のわからない起動（`[je2be] ... unknown head outcome`・`unknown command outcome`）は従来の書式のまま、同じ行・同じ理由では最初の1回だけ出す（#959）。リピートコマンドブロックから毎 tick 起動されても、出力は増えない。`/je2be:diagnostics on` にすると、これらも出し直す。クライアントの設定でコンテンツログを画面に出している場合、この出力も画面に見えるかは未確認（実クライアントの確認は #901）。
