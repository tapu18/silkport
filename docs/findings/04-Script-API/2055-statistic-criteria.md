# 統計の評価基準を BE で数える手段（#2055）

Java 26.3 と BDS 1.26.71.1、安定版 `@minecraft/server` 2.11.0。`minecraft.custom` の 78 個と、`crafted`・`broken`・`picked_up`・`dropped` の 4 種を分けた。

| 区分 | 意味 | `custom` | 4 種 |
| --- | --- | ---: | ---: |
| イベント | 通知を受けたときに足す | 49 | 2 |
| 毎 tick | 毎 tick 読んだ値から足す。通知と組み合わせるものを含む | 27 | 2 |
| なし | 表す通知も、読み取れる値もない | 2 | 0 |

`custom` のうち 4 個（`deaths`・`leave_game`・`play_time`・`sneak_time`）は以前から、`mob_kills`・`player_kills` は #2053、ダメージの 6 個は #2182、`jump` と時間・就寝の 5 個は #2183 で対応済み。

試したのは `damage_taken`（`damage_absorbed` を含む）・`jump`・`crafted` だけで、どれも通常の操作では Java と同じ値を出せた。**そのほかの行の区分は型定義からの見込みで、Java での増え方も含めて未確認。**

## 実測した 3 つ

根拠は [poc/score-statistics](../../../poc/score-statistics)（[Java の値](../../../poc/score-statistics/results.java.json)、[BDS の値](../../../poc/score-statistics/results.json)）。同じ操作を Java は Carpet の偽プレイヤー、BDS は GameTest の擬似プレイヤーで行い、下の計算で一致することをテストで確かめている。

### `damage_taken`・`damage_absorbed`

Java は、防具・耐性・衝撃吸収を引いた後のダメージの 10 倍を、四捨五入して足す。BDS では `entityHealthChanged` の減りから同じ値が出る。`entityHurt` のダメージは防具と耐性を引いた後、衝撃吸収を引く前の値で、体力の減りとの差が `damage_absorbed` になる。

| 操作 | Java の `damage_taken` | Java の `damage_absorbed` | BDS の `entityHurt` | BDS の体力の減り |
| --- | ---: | ---: | --- | ---: |
| 5 | 50 | 0 | 5 | 5 |
| 0.04 | 0 | 0 | 0.04 | 0.04 |
| 0.05 | 1 | 0 | 0.05 | 0.05 |
| 1.26 | 13 | 0 | 1.26 | 1.26 |
| 10、ダイヤの防具一式 | 30 | 0 | 3 | 3 |
| 魔法 5、ダイヤの防具一式 | 50 | 0 | 5 | 5 |
| 10、耐性 II | 60 | 0 | 6 | 6 |
| 10、衝撃吸収 I | 60 | 40 | 10 | 6 |
| 3、衝撃吸収 I | 0 | 30 | 3 | 0 |
| 5 の直後に 8（無敵時間の中） | 80 | 0 | 5、3 | 8 |
| 5 の直後に 3 | 50 | 0 | 5 | 5 |
| 牛からの 6 | 60 | 0 | 6 | 6 |
| 100（体力 20） | 1000 | 0 | 100 | 100 |
| クリエイティブに 5 | 0 | 0 | なし | 0 |
| 10 ブロックの落下 | 70 | 0 | 7 | 7 |
| **`kill`** | **0** | 0 | **20** | **20** |

- `kill` だけは合わない。Java は数えないが、BDS には 20 のダメージとして届くので、除く必要がある。
- 耐性 II の 10 では、Java の `damage_resisted` が 40 増えた。BDS の通知には引かれた量がなく、効果の強さから逆算することになる。

### `jump`

BDS に跳んだことを知らせる通知はない。毎 tick、`isJumping` が true で、水の外にいて、接地から上へ離れたときに 1 を足すと、12 通りすべてで Java と一致した。

| 操作 | Java | 接地から上へ離れた | さらに `isJumping` | さらに水の外 |
| --- | ---: | ---: | ---: | ---: |
| 何もしない | 0 | 0 | 0 | 0 |
| 1 回跳ぶ（平地、高さ 2 の天井の下、跳躍力上昇、クリエイティブのそれぞれ） | 1 | 1 | 1 | 1 |
| 20 tick おきに 3 回 | 3 | 3 | 3 | 3 |
| 54 tick 跳び続ける | 5 | 5 | 5 | 5 |
| 3 ブロック落ちる、ハーフブロックへ歩いて上がる、浮遊で浮く | 0 | 0 | 0 | 0 |
| スライムブロックで跳ね返る | 0 | **7** | 0 | 0 |
| 水中で 54 tick 跳び続ける | 0 | 1 | **1** | 0 |

- 測定の注意：`spawnSimulatedPlayer` は座標の小数を切り捨てた（46.5 が 46.0）。壁と重なって押し出され、はじめは水の外で跳んでいた。参加後にテレポートして直した。
- 擬似プレイヤーの `jump` では `playerButtonInput` が一度も届かなかった。
- 実クライアントのプレイヤーの `isJumping` と、段差で自動で跳ぶ設定は測っていない。

### `crafted`

Carpet の偽プレイヤーと GameTest の擬似プレイヤーは、クラフトの格子を操作できない（[#1633](1633-recipe-crafted.md)）。Java は最小のクライアント、BDS は接続クライアント（[client.ts](../../../poc/recipe-crafted/client.ts)）で、同じ 15 通りの操作をした。

| 操作 | Java の `crafted` | BDS で検知した回数 × 1 回の個数 |
| --- | ---: | ---: |
| 作業台・2×2 で棒を 1 回（クリック、画面の外へ投げる） | 4 | 1 × 4 |
| 棒を 2 回（クリック 2 回、シフトクリック） | 8 | 2 × 4 |
| 作業台、金のシャベル（独自の定形） | 1 | 1 × 1 |
| エメラルド（独自の不定形、1 回で 2 個） | 2 | 1 × 2 |
| 材料を並べて戻す、`give`、拾う、クラフターの出力を拾う | 0 | 0 |
| **かまどから石を取り出す** | **1** | **0** |

- Java は回数ではなく、できた個数を足す。
- `recipe_crafted` の検知（`CraftingGrid`）がそのまま使える。かまどは検知できず、別の手段が要る。石切台・鍛冶台は、クリックで取ったときだけ増えた（[#2181](2181-crafted-criteria.md)）。村人との取引が `crafted` を増やすかは未確認。

## 全 82 行

「型定義の行」は `node_modules/@minecraft/server/index.d.ts`（2.11.0）の行番号。距離の統計は、Java の区分の優先順と丸めが未確認なので、近似にとどまる見込み。

### `minecraft.custom`（78）

| 統計 | 区分 | 手段 | 型定義の行 | 確度 |
| --- | --- | --- | --- | --- |
| `animals_bred` | イベント | 生まれた通知と、直前に餌をやった人 | `Born` 1503、`target` 18704 | 未確認 |
| `aviate_one_cm` | 毎 tick | 滑空する間の位置の差を足す | `isGliding` 17226、`location` 8951 | 未確認 |
| `bell_ring` | イベント | 鐘への操作の通知と、弾が鐘に当たった通知。当たった面で鳴らない場合を分ける必要がある | `blockFace` 18518、`faceLocation` 18525、`source` 19694 | 未確認 |
| `boat_one_cm` | 毎 tick | ボートに乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `clean_armor` | イベント | 大釜への操作の、前後の手持ちの違い。BE に同じ操作があるかも未確認 | `beforeItemStack` 18506、`itemStack` 18540 | 未確認 |
| `clean_banner` | イベント | 大釜への操作の、前後の手持ちの違い。BE に同じ操作があるかも未確認 | `beforeItemStack` 18506、`itemStack` 18540 | 未確認 |
| `clean_shulker_box` | イベント | 大釜への操作の、前後の手持ちの違い。BE に同じ操作があるかも未確認 | `beforeItemStack` 18506、`itemStack` 18540 | 未確認 |
| `climb_one_cm` | 毎 tick | 登る間の位置の差を足す | `isClimbing` 8854、`location` 8951 | 未確認 |
| `crouch_one_cm` | 毎 tick | 接地して忍び足の間の位置の差を足す | `isSneaking` 8903、`isOnGround` 8885、`location` 8951 | 未確認 |
| `damage_absorbed` | イベント | **対応済み** | `damage` 11165、`newValue` 10959 | 実測（[#2182](../05-コマンドの意味の違い/2182-damage-criteria.md)） |
| `damage_blocked_by_shield` | なし | 盾で防いだことも、防いだ量も、通知と読み取りにない | 該当なし | 未確認 |
| `damage_dealt` | イベント | **対応済み** | `damagingEntity` 25089、`damage` 11165 | 実測（[#2182](../05-コマンドの意味の違い/2182-damage-criteria.md)） |
| `damage_dealt_absorbed` | イベント | **対応済み** | `damagingEntity` 25089、`newValue` 10959 | 実測（[#2182](../05-コマンドの意味の違い/2182-damage-criteria.md)） |
| `damage_dealt_resisted` | イベント | **対応済み**。命令によらないダメージが耐性 V 以上で 0 になった分は数えられない | `damagingEntity` 25089、`getEffect` 9455 | 実測（[#2182](../05-コマンドの意味の違い/2182-damage-criteria.md)） |
| `damage_resisted` | イベント | **対応済み**。命令によらないダメージが耐性 V 以上で 0 になった分は数えられない | `damage` 11165、`getEffect` 9455 | 実測（[#2182](../05-コマンドの意味の違い/2182-damage-criteria.md)） |
| `damage_taken` | イベント | **対応済み** | `oldValue` 10965、`newValue` 10959、`damage` 11165 | 実測（[#2182](../05-コマンドの意味の違い/2182-damage-criteria.md)） |
| `deaths` | イベント | **対応済み** | `deadEntity` 10536 | 実測（#385） |
| `drop` | イベント | 落とした通知の回数 | `items` 11552 | 未確認 |
| `eat_cake_slice` | イベント | ケーキへの操作が成功した通知 | `block` 18512 | 未確認 |
| `enchant_item` | 毎 tick | エンチャント台を操作した後の、品とレベルの変化 | `block` 18512、`itemStack` 18833、`level` 17242 | 未確認 |
| `fall_one_cm` | 毎 tick | 落ちる間の位置の差を足す | `isFalling` 8864、`location` 8951 | 未確認 |
| `fill_cauldron` | イベント | 大釜への操作の、前後の手持ちの違い | `beforeItemStack` 18506、`itemStack` 18540 | 未確認 |
| `fish_caught` | イベント | 釣り竿を使った通知と、同じ tick に現れたアイテム | `source` 16071、`entity` 12838 | 未確認 |
| `fly_one_cm` | 毎 tick | 空中にいて、ほかの区分でない間の位置の差を足す | `isOnGround` 8885、`isFlying` 17219、`location` 8951 | 未確認 |
| `happy_ghast_one_cm` | 毎 tick | ハッピーガストに乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `horse_one_cm` | 毎 tick | 馬の仲間に乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `inspect_dispenser` | イベント | ディスペンサーが開いた通知 | `openSource` 4828 | 未確認 |
| `inspect_dropper` | イベント | ドロッパーが開いた通知 | `openSource` 4828 | 未確認 |
| `inspect_hopper` | イベント | ホッパーが開いた通知 | `openSource` 4828 | 未確認 |
| `interact_with_anvil` | イベント | 金床への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_beacon` | イベント | ビーコンへの操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_blast_furnace` | イベント | 溶鉱炉への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_brewingstand` | イベント | 醸造台への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_campfire` | イベント | 焚き火への操作で、手の食べ物が減った通知 | `beforeItemStack` 18506、`itemStack` 18540 | 未確認 |
| `interact_with_cartography_table` | イベント | 製図台への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_crafting_table` | イベント | 作業台が開いた通知 | `openSource` 4828 | 通知は実測（[#1633](1633-recipe-crafted.md)）。増え方は未確認 |
| `interact_with_furnace` | イベント | かまどへの操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_grindstone` | イベント | 砥石への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_lectern` | イベント | 書見台への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_loom` | イベント | 機織り機への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_smithing_table` | イベント | 鍛冶台への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_smoker` | イベント | 燻製器への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `interact_with_stonecutter` | イベント | 石切台への操作が成功した通知 | `block` 18512、`player` 18546 | 未確認 |
| `jump` | 毎 tick | **対応済み** | `isJumping` 17234、`isOnGround` 8885、`isInWater` 8873、`location` 8951 | 実測（[#2183](../05-コマンドの意味の違い/2183-tick-statistics.md)） |
| `leave_game` | イベント | **対応済み** | `playerName` 18955 | 実測（#385） |
| `minecart_one_cm` | 毎 tick | トロッコに乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `mob_kills` | イベント | **対応済み** | `damageSource` 10530、`damagingEntity` 25089 | 実測（[#2053](../05-コマンドの意味の違い/2053-kill-criteria.md)） |
| `nautilus_one_cm` | 毎 tick | オウムガイに乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `open_barrel` | イベント | 樽への操作が成功した通知。`blockContainerOpened` は樽では届かない | `block` 18512 | 届かないことは実測（[#1006](1006-pot-lock-loot-table.md)）。増え方は未確認 |
| `open_chest` | イベント | チェストが開いた通知 | `openSource` 4828 | 通知は実測（[#1006](1006-pot-lock-loot-table.md)）。増え方は未確認 |
| `open_enderchest` | イベント | エンダーチェストへの操作が成功した通知 | `block` 18512 | 未確認 |
| `open_shulker_box` | イベント | シュルカーボックスが開いた通知 | `openSource` 4828 | 未確認 |
| `pig_one_cm` | 毎 tick | ブタに乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `play_noteblock` | イベント | 音符ブロックを叩いた通知 | `hitBlock` 11050、`damagingEntity` 11044 | 未確認 |
| `play_record` | イベント | ジュークボックスへの操作の前の手持ちがレコード | `beforeItemStack` 18506、`block` 18512 | 未確認 |
| `play_time` | 毎 tick | **対応済み** | `currentTick` 21627 | 実測（#385） |
| `player_kills` | イベント | **対応済み** | `damageSource` 10530、`damagingEntity` 25089 | 実測（[#2053](../05-コマンドの意味の違い/2053-kill-criteria.md)） |
| `pot_flower` | イベント | 植木鉢への操作の、前後の手持ちの違い | `beforeItemStack` 18506、`block` 18512 | 未確認 |
| `raid_trigger` | なし | 襲撃の開始も、起こした人も、通知と読み取りにない | 該当なし | 未確認 |
| `raid_win` | イベント | 村の英雄の効果が付いた通知。コマンドで付けた効果と区別できない | `effect` 8544 | 未確認 |
| `sleep_in_bed` | 毎 tick | **対応済み** | `isSleeping` 8894 | 実測（[#2183](../05-コマンドの意味の違い/2183-tick-statistics.md)） |
| `sleep_in_straw_bed` | 毎 tick | **対応済み** | `isSleeping` 8894、`getBlock` 7802 | 実測（[#2183](../05-コマンドの意味の違い/2183-tick-statistics.md)） |
| `sneak_time` | 毎 tick | **対応済み** | `isSneaking` 8903 | 実測（#385） |
| `sprint_one_cm` | 毎 tick | 接地して走る間の位置の差を足す | `isSprinting` 8914、`isOnGround` 8885、`location` 8951 | 未確認 |
| `strider_one_cm` | 毎 tick | ストライダーに乗る間の位置の差を足す | `entityRidingOn` 12749、`typeId` 8992、`location` 8951 | 未確認 |
| `swim_one_cm` | 毎 tick | 泳ぐ間の位置の差を足す | `isSwimming` 8924、`location` 8951 | 未確認 |
| `talked_to_villager` | イベント | 村人への操作の通知 | `target` 18704 | 未確認 |
| `target_hit` | イベント | 的に当たった通知 | `source` 21910 | 未確認 |
| `time_since_death` | 毎 tick | **対応済み** | `deadEntity` 10536 | 実測（[#2183](../05-コマンドの意味の違い/2183-tick-statistics.md)） |
| `time_since_rest` | 毎 tick | **対応済み** | `isSleeping` 8894 | 実測（[#2183](../05-コマンドの意味の違い/2183-tick-statistics.md)） |
| `total_world_time` | 毎 tick | **対応済み** | `currentTick` 21627 | 実測（[#2183](../05-コマンドの意味の違い/2183-tick-statistics.md)） |
| `traded_with_villager` | 毎 tick | 村人の画面を開いた後の、持ち物とカーソルの変化。クラフトの検知と同じ見分け方 | `target` 18704、`itemStack` 18833、`item` 18049 | 未確認 |
| `trigger_trapped_chest` | イベント | トラップチェストが開いた通知 | `openSource` 4828 | 未確認 |
| `tune_noteblock` | イベント | 音符ブロックへの操作が成功した通知 | `block` 18512 | 未確認 |
| `use_cauldron` | イベント | 大釜への操作の、前後の手持ちの違い | `beforeItemStack` 18506、`itemStack` 18540 | 未確認 |
| `walk_on_water_one_cm` | 毎 tick | 水に触れ、頭が水の外にある間の位置の差を足す | `isInWater` 8873、`getHeadLocation` 9500、`location` 8951 | 未確認 |
| `walk_one_cm` | 毎 tick | 接地し、走り・忍び足・水中でない間の位置の差を足す | `isOnGround` 8885、`isSprinting` 8914、`isSneaking` 8903、`location` 8951 | 未確認 |
| `walk_under_water_one_cm` | 毎 tick | 頭が水の中にあり、泳がない間の位置の差を足す | `isInWater` 8873、`getHeadLocation` 9500、`location` 8951 | 未確認 |

### アイテムごとの 4 種

| 統計 | 区分 | 手段 | 型定義の行 | 確度 |
| --- | --- | --- | --- | --- |
| `minecraft.crafted` | 毎 tick | 格子を開いている間の、持ち物とカーソルの変化。作った個数を足す。かまどなどは別に要る。**作業台と 2×2 は対応済み**（[#2181](2181-crafted-criteria.md)） | `item` 18049、`itemStack` 18833、`openSource` 4828、`entity` 10444 | **実測**（下記） |
| `minecraft.broken` | 毎 tick | 手の道具は、持ち物が空になった通知と使った通知の組。防具と盾は毎 tick 読む | `beforeItemStack` 18821、`getEquipment` 10651 | 手の剣の通知は実測（[#897](897-totem-durability-and-block-use.md)）。増え方は未確認 |
| `minecraft.picked_up` | イベント | 拾った通知の個数 | `items` 11605 | 未確認 |
| `minecraft.dropped` | イベント | 落とした通知の個数 | `items` 11552 | 未確認 |

## 以前の判定との関係

[互換性台帳](../../compatibility-ledger.md#scoreboard-の評価基準385)は、`damage_taken`・`jump` を `impossible` としていた。上の実測で、どちらも数えられるとわかったので直した。距離の統計と `bell_ring` の `impossible` は「Java と同じ値を再現できない」という判定で、この表の区分（近似を含む）とは基準が違う。どちらも測っていない。

## 再現

```sh
npx vitest run --config vitest.servers.config.ts poc/score-statistics
```

`crafted` の BDS 側は CI で流さない。接続クライアントの準備と実行は [#1633 の文書](1633-recipe-crafted.md#再現)にある。
