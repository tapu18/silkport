## 村人の職業と服装の指定（#1936）

BDS 1.26.71.1 と Java 26.3。根拠の「プローブ」は [`poc/villager-looks`](../../../poc/villager-looks/bedrock.servers.test.ts) と [results.bedrock.json](../../../poc/villager-looks/results.bedrock.json)、「照合」は [`villagers.servers.test.ts`](../../../packages/runtime-host/src/villagers.servers.test.ts)（Java の記録は `villagers.java.json`）、「シナリオ」は [`datapack/villager-data`](../../../scenarios/datapack/villager-data.json)。

| 項目 | 実測結果 | 根拠 |
| --- | --- | --- |
| イベント | バニラの `villager_v2` に職業 13 種と無職（`become_unskilled`）のイベントはあるが、`nitwit` は出現・成長のイベントの乱数でしか付かない（既定の出現で 400 体中 21 体）。服装の成分グループを付けるのは、生物群系で選ぶ出現・誕生・変身のイベントだけ | 固定版 BDS の `entities.brarchive` の定義、プローブ |
| 構造物 | `.mcstructure` のエンティティの `definitions` に `+nitwit`・`+desert_villager` などの成分グループを書くと、置いた tick のうちに `family` がその職業になる。乱数の出現処理は走らず、グループを書かない村人は職業なし（`variant` なし）のまま | プローブ |
| 番号 | `variant`・`mark_variant`・`skin_id` はグループからは付かず、`Variant`・`MarkVariant`・`SkinID` のキーで決まる。書かないと 0 になる | プローブ（キーのない版の構造物では `nitwit` の `variant` が 0 だった） |
| 値 | 服装の `mark_variant` は平原 0、砂漠 1、ジャングル 2、サバンナ 3、雪原 4、沼 5、タイガ 6。`nitwit` の `variant` は 14、無職は 0 | プローブ、照合 |
| 再起動 | 職業 15 種と服装 7 種が、保存済み・`summon`・表示エンティティの乗客のどれでも再起動の後まで残る | 照合 |
| 幼体 | 構造物に `Age` と `IsBaby` がないと、再起動の後に成体になった。`Age: -24000`・`IsBaby: 1` を書くと幼体のまま残る | 照合 |
| Java の既定値 | `VillagerData` の `profession` を省くと `none`、`type` を省くと `plains` になる | 照合の Java の記録 |
| 知らない職業 | Java の `summon` は、存在しない職業を書いても成功し、村人が 1 体出る | シナリオ |

### 変換での扱い

- 変換器は、使う職業と服装の組の構造物を初期化パックに入れる（コマンドか storage に `VillagerData` があれば、全部の組）。ランタイムは `VillagerData` のある村人を、`spawnEntity` の代わりにこの構造物から出す。
- 顔（`skin_id`）は 0 に固定する。Java の村人に顔の違いはない。
- 反映しないものは理由付きで変換レポートに出す：取引レベル、幼体の職業（BE の幼体は職業を持たない）、BE で対応するもののない職業・服装、ゾンビ村人の `VillagerData`。
- 実クライアントでの服の見え方は、この実測に含まない。
