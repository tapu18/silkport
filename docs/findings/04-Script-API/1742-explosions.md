# 爆発と代替エンティティ・額縁（#1742）

Java 26.3、BDS 1.26.71.1 で 2026-12-27 に測った。根拠の欄の意味は次のとおり。

- **テスト**：[explosions.servers.test.ts](../../../packages/runtime-host/src/explosions.servers.test.ts) と [Java の記録](../../../packages/runtime-host/src/explosions.java.json)。同じ関数で置いた個体を、両方のエディションで比べる
- **使い捨て**：平地で定義の部品だけを変えた一時的なパック。リポジトリにはない。特記がなければ各 1 回

## Java の挙動

「5 種類」は `marker`・`block_display`・`text_display`・`item_display`・`interaction`。

| 起こしたこと | 5 種類 | 額縁 | 根拠 |
| --- | --- | --- | --- |
| 1.5 ブロック先（額縁は 3〜9 ブロック先）でウィンドチャージが弾ける | 動かない | 残る | テスト |
| TNT の爆発 | 動かず、残る | 3〜6 ブロック先では、額縁と中身がアイテムになって落ちる。厚さ 1 の壁の向こうの 5 ブロック先でも同じ。9 ブロック先では残る | テスト |
| 石の中、溶岩の中、y=-100 に 200 tick 置く | 動かず、残る | 未測定 | テスト |

## BE の部品

素の定義（`minecraft:physics` の重力と衝突を切り、大きさ 0）に部品を足して比べた。

| 足した部品 | ウィンドチャージ | TNT・`createExplosion`（威力 4） | 根拠 |
| --- | --- | --- | --- |
| なし | 動き続ける | 消える | 使い捨て（2 回） |
| `minecraft:pushable`（どちらも false） | 動き続ける | 消える | 使い捨て |
| `minecraft:knockback_resistance`（1） | 動かない | 消える | 使い捨て（2 回） |
| `minecraft:damage_sensor`（`all` を `deals_damage: false`） | 動き続ける | 残るが、動き続ける | 使い捨て |
| `knockback_resistance` と `damage_sensor` | 動かない | 動かず、残る | 使い捨て（2 回）、テスト |

- 素の定義は、石の中（窒息）、溶岩の中、y=-100（奈落）でも 320 tick 以内に消えた（使い捨て）。`damage_sensor` で `all` を止めると残る（テスト）。爆発だけを止めると、この 3 つでは消える（使い捨て）。
- `damage_sensor` で `all` を止めても `kill @s` は効く（使い捨て）。
- 威力 4 の爆発は、7 ブロック先のエンティティにも `beforeEvents.entityHurt` を出す（使い捨て）。額縁のブロックが壊れたのは 4 ブロック先までで、6 ブロック先では残った（使い捨て）。
- ウィンドチャージは `entityHurt` を出さない（使い捨て）。

## 変換後の扱い

- 5 種類の定義に `knockback_resistance` と `damage_sensor` を入れる。
- 額縁のエンティティには `knockback_resistance` だけを入れる。ランタイムが爆発の `entityHurt` を取り消し、残っている額縁のブロックを消して、額縁と中身を落とす。ブロックが爆発で先に壊れていれば、落とすのは BE に任せる。

選択用のエンティティがない額縁（プレイヤーが置いたものなど）はブロックだけなので、爆発から遠いと BE では残る。
