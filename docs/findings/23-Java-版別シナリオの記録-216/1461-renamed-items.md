# 改名されたアイテムを書いたコマンドとデータパック（#1461）

2026-12-31、Java 1.20.4 で記録し、変換して BDS で実測した。シナリオは [convert/renamed-item-1-20-4](../../../scenarios/convert/renamed-item-1-20-4.json)。
`minecraft:scute` は 1.20.5 で `turtle_scute`、`minecraft:chain` は 1.21.9 で `iron_chain` に改名された
（1.20.4〜26.3 の各版でデータ生成した `registries.json`。1.20.4 には `scute` だけ、1.20.5 には `turtle_scute` だけがある）。

1 つの関数に次を並べ、`chain` と `scute` の両方で比べた。

| 書いた場所 | 比べた値 |
| --- | --- |
| `setblock … chest{Items:[…]}`（名前空間を省いたものを含む）、`data modify block … Items append value` | 個数、`if block …{Items:[{id:…}]}`、`if data block … Items[{id:…}]` |
| `item replace … with minecraft:scute`・`chain` | 個数 |
| `summon item … {Item:{id:…}}` | `Item.Count`、`nbt={Item:{id:…}}`、`if data entity … {Item:{id:…}}` |
| ルートテーブルの項目（`loot insert`） | 入ったスタックの数 |
| predicate の `nbt` | `if predicate` |
| `particle item` | 後の行が動くこと |

| コード | 結果 |
| --- | --- |
| 直す前 | 関数が動かず、22 個のスコアがすべて付かない。原因の行は切り分けていない |
| 直した後 | 22 個すべて Java と一致 |

レシピと、`can_break`・`can_place_on`、1.20.5〜1.21.8 の書き方は、単体テスト（`recipes.test.ts`・`loot.test.ts`・`normalize-1-20-3.test.ts`）で確かめ、BDS では流していない。
