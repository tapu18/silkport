# ルートテーブルの乱数エンチャント（#1040）

`loot … loot` の `enchant_randomly` と `enchant_with_levels`。Java 1.20.4・1.20.6・1.21.1・1.21.11・26.3 と BDS 1.26.71.1 で測った。

| 根拠 | 内容 |
| --- | --- |
| `packages/bridge/src/loot-enchant.servers.test.ts`、記録 `packages/bridge/src/loot-enchant/java.json` | `random reset <順序> 1040 false false` で乱数を固定し、89〜104 件のテーブルが 27 個ずつ作ったアイテム |
| `packages/bridge/src/loot-enchant.data.test.ts` | 同じ乱数（Xoroshiro128++）を中核の抽選に渡した結果と、記録の一致。1 個単位で全件が一致 |
| `packages/runtime-host/src/item-command.servers.test.ts` の「puts the random enchantments of Java …」 | 1.20.4 と 26.3 の同じ抽選を BDS のランタイムで行い、チェストの実アイテムの種類・個数・エンチャントを記録と比べた。26.3 は 2,727 個 |

常設のテストのほかに、1.20.2・1.20.5・1.21・1.21.4 も 1 回ずつ同じ方法で記録し、全件が一致した（記録は残していない）。

## 抽選

- `enchant_randomly` は、候補から等しい確率で 1 種類を選び、レベルを 1 から最高まで等しい確率で決める。最高レベルが 1 の種類は、レベルに乱数を使わない。
- `enchant_with_levels` は、入力のレベルにアイテムごとの付きやすさで決まる乱数を足し、±15% 揺らした値で候補とレベルを決める。重み付きで 1 種類を選び、値を半分にしながら、前に選んだものと両立する種類を足していく。
- 付きやすさのないアイテム（盾、ハサミ、エリトラ、火打石など）には、`enchant_with_levels` は何も付けない。`enchant_randomly` は付ける。
- 入力 1000 では、ダイヤの剣に 1 つも付かなかった。すべての種類で値の上限を超える。
- 本はエンチャント済みの本 1 冊になり、個数と説明文は消える。`enchant_with_levels` は候補がなくても、何も付いていないエンチャント済みの本にする。`enchant_randomly` は候補がなければ本のまま。
- 同じ種類が既にあると、高い方のレベルが残る（1.20.6 以降）。1.20.4 は同じ種類を 2 つ並べて持つ。1.20.6 以降は、アイテムが持つエンチャントの並び順がサーバーの起動ごとに変わるため、記録は名前順にした。

重み・レベルごとの値の範囲・付くアイテム・排他は、1.21 以降は jar の `data/minecraft/enchantment/` と `tags/` にある。1.21 から 26.3 で値は変わらず、増えたのは銅の道具と防具（1.21.9）、槍と `lunge`（1.21.11）。表は `packages/core/src/features/loot/enchant.ts`。

## 版の差

| 版 | 差 |
| --- | --- |
| 1.20.4 まで | `impaling` は `sharpness` などのダメージ増加と両立する。`sweeping_edge` の ID は `sweeping` |
| 1.20.6 まで | 候補を書いた `enchant_randomly` は、アイテムに付くかを見ない（鉄の剣に効率強化が付く）。空の候補は、候補なしの指定と同じ |
| 1.20.6 まで | 候補を書かないと `soul_speed` と `swift_sneak` は出ない。`treasure` が偽の `enchant_with_levels` は `mending`・`frost_walker` と 2 つの呪いも出ない |
| 1.20.6 まで | `silk_touch` は `looting`・`luck_of_the_sea` とも両立しない |
| 1.21.1 以降 | 候補は `options`。書かないとすべての種類。`only_compatible:false` のときだけ、付かない種類も付ける |

## BE で付かない種類

Java と同じ候補から抽選し、BE で付かないものが選ばれたら、それだけを省いて渡す。候補から先に除かないのは、残りの種類の出る割合を Java と同じに保つため。

BDS のアイテム自身の判定（`canAddEnchantment`）で付かなかったのは、範囲ダメージ増加（BE にない）と、適合を見ない指定で選ばれた種類（鉄の剣の効率強化、棒のダメージ増加など）だけだった。変換時に `DP_ITEM_EFFECT` で知らせる。そのアイテムに出る可能性がなければ警告しない。

データパックが定義したエンチャントとエンチャントタグは候補から除き、`DP_LOOT_TABLE` で知らせる。

## 使用件数

許諾作品 3 本（`worlds/`、2026-12-30）のデータパックに、この 2 つの修飾子は 0 件。
