# 召喚・書き換えの額縁の地図（#1849）

Java 26.3 と 1.20.4、BDS 1.26.71.1、Chunker 1.22.1 で 2026-12-31 に測った。根拠は [frame-maps.servers.test.ts](../../../packages/runtime-host/src/frame-maps.servers.test.ts)。地図データが 0 番と 5 番だけにあるワールドを変換し、BDS が `structure save` で保存したブロックエンティティを読む。

## 保存済みの額縁に Chunker が書く形

| 額縁の地図 | `Item` | `item_frame_map_bit` |
| --- | --- | --- |
| 地図データのある番号（0・5） | `tag.map_uuid` が Java の番号と同じ | 1 |
| 地図データのない番号（9） | `map_uuid` なし | 1 |
| 番号のない `filled_map` | `map_uuid` なし | 1 |

地図データがあるときは `map_name_index` も付く（0 番は 0、5 番は 1）。変換器の構造物には入れない。

## 召喚・書き換えの額縁

直す前は、下のどの形でも `map_uuid` がなかった。構造物の `item_frame_map_bit` が 0 でも、BDS は 1 にして保存した。

直した後は、保存済みの額縁と同じ `map_uuid` と `item_frame_map_bit` が、BDS で置いて保存した後も残る。

| 形 | 26.3 | 1.20.4 |
| --- | --- | --- |
| `summon item_frame … {Item:…}` | 残る | 残る |
| `data modify entity … Item set value` | 残る | 残る |
| `item replace entity … container.0 with`（種類は同じで番号だけ変わる） | 新しい番号になる | 同じ |
| `data modify entity … Item.components."minecraft:map_id"`（1.20.4 は `Item.tag.map`） | 新しい番号になる | 同じ |
| 保存済みの額縁からの `Item set from entity` | 写した番号になる | 同じ |
| 地図データのない番号の `summon` | `map_uuid` なし。変換時に警告 | 同じ |

## 額縁の外の地図

`item replace block … with` と `loot insert` でたるに入れた地図には、`map_uuid` が付かない（どちらの版も）。Script API の `ItemStack` に、地図の番号を読み書きする手段はない（`@minecraft/server` の型定義）。変換器は注意の警告を出す。`give` も同じ処理でアイテムを作るので、同じ結果になると推定している。

## 測っていないこと

- 実クライアントでの絵の見え方
- プレイヤーが額縁から取り出した地図の絵
