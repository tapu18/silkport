# 装備を持つ mob の kill で落ちるもの（#742）

2026-12-30 に、Java 26.3 と BDS 1.26.71.1 で [`datapack/kill-mob-equipment-drops`](../../../scenarios/datapack/kill-mob-equipment-drops.json) を実行した。Java 側は `DeathLootTable:"minecraft:empty"` を指定している。

## 実測

| `kill` した対象 | Java（[記録](../../../scenarios/datapack/kill-mob-equipment-drops.java.json)） | BE（変換後） |
| --- | --- | --- |
| ゾンビの兜と剣（`drop_chances` 0） | 落ちない | 落ちない |
| ゾンビの兜と剣（`drop_chances` 指定なし。保存済みと召喚） | 落ちない | 落ちない |
| ゾンビの兜と剣（`drop_chances` 2.0） | 各1 | **落ちない** |
| NBT で鞍を付けた馬 | 落ちない | 落ちない（変換器が `saddle` を省き、鞍が付かない） |
| 狐がくわえたもの（保存済みと召喚） | 各1 | 各1 |
| アレイの手持ち | 1 | **落ちない** |

BE だけの性質は [`mob-kill-drops.servers.test.ts`](../../../packages/runtime-host/src/mob-kill-drops.servers.test.ts) で、種類ごとに16体を召喚して `kill` し、30 tick 後に数えた。

- 狐は16体すべてがくわえたものを落とし、ゾンビは16体すべてが装備を落とさなかった。
- アレイは、`replaceitem` で手に持たせたものを落とさない。`minecraft:inventory` に入れたものは16体すべてが落とした。
- `tame` で調教してから `replaceitem … slot.saddle` で鞍を付けた馬は、16体すべてが鞍を落とした。
- `DeathLootTable` は BE に渡せないため、ゾンビは腐肉、馬は革を落とす。数は0〜2個で揺れるので、シナリオは装備の種類ごとに数え、総数を比べない。

一時的な診断（スクリプトは残していない）では、ゲームルール `doMobLoot` を切ると、ゾンビ・馬の戦利品も狐がくわえたものも落ちなかった（各16体）。

## 対処

修正前は、装備を持つ mob の `summon` が `equipment was rejected` で失敗し、装備もタグもない個体が残った。保存済みの mob の再配置でも装備が付かなかった。どちらも、BE の mob にない `minecraft:equippable` で装備させていたため。シナリオで BE の狐が何も落とさなかった原因もこれだった。

修正後は、`equippable` のない種類には `replaceitem` で装備させ、`hasitem` で付いたことを確かめる（`packages/runtime-host/src/entity-initial-state.ts`）。付かない枠は警告を出して省き、`summon` は続ける。

## 残る差

`drop_chances`、アレイの手持ち、`DeathLootTable` は直していない。BE に個体ごとの設定がなく、許諾作品3本のデータパックの関数に、これらのキーも装備付きの `summon` も1件もない。#1972 で扱う。アレイの手持ちを `minecraft:inventory` にも入れる方法は、アレイが集めた物として配るおそれがある（#1972 に未確認として記録）ため採らなかった。
