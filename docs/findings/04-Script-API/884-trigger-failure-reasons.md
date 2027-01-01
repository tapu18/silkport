# クリックした trigger の失敗理由（#884）

Java 26.3 と BDS 1.26.71.1 で測定した。根拠は `packages/runtime-host/src/click-trigger-failures.servers.test.ts`、入力 `packages/bridge/src/scenario/runtime-host/click.ts` の `triggerClicks`、Java の記録 `click-trigger-failures.java.json`。

Java はオフラインクライアントで tellraw のクリックの命令を送り、受信した応答の翻訳キーを記録した。BDS は変換した同じデータパックのフォームに選択応答を注入し、本人への `Player.sendMessage` の引数を記録した。

| 選んだ命令 | 状態 | Java の応答 | BE で本人に出す文言 |
| --- | --- | --- | --- |
| `trigger locked set 1` | 一度も有効化していない | `commands.trigger.failed.unprimed` | この操作は、まだ有効になっていないか、すでに使用済みです。もう一度有効になってから実行してください。 |
| `trigger choice add 3` | 有効化済み（1回目） | `commands.trigger.add.success` | なし |
| `trigger choice add 3` | 使用済み（2回目） | `commands.trigger.failed.unprimed` | 未有効化と同じ |
| `trigger plain set 1` | `dummy` の目的変数 | `commands.trigger.failed.invalid` | この操作のスコアは trigger 型ではないため、実行できません。 |
| `trigger absent` | 目的変数がない | `arguments.objective.notFound` | この操作のスコアが見つからないため、実行できません。 |
| `execute as @s run trigger choice add 5`（OP） | 使用済み | なし | 選択した操作を実行できませんでした。 |

- Java は、未有効化と使用済みを同じ応答にする。そのため BE も、両方に触れる1つの文言にした。
- 最後の行で Java の応答がないことは、続けて送った `list` の応答だけが届いたことで確かめた。

GameTest のプレイヤーはフォームを操作できないため、選択は注入した。実クライアントの画面での見え方は測っていない。

```sh
npm run test:servers -- packages/runtime-host/src/click-trigger-failures.servers.test.ts
```
