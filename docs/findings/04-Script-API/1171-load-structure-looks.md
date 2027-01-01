# LOAD ストラクチャーブロックが置く看板・大きなチェスト・見た目・水（#1171）

Java 26.3、BDS 1.26.71.1（Beta APIs 無効）で 2027-01-01 に測った。構造物は自作の合成データ（`DataVersion` 4671）。

根拠の欄の意味は次のとおり。

- **BDS**：[bedrock.servers.test.ts](../../../poc/structure-looks/bedrock.servers.test.ts) と[結果](../../../poc/structure-looks/results.bedrock.json)。4 回転×3 反転（なし・`x`・`z`）の `structure load`
- **通し**：[template-looks.servers.test.ts](../../../packages/runtime-host/src/template-looks.servers.test.ts)。4 回転×3 反転の 12 部屋を、Java で読み込んで Chunker で変換したものと、変換後のワールドでランタイムが読み込んだもので比べる

## Java

| 項目 | 結果 | 根拠 |
| --- | --- | --- |
| 大きなチェスト | 反転しない部屋では 2 個ともつながったまま。反転した部屋（`FRONT_BACK`・`LEFT_RIGHT`）ではすべて単独のチェストに分かれる | 通し |
| 看板のクリック | 12 部屋のすべてで、表と裏の `run_command` が 1 クリックに 1 回ずつ動く | 通し |

## BDS の `structure load`

| 項目 | 結果 | 根拠 |
| --- | --- | --- |
| 残るデータ | `Bed` の `color`、`Banner` の `Base`・`Patterns`、`DecoratedPot` の `sherds`、`FlowerPot` の `PlantBlock`、第二層の水 | BDS |
| 構造物と一緒に回るデータ | `Skull` の `Rotation`、`ShulkerBox` の `facing`、チェストの `pairx`・`pairz` | BDS |
| 床の頭の反転 | `Rotation` が Java の反転と 180° ずれる。反転する読み込みには、先に 180° 足した構造物を使うと 8 部屋とも Java と一致する | BDS、通し |
| ブロックエンティティのあるチェストが並ぶとき | `pairx`・`pairz`・`pairlead` がなければ、20 tick 後も 27 枠の単独のチェストのまま | BDS |
| ブロックエンティティのないチェストが並ぶとき | 読み込んだ tick のうちにつながり、54 枠になる | BDS |
| `pair…` でつないだチェスト | 読み込んだ tick では半分ずつ 27 枠の容器に見え、20 tick 後には 54 枠。つながったチェストの上に読み込み直しても同じ。`pairlead` が 1 の側が枠 0〜26 になる | BDS |
| 看板の光 | 構造物に入れた `IgnoreLighting` は、後からスクリプトの `setText` で文を書いても残る | BDS |

## BE での再現

- 大きなチェストは、Java の右半分に `pairlead` 1 を入れてつなぐ。反転する読み込みには、つながない構造物を使う。単独のチェストにも空のブロックエンティティを入れ、隣とつながるのを防ぐ。
- 12 部屋で、ベッド・旗・飾り壺・植木鉢・頭・シュルカーボックス・看板の両面の文と色と光とワックス・大きなチェストの組と中身・水が一致した。看板の文は、文字の装飾コードと末尾の空行を除いて比べた（通し）。
- データパックの表を持つ半分には、表のアイテムが 1 個入った。枠は乱数なので比べていない（通し）。
- 両面のクリックの回数が、12 部屋で Java と一致した。この確認だけは、擬似プレイヤーを使うため Beta APIs を有効にした（通し）。

## 測っていないこと

- 実クライアントでの見た目と、実際のプレイヤーのクリック
- 銅のゴーレム像の姿勢。再現せず、変換レポートに `LOAD_CONTENTS_APPROXIMATED` を出す
