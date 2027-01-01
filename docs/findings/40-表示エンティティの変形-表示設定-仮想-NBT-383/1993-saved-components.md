## 1.20.5・1.21.4 が保存した `item_display` のアイテム（#1993）

Java 1.20.5 と 1.21.4 で `item_display` を召喚して保存し、同じワールドを Java 26.4.1 で開いて（最初の記録は 26.3。#994 で取り直した） `data get entity … item` を読んだ値の実測。根拠は [1.20.5 の記録](../../../packages/bridge/src/saved-display-items/components-1.20.5.json)、[1.21.4 の記録](../../../packages/bridge/src/saved-display-items/components-1.21.4.json) と `packages/bridge/src/saved-display-components.servers.test.ts`。変換した BE の値も、再起動の前後で照合した。1.20.4 以前は [#824 の実測](824-saved-legacy-items.md)。

| 保存した成分 | 26.4.1 の成分 |
| --- | --- |
| `custom_name`・`item_name`・`lore`・本のページ（JSON 文字列） | テキストの NBT。`clickEvent`・`hoverEvent` は `click_event`・`hover_event` になり、値のキーも変わる（`open_url` は `url`、`run_command`・`suggest_command` は `command`、`change_page` は `page`（int、1 未満は 1）、`show_text` は `value`）。空白を含む URL と数でないページの命令は消える。`with` の数は収まる最小の型（`1b`・`300s`・`1.5f`）になる |
| `custom_model_data:12`（1.20.5） | `{floats:[12.0f]}`。1.21.4 の `flags`・`colors` は配列からリストになる |
| `enchantments`・`stored_enchantments` の `levels` | ID → int の compound。空なら付かない |
| `dyed_color:{rgb:…}` | int |
| `can_break`・`can_place_on` の `predicates` | 1件なら compound、複数ならリスト |
| `attribute_modifiers:{modifiers:[…]}` | リスト。1.20.5 の `uuid`・`name` は `id` になり、種類の `generic.`・`player.` は消える。同じ `id` になるものは最後の1件だけ残る（種類や部位が違っても同じ） |
| `show_in_tooltip:0b` | 消えて、成分名が `tooltip_display.hidden_components` に載る |
| `hide_tooltip` | `tooltip_display:{hide_tooltip:1b}` |
| `hide_additional_tooltip` | 旗の模様・巣箱の蜂・`block_entity_data`・`block_state`・中身・`map_id`・花火・角笛・壺・ポーション・記入済みの本などのうち、付いているものを `hidden_components` に載せる。1つもなければ何も付かない |
| `food`（1.20.5） | `food` と `consumable`。`eat_seconds` は `consume_seconds`、`effects` は `on_consume_effects` の `apply_effects`。リンゴでは `consumable` が付かない。付くときは、既定の音でも `sound` が入る（26.3 は入らない） |
| `consumable`・`equippable`（1.21.4） | 既定の音も書かれる。`consumable` は `sound`、`equippable` は `equip_sound` と `shearing_sound`（26.3 は入らない） |
| `fire_resistant`（1.20.5） | `damage_resistant:{types:"#minecraft:is_fire"}`。取り除く印（`!fire_resistant`）は `!damage_resistant` になる（26.3 では消えた） |
| `lock:"key"`（1.20.5） | `{components:{custom_name:'"key"'}}`（名前は JSON 文字列のまま） |
| `pot_decorations` のリスト | `back`・`left`・`right`・`front` の順に `{id}` |
| `jukebox_playable:{song:…}` | 曲の ID |
| `map_color` | 消える |
| 中のアイテム（`bundle_contents`・`container`・`charged_projectiles`・`use_remainder`） | 同じ規則で変わり、`count` は 1 なら付かない。いちばん外の `count` は 1 でも付く |

- `hidden_components` の並びは、記録したすべてのケースで、成分名を Java の `HashSet` に入れたときの順と一致した。
- `goat_horn` の `instrument:"minecraft:ponder_goat_horn"` は消える。26.4.1 の生成レポート（`reports/minecraft/components/item`）では、この値と、リンゴなど 30 種の `consumable:{sound:"minecraft:entity.generic.eat"}` がアイテムの既定値になっている。
- `chain` は `iron_chain` になる。

変換器は、看板の文・`Items` など入れ子を持つ `block_entity_data`・`entity_data`、成分付きのアイテムを見せる `show_item`、int を超える数の引数を変換しない。その成分は保存値のまま残し、`ENTITY_DISPLAY_ITEM` で成分名を出す。

```sh
npx vitest run --config vitest.servers.config.ts packages/bridge/src/saved-display-components.servers.test.ts
```

`JE2BE_RECORD=1` を付けると記録し直す。1.20.6〜1.21.3 と 1.21.5 以降で保存した値は記録していない。クライアントでの描画は観測に含まない。
