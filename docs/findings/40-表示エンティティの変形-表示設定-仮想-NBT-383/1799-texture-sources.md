# #1799 表示モデルのテクスチャの参照を何種まで引けるか

2026-12-31 に、Java の ID から BE のテクスチャのパスを引ける種類を候補ごとに数えた。推奨とライセンスは[提案](../../proposals/display-texture-sources.md)。

## 数えた対象

| 対象 | 種類 | 内訳 |
| --- | ---: | --- |
| 巻き戻しサテライト ver1.4（Sukyakura 作） | 33 | レポートで「モデルは生成対象外」の 30 種と、カタログにあるコンクリート 3 色。立方体 29、ボタン 2、`player_head`、`experience_bottle` |
| Reversi v1.1.0（Yurufu 作） | 1 | `player_head`。ほかはワールドのリソースパックのモデルを使う |
| 脱出10秒前 v1.0（はちみつ作） | 8 | コンクリート 4 色、`iron_ingot`・`diamond`・`stick`、`crafting_table` |
| 代表マップ | 0 | `item_display`・`block_display` を使わない |
| Java 26.3 の全ブロック | 1,283 | 空気 3 種を除く |
| Java 26.3 の全アイテム | 1,657 | 空気を除く |

- 許諾作品は、変換器 `8782d20b` で 3 本を変換し、レポートと、モデルを集める処理に渡った ID から数えた。storage から写すときに候補に挙がるだけの ID は、1 本目では入れていない
- Issue にある 1 本目の「36 種」は再現しなかった（今の変換器では上の 33 種）。36 種の内訳は記録がない

## 結果

数は、必要なパスがすべて引けた種類。パスのファイルが `bedrock-samples` にあるものだけを数えた。

| 候補 | 1 本目（33） | 2 本目（1） | 3 本目（8） | 全ブロック（1,283） | 全アイテム（1,657） |
| --- | ---: | ---: | ---: | ---: | ---: |
| BDS 1.26.71.1 の同梱ファイル | 0 | 0 | 0 | 0 | 0 |
| Geyser の対応表（承認済み） | 0 | 0 | 0 | 0 | 0 |
| BE の ID をそのままファイル名にする規則 | 21 | 0 | 3 | 289 | 503 |
| `bedrock-samples` の定義 3 ファイル | 31 | 0 | 8 | 1,040 | 1,079 |
| PackConverter の表を Java の ID で引く | 29 | 0 | 7 | 542 | 1,074 |
| **PackConverter の表を Java のモデルのテクスチャ名で引く** | **32** | 0 | **8** | **1,098** | **1,535** |

- **BDS**：版ごとの `blocks.json` を合わせると、短い名前は 1 本目で 32 種、全ブロックで 1,271 種ある。短い名前からパスを引く `terrain_texture.json` と、アイテムの `item_texture.json` がない
- **Geyser の対応表**：Java の ID を BE の ID に直すだけで、テクスチャの項目がない
- **規則**：引けたかどうかを、規則だけでは確かめられない。`bricks`・`dark_prismarine`・コンクリートなどが外れる
- **`bedrock-samples`**：上の数のほかに、1 つの短い名前に複数のパスがあって選べないものが、ブロック 139 種、アイテム 77 種ある（1 本目の `stone_button` など）。選び方はファイルに書かれていない
- **PackConverter**：ID で引くと、ボタン・`reinforced_deepslate`・`crafting_table` のように、テクスチャ名が ID と違うものが外れる。Java のモデルから名前を取ると引ける
- **`player_head` はどの候補でも引けない。** Java でもモデルに面がなく、プログラムが描く。`bedrock-samples` は `soul_sand` を返すが、頭の見た目ではない。同じ理由で除いたものは、ブロック 92 種、アイテム 63 種

## 2 つの表の突き合わせ

`bedrock-samples` と、PackConverter とモデルの組み合わせの両方で引けたものを比べた。

| 対象 | 比べた種類 | 一致 |
| --- | ---: | ---: |
| 1 本目 | 31 | 31 |
| 3 本目 | 8 | 8 |
| 全ブロック | 1,040 | 906 |
| 全アイテム | 1,079 | 1,040 |

一致は、Java のモデルのどのテクスチャも `bedrock-samples` の側にあること。不一致の一部を見ると、`bedrock-samples` の側が一部の面しか挙げていないもの（`blackstone_slab` の上面、`piston` の前面）と、別名のファイルを指すもの（コマンドブロックの `_mipmap`）があった。不一致のすべては調べていない。

## 計測のしかた

`tools/display-texture-sources.ts`。資料は `/tmp` に置き、リポジトリには入れていない。

| 資料 | 版 | SHA-256（`client.jar` は SHA-1） |
| --- | --- | --- |
| `Mojang/bedrock-samples` の `resource_pack/blocks.json` | `8f675ac1018d3c170a8cc1027421275c7867ad2b`（1.26.70.3） | `13151aec020c98a2b4419fbf13866725e56c7da2b9bca5d033558ed03182722a` |
| 同 `resource_pack/textures/terrain_texture.json` | 同上 | `86adf5ff88e83b863e682924f62e8fbccc2d6c7cf0503f9648cd729af1376086` |
| 同 `resource_pack/textures/item_texture.json` | 同上 | `c67d0a8249c01576b7e575a009fb40d0356c2bc0ea1b39e6e76e2bf51b50de7d` |
| 同ファイル一覧（GitHub の tree API） | 同上 | — |
| `GeyserMC/PackConverter` の `converter/src/main/resources/mappings/textures.json` | `1505e538ecb1c2ec061cb5651269b885261f6619` | `6ad2539c8f25877cf13b0e56a7ebb3613530ac87de735b60ccadc0c9f3b7fd95` |
| Java 26.3 の `client.jar`（41,483,720 bytes） | 版マニフェストの URL | `e877b6a07acd633fb3bb475002175cec036e7b87` |

確かめたのはパスの有無と表どうしの一致まで。クライアントでの見え方は確かめていない。
