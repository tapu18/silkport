# 旧アイテム `tag` を条件にした NBT パス（#1427）

Java 1.20.4 と BDS 1.26.71.1 で 2026-12-29 に測った。根拠はシナリオ [`convert/legacy-tag-filters`](../../../scenarios/convert/legacy-tag-filters.json)（1.20.4、バンドルの組み込みパックを有効にし、試験プレイヤーを使う）。変換した BE の結果は、65 項目すべてで Java の記録と一致した。

## Java 1.20.4 の結果

| 条件 | 結果 |
| --- | --- |
| `{Item:{tag:{entity:"item"}}}` を、ほかのキーも持つアイテムに | 一致（部分一致。`id` はなくてもよい） |
| `{Item:{tag:{n:1b}}}` を、`n` が int の 1 のアイテムに | 不一致（数の型も比べる） |
| `{Item:{Count:7b,tag:{n:{b:2b}}}}` を、`n:{a:1b,b:2b}` で 7 個のアイテムに | 一致。`Count:6b` では不一致 |
| `Item.tag{entity:"item"}`、`Item{tag:{…}}` | 一致するアイテムだけを選ぶ |
| 3 重のバンドルのフィルタ（`tag:{Items:[{…tag:{Items:[…]}}]}`）を、内側のバンドルのほかにエメラルドも入ったバンドルに | 一致（リストは、書いた要素が中にあればよい）。4 重のフィルタでは不一致 |
| 空のバンドルの `tag.Items[0]` | ない |
| `Items[0].tag.Items[0].tag.Items[{…,Count:1b}]` | 入れ子の中まで選べる |
| 飾り壺の `item.tag.Items[{…}]`、プレイヤーの `Inventory[{…}]`・`{Inventory:[…]}`・`{SelectedItem:{…}}`、`nbt=` | 容器と同じ規則 |

- 選んだアイテムを storage のリストに `append` すると、`Count`・`tag` の形で入る。どれも選ばないと失敗し、リストは変わらない。
- `data modify … set from … Items[{Slot:0b}].tag.Items` は、中身のリストを丸ごと写す。

## 許諾作品の変換レポート

1 本目（JE 1.20.4）を `analyzeWorldConversion` で調べた。この形の `CMD_VERSION_UPGRADE` 24 行（バンドルの判定 22 行、独自のキーの条件 2 行）はなくなり、この作品の `CMD_VERSION_UPGRADE` は 0 行になった。24 行にはほかの警告も出ない。作品を BDS で動かして確かめてはいない。
