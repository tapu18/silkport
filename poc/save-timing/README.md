# BDS の保存の契機と、強制終了で残るもの（#392）

毎 tick、その tick の番号を動的プロパティ・スコアボード・ブロック（看板）・エンティティに書き、構造物は 20 tick ごとに保存する。動作中の BDS の LevelDB のログ（WAL）を 100 ms ごとに読み、どの tick の値がいつファイルに届いたかを記録する。

```sh
npm run build:pack
node poc/save-timing/measure.ts                 # 全件、約 11 分
node poc/save-timing/measure.ts area            # 1件だけ（area / player / none / kill）
```

| ケース | 条件 |
| --- | --- |
| `area` | 読み込み範囲あり、プレイヤーなし |
| `player` | 読み込み範囲なし、擬似プレイヤー1人 |
| `none` | チャンクを1つも読み込まない（#200 の `poc/state-durability` と同じ） |
| `kill` | `area` で実際に SIGKILL し、直前にファイルから読んだ値と、再起動後に読めた値を比べる |

- `flushes` の `at` は監視を始めてからの ms、`ticks` はその時に届いた値の tick
- `ifKilled.lostTicks` は、100 ms ごとの各時点で強制終了したとして失う tick 数。全種類が一度保存された後から、コマンドを試す前までを数える
- `ifKilled.comparedWithBlocks` は、残る状態がブロックより何 tick 新しいか・古いか
- `scriptCommands` はスクリプトの `runCommand` で呼んだ結果（数は `successCount`）

結果と結論は [実測の記録](../../docs/findings/04-Script-API/392-save-timing.md)。CI では流さない。周期が変わったことは `packages/runtime-host/src/restart.servers.test.ts` の強制終了のテストで気づける。
