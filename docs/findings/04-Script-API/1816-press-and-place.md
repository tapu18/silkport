# 代わりのエンティティの向こうの操作と、同じマスへの設置（#1816）

**`interaction` の `llama_spit` は、当たり判定が約 1 ブロック広がるため、[#1864](1864-interaction-hit-box.md) で `shulker_bullet` に替えた。** 下の記録は替える前のもの。

BDS 1.26.71.1 で 2026-12-28 に測った。Java 26.3 の結果は [#1768 の記録](1768-stand-in-contact.md)。根拠の欄の意味は次のとおり。

- **テスト**：[stand-in-contact.servers.test.ts](../../../poc/stand-in-contact/stand-in-contact.servers.test.ts) と [BE の記録](../../../poc/stand-in-contact/results.bedrock.json)（3 回）、[explosions.servers.test.ts](../../../packages/runtime-host/src/explosions.servers.test.ts)、[interaction.servers.test.ts](../../../packages/runtime-host/src/interaction.servers.test.ts)
- **使い捨て**：定義だけを変えた一時的なパック。リポジトリにはない。特記がなければ 1 回

操作は GameTest の擬似プレイヤーで、ボタンは `interact()`（頭からの光線）、設置は `useItemInSlotOnBlock` で測った。実クライアントでは測っていない。

## 定義で変わること

素の定義は、大きさ 0、`minecraft:physics` の重力と衝突なし（使い捨て）。

| 変えたもの | 向こうのボタン | 同じマスへの設置 |
| --- | --- | --- |
| なし | 押せない | 置けない |
| `collision_box` を省く・負にする、`physics` を省く、`scale` を 0 にする | 押せない | 置けない |
| `pushable`・`push_through`・`is_collidable`・`cannot_be_attacked` など、BDS にある名前の部品を足す | 押せない | 置けない |
| `custom_hit_test` の箱を空にする、100〜300 ブロック離す | 押せる | 置けない |
| `custom_hit_test` の箱を大きさ 0 で同じ位置に置く | 押せない | 置けない |
| `runtime_identifier` を `snowball`・`egg`・`arrow`・`small_fireball`・`dragon_fireball`・`thrown_trident`・`ender_pearl`・`xp_bottle`・`splash_potion`・`lingering_potion` にする | 押せる | 置ける |
| `runtime_identifier` を `llama_spit`・`fireball`・`wither_skull`・`shulker_bullet`・`balloon`・`wind_charge_projectile` にする | 押せない | 置ける |
| `runtime_identifier` を `armor_stand`・`npc`・`bat`・`minecart`・`ender_crystal`・`moving_block` などにする | 押せない | 置けない |

- 「押せない」は、光線がそのエンティティに当たることでもある。大きさ 0.4 の `llama_spit` などは、クリック（`minecraft:interact`）と攻撃（`entityHitEntity`）を受けた。`snowball` などは、`custom_hit_test` で箱を付けても受けなかった（使い捨て）。
- `lightning_bolt`・`evocation_fang` は、再起動の後にはなかった。`item`・`area_effect_cloud`・`falling_block`・`fishing_hook`・`leash_knot` は数 tick で消えた（使い捨て）。

## `snowball` と `llama_spit` の性質

| 性質 | 結果 | 根拠 |
| --- | --- | --- |
| 位置、動的プロパティ、`client_sync` のプロパティ、名前、乗客 | 再起動しても残る（`snowball` だけ測った） | 使い捨て |
| 縦の向き | `snowball` は再起動しても残る。素の定義は、再起動の後に 0° だった | 使い捨て |
| `minecraft:health` | `llama_spit` では定義に書いても付かない | 使い捨て |
| `kill` | 即座に消え、同じ tick の中でも `world.getEntity` で引けない。素の定義は、同じ tick の中では ID で引ける | [entity-roster](../../../packages/runtime-host/src/entity-roster.servers.test.ts)（手当ての前は失敗した） |
| 近くの爆発、石の中、溶岩の中 | 動かず、残る | テスト |
| ワールドの下 | 下限より 19 ブロック下で消え、16 ブロック下では残る（3 つのディメンションで同じ）。素の定義は消えない | 使い捨て |
| 下限より 300 ブロック下へ `tp` し、同じ tick に 16 ブロック下へ戻す | 残る | 使い捨て |

## 変換後の扱い

- `marker`・`block_display`・`text_display`・`item_display` は `snowball`、`interaction` は `llama_spit` として動かす。額縁の定義は変えない。
- `marker`・表示には、ワールドの外に離した `custom_hit_test` の箱も付ける。擬似プレイヤーでは `snowball` だけで押せるので、実クライアントへの備えとして付けた。効くかは未確認。
- ワールドの下では、下限より 16 ブロック下に留める。感圧板と同じ仕組みで、コマンドには Java の座標で答える（テスト）。
- `kill` した個体は、列挙から外して tick の終わりに消す。Java では `kill @s` の後の行でも、`@s` の選択・位置・タグ・`data`・`execute at @s` が使える（シナリオ [`killed-executor`](../../../scenarios/datapack/killed-executor.json) の Java の記録）。手当ての前の BE では、これが全部失敗した。
- 残る差は、間に BE の `@e` の命令を挟むと `@s` で引けないこと（シナリオ）。`kill` で消えるはずのスコアが残る差は [#1162](../05-コマンドの意味の違い/1162-score-ended-entities.md) で直した。`kill` の後の `tp` で動く差は [#1844](1844-killed-executor-tp.md) で直した。

## 直った組み合わせ（テスト、3 回とも同じ）

`marker`・表示 3 種・`interaction` で、次が Java の記録と同じになった。「表示まで」は `interaction` に差が残るもの。

| 起こしたこと | 前 | 今 | 範囲 |
| --- | --- | --- | --- |
| 向こうのボタンを押す | 押せない | 押せる | `marker`・表示（`interaction` は Java でも押せない） |
| 同じマスに石を置く | 置けない | 置ける | 5 種類 |
| 水流、気泡、ピストンが押すスライムブロック、釣り竿 | 動く | 残る | 5 種類 |
| 重ねた豚 | 動く | 残る | 5 種類 |
| スカルクセンサーの近くで `tp` | 反応する | しない | 5 種類 |
| 雪玉・投げたポーション・ウィンドチャージが下に届く | 届かない | 届く | 表示まで |

残る差は、エンドポータルで移る、火と溶岩で燃える、ドリップリーフとレッドストーン鉱石が反応する、`interaction` が雪玉などを止める、の 4 つ。掘る操作は、BE の擬似プレイヤーでは何もないときも掘れないので、比べられていない。
