# 変身・爆発・瞬間移動を伴う mob と、残りの種類の `NoAI`（#2042）

2027-01-01、Java 26.3、BDS 1.26.71.1。[#1306 の実測](1306-noai-held-mobs.md)で止められなかった `piglin`・`creeper`・`enderman` を止める手段と、測っていなかった 36 種類を調べた。

根拠：

- **Java と BDS の照合**：シナリオ [`datapack/noai-changes`](../../../scenarios/datapack/noai-changes.json) と [Java の記録](../../../scenarios/datapack/noai-changes.java.json)
- **変身・爆発・瞬間移動**：[`no-ai-changes.servers.test.ts`](../../../packages/runtime-host/src/no-ai-changes.servers.test.ts)（製品のランタイム）
- **種類ごとの移動と攻撃**：[`no-ai-held.servers.test.ts`](../../../packages/runtime-host/src/no-ai-held.servers.test.ts)（製品のランタイム、保存個体と召喚）
- **一時プローブ**：取り消し方を比べた表。コミットしていない

## Java の `NoAI`

`NoAI` の個体は、1000 tick の間、次のどれも起こさず、位置も変わらない。`NoAI` のないピグリン・水中のハスク・粉雪の中のスケルトンは、同じ間に別の種類に変わった。

- 地上のピグリン・ピグリンブルート・ホグリンのゾンビ化
- 水中のハスク、粉雪の中のスケルトンの変身
- 隣のプレイヤーに対するクリーパーの爆発
- エンダーマンの瞬間移動

## BE で止める手段

これらは、固定版 BDS の定義のイベントで始まる。始まりのイベントを `world.afterEvents.dataDrivenEntityTrigger` で受け、同じ tick のうちに、同じ定義にある取り消しのイベントを `triggerEvent` で返すと、起きない。

| 変化 | 始まり | 取り消し |
| --- | --- | --- |
| ピグリン・ピグリンブルート・ホグリンのゾンビ化 | `start_zombification_event` | `stop_zombification_event` |
| ゾンビ・ハスク・ドラウンドの、水中や粉雪での変身 | `minecraft:start_transforming_into_drowned`・`_zombie`・`_frostbite` | `minecraft:stop_transforming` |
| スケルトンの粉雪での変身 | `got_in_powder_snow` | `got_out_of_powder_snow` |
| クリーパーの爆発 | `minecraft:start_exploding` | `minecraft:stop_exploding` |
| エンダーマンの瞬間移動 | `minecraft:stopped_riding` | `minecraft:started_riding`（乗っている間は瞬間移動の成分が外れる） |

個体を置き換えないので、ID・タグ・スコアは変わらない。

### 取り消し方の比較（一時プローブ、400 tick、各 1 体、エンダーマンは下）

| 対象 | 何もしない | 始まるたびに取り消す | 100 tick ごとに取り消す |
| --- | --- | --- | --- |
| ピグリン・ピグリンブルート・ホグリン | 303 tick で変身。301 tick の間震える | 変わらない。震えない | 変わらない。395 tick の間震える |
| クリーパー（隣にプレイヤー） | 32 tick 後に爆発 | 爆発しない | — |
| 帯電したクリーパー | 36 tick 後に爆発 | 爆発しない | — |

- 変身の始まりは毎 tick 来る（399 回）。クリーパーの始まりは、対象が近づいたときの 1 回だけ
- エンダーマンは、出た直後の tick に瞬間移動して読み込み範囲の外へ出た（7 体。「始まるたびに取り消す」の 3 体を含む。最初の瞬間移動までに `stopped_riding` が来ないため）。残る 1 体は、`started_riding` を毎 tick 返すと、最初の 1 回の後は 399 tick 動かなかった。このため、`NoAI` を立てた時点でも `started_riding` を返す

## 製品での結果

`no-ai-changes.servers.test.ts`（1000 tick、再起動の後 200 tick）と、シナリオ `datapack/noai-changes`（必須の観測 10 件がすべて一致）は、どちらも 3 回続けて通過した。

| 観測 | 結果 |
| --- | --- |
| 止めた個体（変身 9 体、クリーパー 2 体、エンダーマン 4 体） | 種類が変わらず、消えず、震えない。ランタイムが戻す前の位置でも移動は 0。再起動の後も同じ |
| `NoAI` のない個体 | 水中のゾンビはドラウンド、水中のハスクはゾンビ、粉雪のスケルトンはストレイ、粉雪のゾンビ・ハスク・ドラウンドは `frostbite`、ピグリン類はゾンビピグリン、ホグリンはゾグリンに変わり、クリーパーは爆発した |
| エンダーマン 4 体の足元の草ブロック 144 個（`mob_griefing` は有効） | 1 つも減らない |
| 隣にプレイヤーがいるまま `NoAI` を外したクリーパー | 60 tick 以内に爆発する（BE は始まりをもう一度出さないので、取り消したままなら、ランタイムが外すときに返す） |

### 種類ごと（`no-ai-held.servers.test.ts`）

次の 39 種類を反映した。保存個体は攻撃の対象の隣、召喚は宙に置いた。#2041 の変更を取り込んだ後の内容（既存の 34 種類と合わせて 73 種類、3 つのワールド）で、3 回続けて通過した。

`bogged`・`breeze`・`camel_husk`・`cave_spider`・`creaking`・`creeper`・`donkey`・`drowned`・`elder_guardian`・`enderman`・`endermite`・`happy_ghast`・`hoglin`・`husk`・`mooshroom`・`mule`・`ocelot`・`parched`・`parrot`・`phantom`・`piglin`・`piglin_brute`・`pillager`・`ravager`・`silverfish`・`skeleton_horse`・`sniffer`・`snow_golem`・`spider`・`stray`・`strider`・`trader_llama`・`turtle`・`vex`・`wither_skeleton`・`zoglin`・`zombie_horse`・`zombie_villager`・`zombified_piglin`

| 観測 | 結果（3 回 × 各種類の保存・召喚） |
| --- | --- |
| 300 tick の移動 | 0.05 ブロック以内。戻す前の位置でも 1 ブロック以内 |
| 与えたダメージ | 0 回。弾は現れた tick のうちに消えた |
| 関数を通さない `tp @s ~-0.25 ~ ~0.25` | その分だけ動き、先で 40 tick 動かない |
| 再起動の後の 200 tick | 0.05 ブロック以内 |
| `NoAI` のない同じ種類 | 大半が 0.05 ブロックを超えて動くか攻撃した。ゾンビピグリンは、攻撃されるまで動かない回があった |

速さを 0 にするだけで止まる種類（`donkey` など）が混じっているかは分けていない。どの種類も毎 tick 戻す（[#2041 の実測](2041-noai-prey.md)）。

## `IsImmuneToZombification`

上の取り消しは `NoAI` と関係なく効く（プローブの個体は `NoAI` を持たない）。ゾンビ化しない設定を同じ手段で再現できる見込み（推定）。このキーの対応は #2147 で扱う。

## 確かめていないこと（未確認）

- ウォーデン・ウィザー・エンダードラゴン・スルファーキューブと、水にすむ種類（魚、イカ、イルカ、ウーパールーパー、オウムガイなど）。警告は残る（#2148）
- Java の `NoAI` のエンダーマンが、弾を受けたときに瞬間移動するか。BE では止まる見込み（推定。瞬間移動の成分が外れるため）
- Java の `NoAI` のスノーゴーレムが雪を置くか。BE の挙動も見ていない
- 落雷によるピグリン・村人・豚などの変身
- 実クライアントでの見た目と、多数の個体を止めたときの処理時間
