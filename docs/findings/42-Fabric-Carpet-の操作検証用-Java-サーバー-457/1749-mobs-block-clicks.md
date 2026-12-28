# 湧いた Mob が偽プレイヤーの設置をさえぎる（#1749）

Java 26.3 + Carpet、平坦なワールドで 2026-12-28 に測った。配置は [cases.ts](../../../poc/terrain-states/cases.ts) の 52 か所。偽プレイヤーを `tp` し、`player States use once` で置いた。計測に使った使い捨てのテストは残していない。手順と生の結果は #1749 のコメントにある。

| 条件 | 結果 |
| --- | --- |
| `JavaServer.startCarpet()` の既定 | `spawn_mobs` は `true`。`server.properties` の `spawn-monsters=false` でも、約 2 分でスライムが 64×64 の範囲に湧いた |
| Mob なし。`tp` の直後に使い、1 tick だけ待つ | 208 回とも置けた |
| 動かないスライム（`Size:1`）をプレイヤーと設置先の間に置く | 床に置く 8 か所（下向きの crafter と `small_dripleaf`）が `air` のまま。高い位置の 44 か所は置けた |
| 同じ位置に大きいスライム（`Size:3`） | 壁付きの吊り看板 8 か所も `air` のまま |
| 歩くスライムを 40 体置く | 156 回のうち 3 回、離れた 1 か所だけが `air` になった。3 回とも設置先から 4 ブロック以内にスライムがいた |

- 設置が抜けるのは、待ち時間の不足ではなく、間に Mob がいるとき。偽プレイヤーで置くテストは、`gamerule spawn_mobs false` にし、すでにいる Mob も除く
- スライムは `difficulty peaceful` で消える。この後に `kill @e[type=!player]` を実行し、25 tick 待つと、プレイヤー以外のエンティティは残っていなかった

[terrain-states.servers.test.ts](../../../poc/terrain-states/terrain-states.servers.test.ts) はこの準備をしてから置き、置けなかったときは、配置の名前と近くのエンティティを出して失敗する。
