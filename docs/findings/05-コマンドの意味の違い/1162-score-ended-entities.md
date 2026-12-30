## 消えたエンティティのスコア（#1162）

Java 26.3 と BDS 1.26.71.1 で 2026-12-31 に測った。根拠はシナリオ [`score-ended-entities`](../../../scenarios/datapack/score-ended-entities.json)（[Java の記録](../../../scenarios/datapack/score-ended-entities.java.json)）と [entity-end の PoC](../../../poc/entity-end/entity-end.servers.test.ts)（[結果](../../../poc/entity-end/results.json)）。

### Java 26.3 で消える時点

`scoreboard players set * k 1` の戻り値（どれかの目的にスコアを持つ保持者の数）を毎 tick 取った。

| 消え方 | スコアが消える時点 |
| --- | --- |
| 防具立て・`marker`・`text_display`・`interaction`・アイテム・ボート・トロッコ・エンドクリスタル・TNT の `kill` | その命令の中。同じ関数の次の行では `*` に数えられず、`players get @s` も失敗する |
| mob の `kill`・致死の `damage`・`Health:0f` の書き込み | 死んだ tick の 20 tick 後。それまでは `*` に数えられ、`kill @s` の後の行で自分のスコアも読める |
| アイテムの寿命 | アイテムが消えた後の最初の関数から |
| 再起動 | 消えない |

次は、コミットしていない調査用シナリオ（Java 26.3）で測った。

- 矢・経験値オーブ・落下ブロックも、`kill` の次の行で消える。
- `forceload remove` で 400 tick アンロードした `marker` と牛のスコアは残り、そのまま再起動しても残った。読み込み直すと `scores=` でも選べた。
- ネザーへの `tp` では残る。
- `kill @s` の後の行で `scoreboard players set @s` と書くと、スコアがもう一度でき、30 tick 後も `*` に数えられた。

### BDS で消滅とアンロードを区別する手段

`beforeEvents.entityRemove` はどの場合も発生する。その時点のチャンクと、後から ID で引けるかで区別できる。

| 場面 | 件数 | イベントの中の `isChunkLoaded` | その後の `getEntity` |
| --- | --- | --- | --- |
| `kill` コマンド・`Entity.kill()`・`Entity.remove()` | 12 種類 × 3 通り | `true` | 見つからない |
| ticking area の削除によるアンロード | 防具立て・牛・アイテム各 100 体 × 3 回 | `false` | 見つからない。読み込み直すと戻る |
| 別のディメンションへの移動 | 3 種類 × 3 通り | 移動先の座標を移動元のディメンションで調べた結果になる（読み込み済みなら `true`、未読み込みなら `false`） | 命令の直後から見つかる |

- アンロードの 3 回目は、最初の個体が消えた直後に読み込み直した。それでも、イベントの中では全個体が `false` だった。
  - この手順では、100 体のうち 36〜40 体が 10 秒以上戻らないことがあった。記録した回では 36 体のうち 35 体が、チャンクごと読み込まれていなかった。残りの 1 体は、読み込み済みと返るチャンクにいたが引けなかった（理由は調べていない）。戻った個体のスコアはすべて残っていた。
- 移動のイベントの中では、`dimension` は移動元、`location` は移動先を返す。このため、チャンクだけではアンロードと区別できず、`getEntity` も要る。
- mob 以外の `kill` と、すべての `remove()` では、イベントが命令の中で発生する。mob の `kill` では、死んだ 21 tick 後に発生する（Java より 1 tick 遅い）。
- `Health` を 0 にした mob の `afterEvents.entityDie` は、次の tick に届く。
- BE のスコアボードは、消えたエンティティのスコアを自分で消す。アンロードしたものは戻ると元の値が読める。**別のディメンションに移ったエンティティのスコアは消える**（Java は残す）。

### ランタイムの扱い

- 消えたエンティティの、全目的のスコア・トリガーの許可・表示名を消す（`packages/runtime-host/src/ended-entities.ts`）。mob は Java に合わせて、死んだ 20 tick 後に消す。
- アンロードと再起動では残す。ディメンションを移ったエンティティには、ランタイムの値を BE に書き直す。それまでは BE から読み戻さない（[ended-entities.servers.test.ts](../../../packages/runtime-host/src/ended-entities.servers.test.ts)）。
- `kill @s` の後の行で書いたスコアは、エンティティを取り除いた時点で消える。Java では残り続ける。
- エンダードラゴンは死亡の演出が長いため、BE から消えた時点で消す（Java の時点は未測定）。
