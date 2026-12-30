## 1.20.4 が保存した `item_display` のアイテム（#824）

Java 1.20.4 で `item_display` を召喚して保存し、同じワールドを Java 26.3 で開いて `data get entity … item` を読んだ値の実測。根拠は [記録](../../../packages/bridge/src/saved-display-items/java.json) と `packages/bridge/src/saved-display-items.servers.test.ts`。変換した BE の値も、`data modify storage … from entity … item` で読み、再起動の前後で照合した。

| 1.20.4 の `tag` | 26.3 の `components` |
| --- | --- |
| 独自のキー | `custom_data` |
| `CustomModelData:12` | `custom_model_data:{floats:[12.0f]}`。float で表せない `16777217` は `1.6777216E7f` に丸まる |
| `Damage` | `damage`。0 なら付かない（1.20.4 は耐久のあるアイテムに `Damage:0` を足して保存する） |
| `display.Name`・`Lore` | `custom_name`・`lore`。JSON の文字列でなくテキストの NBT になる（`{"text":"Key"}` は `"Key"`）。`clickEvent`・`hoverEvent` は新しい名前、`#ff00aa` は大文字になる。厳密な JSON でない文字列（`Key`、`{text:"Key"}`）は消える |
| `display.color` | `dyed_color`（int） |
| `Enchantments`・`StoredEnchantments` | `enchantments`・`stored_enchantments`（ID → int）。`sweeping` は `sweeping_edge`。レベルは 0 以下が消え、255 で切れる。`Enchantments` に有効なものが残らなければ（空のリストも）`enchantment_glint_override:1b` |
| `CanDestroy`・`CanPlaceOn` | `can_break`・`can_place_on`。1件なら compound、複数ならリスト。空なら付かない |
| `HideFlags` | `tooltip_display.hidden_components`。1 は `enchantments` を、なくても載せる。4・8・16・32・128 は対象の成分があるときだけ。64 は `dyed_color` を載せ、色がなければ `10511680` を足す |
| `Unbreakable`・`RepairCost`・`Trim`・`BlockStateTag`・`map`（`filled_map`）・`BlockEntityTag.Patterns`（旗）・`Items`（バンドル）・`SkullOwner`（テクスチャ付き）・ポーション・本 | それぞれの成分。0・偽・空は付かない。`BlockStateTag` の値は文字列（`1b` は `"true"`） |
| 別のアイテム専用のキー（棒に付けた `pages`・`Potion`・`SkullOwner` など） | `custom_data` |

- `Count:127b` は `count:1` になる。`Count:0b` のアイテムは 1.20.4 が `air` として保存し、26.3 では `item` がない。
- アイテムの ID も変わる（`scute` → `turtle_scute`、`chain` → `iron_chain`）。
- `display.Name` が数だけの JSON（`"5"`）だと、26.3 は `Failed to read chunk` を出し、そのチャンクを読めなかった。

変換器は `AttributeModifiers`（空でないもの）・`EntityTag`・`Fireworks`・`ChargedProjectiles`・`Charged`、バンドル以外の `Items`、プレイヤー名だけの `SkullOwner` などを変換しない。これらのキーだけを `tag` に残し、`ENTITY_DISPLAY_ITEM` でキー名を出す。ほかのキーは成分になる。

```sh
npx vitest run --config vitest.servers.config.ts packages/bridge/src/saved-display-items.servers.test.ts
```

`JE2BE_RECORD=1` を付けると `java.json` を記録し直す。クライアントでの描画は観測に含まない。
