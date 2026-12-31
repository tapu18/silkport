# Script API で読めない状態を、エンティティの定義と Molang で取れるか（#1632）

未対応のうち、Script API で読めないことが理由のものは **36 項目**。**取れる 4、取れない 23、未確認 9**。

- **Issue の例の多くは Molang が要らない。** `is_flying`・`is_fall_flying`・`is_in_water`・`movement`・`stepping_on` は、安定版の Script API に読み取り口がある（[後の表](#script-api-で読める見込みのもの)）。36 項目には数えていない。
- **効果が大きいのはモブの攻撃対象。** `execute on target` と `targeted_entity` に使える。独自のモブで、相手まで同じ tick に取れた。ただし、使うにはバニラのモブの定義を上書きする必要がある。
- Molang から届く値は、Script API の値と同じ tick か 1 tick 後になる（[実測](../findings/04-Script-API/1632-molang-detection.md)）。Script API で読めるものを Molang に替える利点は、見つからなかった。

## 判定の基準と出典

| 判定 | 基準 |
| --- | --- |
| 取れる | BDS で確かめたか、サーバー側で働くフィルターが公式の文書にある |
| 未確認 | 近い問い合わせはあるが、サーバー側で動くか、Java の値と同じ意味かがわからない |
| 取れない | 当たる問い合わせ・フィルターが公式の文書にないか、定義を足せる対象がない |

「実測」と書いた行のほかは文書を読んだだけで、確度は未確認。「取れない」も、見つからなかったという意味にとどまる。

- 問い合わせ：[Molang（1.26.70.3）](https://bedrock.dev/docs/stable/Molang)
- フィルターと部品：[Entities（stable）](https://bedrock.dev/docs/stable/Entities)
- コントローラーをサーバーで動かす書き方：[Entity Timeline Events（1.26.70.3）](https://bedrock.dev/docs/stable/Entity%20Timeline%20Events)
- 同梱の定義：BDS 1.26.71.1 の `behavior_packs/vanilla*/__brarchive/entities.brarchive`（131 種類）
- Script API：`@minecraft/server` 2.11.0 の `index.d.ts`
- 未対応の一覧：[エンティティと NBT](../compatibility/entities.md)、[データパック](../compatibility/datapacks.md)、[警告コード](../compatibility/warnings.md)、[進捗のトリガー](advancement-triggers.md)、[`data entity` の調査](data-entity-nbt.md)、#492、#1021

## 取れる（4）

| 項目 | 区分 | 手段 | 定義の上書き | 確度 |
| --- | --- | --- | --- | --- |
| モブの攻撃対象（`execute on target`、`targeted_entity`。警告 `CHAIN_EXECUTE_TARGET`・`DP_EXECUTE_TARGET`） | エンティティの状態 | `environment_sensor` のフィルター `has_target` と `queue_command` | 攻撃対象を持つモブ | 独自のモブで実測。バニラのモブは推定 |
| `PersistenceRequired` | NBT | フィルター `is_persistent` | 対象のモブ | 文書 |
| `Sitting` | NBT | フィルター `is_sitting`、`query.is_sitting` | 座るモブ | 文書 |
| 装備を読めないモブの装備の ID | エンティティの状態 | フィルター `has_equipment`、`query.is_item_name_any`。調べる ID を先に決めておく | 対象のモブ | 文書 |

## 未確認（9）

| 項目 | 区分 | 手がかり | わからないこと |
| --- | --- | --- | --- |
| `Silent` | NBT | `query.is_silent` | BE で個体を消音にする手段が見つからず、真になる場合があるか |
| `Fuse` | NBT | `query.fuse_time` | サーバーで動くか。`minecraft:explode` がなければ −1 を返す |
| `anger`・`AngerTime` | NBT | `query.is_angry`、`query.anger_level` | 残り時間は取れず、真偽か段階だけになる見込み |
| `HurtTime` | NBT | `query.hurt_time` | サーバーで動くか、Java と同じ 10 からの減り方か |
| `DeathTime` | NBT | `query.death_ticks` | サーバーで動くか |
| `crit`（矢） | NBT | `query.is_critical` | 矢で真になるか |
| `inGround`（矢・三叉槍） | NBT | `query.is_on_ground` | 刺さった状態で真になるか |
| プレイヤーが置いたボートの木の種類（警告 `CHAIN_BOAT_SELECTOR`・`DP_BOAT_SELECTOR`） | エンティティの状態 | `query.variant` | 同梱のボートの定義に種類の部品はなく（[実測](../findings/04-Script-API/879-boat-woods.md)）、問い合わせが保存値を返すか |
| 装備の `body`・`saddle` | エンティティの状態 | フィルター `has_equipment` | 文書の枠の一覧に `body` はあり、`saddle` は見当たらない。`body` が Java の `body` と同じ枠か |

## 取れない（23）

| 項目 | 区分 | 理由 |
| --- | --- | --- |
| `Glowing` | NBT | 発光に当たる問い合わせがない |
| `CanPickUpLoot` | NBT | 個体ごとの値を返す問い合わせがない |
| `DeathLootTable` | NBT | 同上 |
| `IsImmuneToZombification` | NBT | 同上 |
| `FromBucket` | NBT | 同上 |
| `Offers` | NBT | 取引の段階（`query.trade_tier`）だけで、中身は取れない |
| `Air` | NBT | 残りの息を返す問い合わせがない |
| `PortalCooldown` | NBT | 当たる問い合わせがない |
| `life`（矢など） | NBT | 消えるまでの時間を返す問い合わせがない |
| `DespawnDelay`（行商人） | NBT | 同上 |
| `Steps`・`Brain`・`next_weather_age` | NBT | 当たる問い合わせがない |
| 防具立ての `Small` | NBT | BE の防具立てに当たる状態がない |
| 防具立ての `ShowArms` | NBT | 同上 |
| 防具立ての `Marker` | NBT | 同上 |
| 防具立ての `Pose` | NBT | 関節の角度を返す問い合わせがない |
| 額縁の `Fixed` | NBT | BE の額縁はブロックで、エンティティの定義がない |
| ピストンなどで落ちたブロックの `BlockState` | NBT | 落下ブロックの定義が同梱の 131 種類にない |
| 落下アイテムの `Health`・`Invulnerable`、薬の種類など | NBT | 落下アイテムの定義が同梱の 131 種類にない |
| 効果の `ambient`・`visible` | エンティティとプレイヤーの状態 | 効果の細部を返す問い合わせがない |
| 浮きの `in_open_water` | エンティティの状態 | 当たる問い合わせがない |
| 襲撃者の `has_raid` | エンティティの状態 | フィルター `is_raider` は種類を見るだけの見込み |
| 覚えたレシピ（`recipe_unlocked`） | プレイヤーの状態 | 当たる問い合わせがない |
| 振動を避けたこと（`avoid_vibration`） | プレイヤーの状態 | 当たる問い合わせがない |

## Script API で読める見込みのもの

今は未対応だが、安定版 2.11.0 の型定義に読み取り口がある。`isInWater`・`isGliding` が変わることは [PoC](../findings/04-Script-API/1632-molang-detection.md) で確かめた。Java の値との一致はどれも未確認。

| 未対応の項目 | 読み取り口 | 注意 |
| --- | --- | --- |
| `is_in_water` | `Entity.isInWater` | — |
| `is_fall_flying` | `Player.isGliding` | プレイヤーだけ |
| `is_flying` | `Player.isFlying` | プレイヤーだけ。Java は飛ぶモブも見る。Molang に当たる問い合わせはない |
| `movement` | `getVelocity`、ランタイムが積算している落下距離 | プレイヤーの速度の求め方が Java と違い得る |
| `stepping_on`・`movement_affected_by` | `getBlockStandingOn`、足元のブロック | 端に立ったときに選ぶブロック |
| `type_specific/cube_mob`・`sheep`・`raider` の `is_captain` | `minecraft:variant`、`minecraft:color`・`minecraft:is_sheared`、`minecraft:is_illager_captain` | 値の対応表が要る |
| `XpLevel`・`active_effects`・`Passengers` の中身 | `Player.level`、`getEffects`、`minecraft:rideable` | 効果の `ambient` などは取れない |
| `biomes`・`light` | `Dimension.getBiome`・`getLightLevel` | バイオームの対応表が要る |
| 最後に攻撃した相手（`execute on attacker`） | `entityHurt` 通知の記録 | [実測済みの方法](../findings/04-Script-API/965-execute-on-target-attacker.md)。Java の関係は 120 tick 後には解消していた |

## 召喚時に変える値

無敵・AI の停止・消音は、読む問題ではなく、個体を変える問題になる。Molang は値を読むだけなので、使えるのは定義の成分グループとイベント。

| キー | 定義でできる見込み | 確度 |
| --- | --- | --- |
| 防具立ての `Invulnerable` | 爆発とサバイバルの攻撃を防げない | [実測](../findings/37-名前-タグ-火-接地とフラグの仮想-NBT-381/971-initial-invulnerable.md) |
| `NoAI`（未対応の残りの種類） | 行動を持たない定義に切り替える。種類ごとに上書きが要る | 未確認 |
| `DeathLootTable` | `minecraft:loot` を成分グループで替える。表ごとに成分グループが要る | 未確認 |
| `CustomNameVisible` | `minecraft:nameable` の `always_show` を成分グループで替える | 未確認 |
| `Small` | `minecraft:scale` を成分グループで替える。頭の比率は Java と違う | 未確認 |
| `Silent`・`NoBasePlate`・`ShowArms`・`Pose` | 当たる部品が見つからない | 未確認 |

## バニラの定義を上書きする手間

足すのは `description` の `animations`・`scripts`・`properties` と `events`、`environment_sensor` だけだが、パックにはその種類の定義を丸ごと入れる。残りの部品は、入れた時点の版で止まる。

同梱の定義は、変わった版の `vanilla_<版>` にだけ入っている。その数を数えた（BDS 1.26.71.1）。

| 対象 | 定義の数 | 入っている版の数 | 1.21.0 以降 | 1.26.0 以降 |
| --- | ---: | ---: | ---: | ---: |
| `minecraft:player` | 1 | 13 | 4（1.21.0・1.21.130・1.26.30・1.26.70） | 2 |
| `minecraft:armor_stand`（製品で上書き済み） | 1 | 4 | 1（1.26.50） | 1 |
| 攻撃対象を選ぶ行動を持つモブ | 56 | — | — | 48 種類が 1 回以上変わった |

- **プレイヤー**：BE の版を上げるたびに、同梱の定義との差を調べて取り込む必要がある。取り込まないと、新しい版で足された部品が全プレイヤーで失われる。
- **モブ**：全 56 種類なら定義は約 0.5 MB。使われている種類だけにしぼれば減る。
- 差の検出は自動にできる。防具立てでは、同梱の定義と製品の上書きを[実機テスト](../../poc/armor-stand-gravity/armor-stand-gravity.servers.test.ts)で比べている。
- 同じ種類を上書きする別のパックとは、どちらかしか効かない（推定）。
- 変換だけの環境には BDS がない（`npm run setup:converter`）。定義をどこから取るかと、パックに入れて配る権利の確認が要る。
- 多数の個体でコントローラーや `environment_sensor` を動かす負荷は、測っていない。
