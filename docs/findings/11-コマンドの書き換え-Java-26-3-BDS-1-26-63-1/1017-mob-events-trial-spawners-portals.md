### 略奪隊・行商人の発生、試練のスポナー、ネザーポータル（#1017）

2026-12-31 に BDS 1.26.71.1、Java 26.3、Chunker 1.22.1 で測った。根拠の「PoC」は `poc/mob-events`（結果は `results.json`、3 回以上流して一致）。

**略奪隊と行商人は、BE の `mobevent` で別々に止められる。** gamerule の一覧にはないので、以前は「対応する設定がない」としていた。

| BE の設定 | 行商人の予定の処理 | 行商人 | 略奪隊 |
| --- | --- | --- | --- |
| `mobevent minecraft:pillager_patrols_event false` | される | 来る | 湧かない |
| `mobevent minecraft:wandering_trader_event false` | されない | 来ない | 湧く |
| どちらも `true` で `doMobSpawning = false` | されない | 来ない | 湧かない |

待ち時間は、どちらも短くして測った。

- 行商人：BE は LevelDB の `schedulerWT` の `nextWTSpawnCheckTick` に 1 回だけ判定し、外れても当たっても次を 24000 tick 後にする。測定では、この時刻をプレイヤーが入った後に書き換え、ベル・ベッド 3 台・村人 3 人の村を先に作った。村があっても 6 回中 2 回は外れた（使い捨ての測定）。そのため、来る側は当たるまで新しいワールドで繰り返し、来ない側は、予定の時刻を過ぎても `nextWTSpawnCheckTick` が変わらないことで確かめた
- 略奪隊：標準の `spawn_rules` の写しから、ワールドの経過時間の条件を外し、間隔を 1〜2 秒、確率を 100% にした。`minecraft:mob_event_filter` はそのまま使う。標準の間隔のままの発生は測っていない

| 事実 | 根拠 |
| --- | --- |
| `mobevent` の値は、`level.dat` ではなく LevelDB のキー `mobevents` に入る。サーバーを開く前に書いた値が、再起動の後も残る | PoC、`packages/bridge/src/initial-game-rules.servers.test.ts` |
| `mobevent <イベント>` の照会は、値によらず成功件数 1 を返す。値はコンソールの文にだけ出る | `packages/bridge/src/game-rule.servers.test.ts`、使い捨ての測定 |
| 中身のある試練のスポナーは、`doMobSpawning = true` で湧き、`false` で湧かない。`required_player_range = 0` なら `true` でも湧かない | PoC |
| Java の試練のスポナーは、`spawner_blocks_work = false` なら `spawn_mobs = true` でも湧かない | `packages/bridge/src/unsupported-game-rules.servers.test.ts` |
| Chunker は試練のスポナーの中身を落とす。`normal_config` を持つスポナーが、BE では `id` と座標と `isMovable` だけになり、`doMobSpawning = true` でも湧かない | 同上 |
| ネザーポータルに入ると、サバイバルは 82 tick、クリエイティブは 2 tick でネザーへ移る | PoC |
| 移った後にオーバーワールドのポータルの中へ `teleport` で戻すと、200 tick の間は再び移らない | PoC |

ポータルの移動を止める方法についてわかったこと（最後の 2 行は使い捨ての測定）。

| 方法 | 結果 |
| --- | --- |
| 移った後に戻す | できる（上の表）。いったんネザーに移るので、画面の切り替わりは残る見込み（クライアントでは未確認） |
| `playerDimensionChange` で見分ける | 確実ではない。ネザー側のチャンクを読み込んでいないと来ず、読み込んでいても最初の移動では来ない回があった。ポータルの中に立つ人を `teleport` でネザーへ送ったときも、前後の位置は同じ形（元はポータルの中、先は外）になる |
| 移る前に `teleport` で一瞬外へ出す | 止まらない。40 tick ごとに 1 tick だけ外へ出しても、92 tick で移った |

ランタイムでの実装と実測は [#2063](2063-nether-portal-return.md)。コマンドの `tp` と区別するには、ポータルの中にいた tick 数を数え、ランタイム自身が行った `tp` を除く必要がある。BE のコマンドブロックに残る `tp` は、その方法では見分けられない（推定）。
