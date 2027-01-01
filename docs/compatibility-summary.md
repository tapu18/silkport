# 互換性台帳の集計

Java 26.4.1 / BDS 1.26.71.1 / Geyser `4d3f66faca828944622b037076e63267bfc89dca`。再生成手順と数値の範囲は [互換性台帳](compatibility-ledger.md)。

| 族 | 項目数 | 方式の内訳 | 台帳に対応づいた行・定義ファイル | 対応表・代表入力で出力ありと判定した項目の頻度比 | 書き換え器の出力行の割合 | 作品数 |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| advancement_trigger | 58 | runtime 16 / uninvestigated 42 | — 行・714 定義 | 99.58% | — | 8 |
| attribute | 40 | runtime 31 / approximation 9 | 22 行・— 定義 | 100.00% | 0.00% | 4 |
| click | 8 | runtime 1 / uninvestigated 7 | 331 行・— 定義 | 99.09% | 0.00% | 4 |
| command | 1489 | native 59 / rewrite 174 / runtime 392 / approximation 173 / impossible 22 / uninvestigated 669 | 198027 行・— 定義 | 98.94% | — | 18 |
| component | 123 | runtime 12 / approximation 14 / uninvestigated 97 | 1702 行・— 定義 | 77.26% | 0.00% | 12 |
| effect | 41 | rewrite 36 / impossible 4 / uninvestigated 1 | 594 行・— 定義 | 96.63% | 87.88% | 16 |
| entity | 163 | rewrite 126 / runtime 22 / asset 8 / uninvestigated 7 | 8987 行・— 定義 | 99.94% | 18.64% | 17 |
| game_rule | 59 | native 1 / rewrite 30 / runtime 1 / impossible 27 | 181 行・— 定義 | 72.93% | 66.30% | 9 |
| hover | 3 | approximation 3 | 238 行・— 定義 | 0.00% | 0.00% | 3 |
| loot_condition | 20 | runtime 9 / uninvestigated 11 | — 行・271 定義 | 92.99% | — | 6 |
| loot_entry | 9 | runtime 6 / uninvestigated 3 | — 行・618 定義 | 99.84% | — | 7 |
| loot_function | 42 | runtime 14 / uninvestigated 28 | — 行・1170 定義 | 98.03% | — | 5 |
| particle | 128 | approximation 93 / uninvestigated 35 | 1985 行・— 定義 | 77.93% | 3.83% | 14 |
| sound | 2049 | approximation 2028 / uninvestigated 21 | 1924 行・— 定義 | 97.61% | 91.63% | 15 |

| 方式 | 全項目数 |
| --- | ---: |
| native | 60 |
| rewrite | 366 |
| runtime | 504 |
| asset | 8 |
| approximation | 2320 |
| impossible | 53 |
| uninvestigated | 921 |
| 合計 | 4232 |

入力があったアーカイブ 19 本、進捗・predicate・ルートテーブル定義 1325 ファイル。
全 115487 行のうち、版選択不能 5、範囲内で結果が異なる 93、マクロ 3630、構文不受理 2373、パース済みで形が対応づかない 1584。
形が対応づいた 107802 行で書き換え器が出力したのは 22332 行（20.72%、全入力の 19.34%）。うち警告付き 3663 行。

## 未調査の頻度上位20件（行数）

| 族 | 項目 | 行数 | 作品数 |
| --- | --- | ---: | ---: |
| command | `particle name<minecraft:particle> pos<minecraft:vec3> delta<minecraft:vec3> speed<brigadier:float> count<brigadier:integer> force viewers<minecraft:entity>` | 937 | 6 |
| command | `particle name<minecraft:particle> pos<minecraft:vec3> delta<minecraft:vec3> speed<brigadier:float> count<brigadier:integer> force` | 501 | 5 |
| particle | `minecraft:dust` | 290 | 6 |
| command | `setblock pos<minecraft:block_pos> block<minecraft:block_state> strict` | 54 | 2 |
| component | `minecraft:entity_data` | 39 | 2 |
| particle | `minecraft:sweep_attack` | 28 | 4 |
| particle | `minecraft:block` | 27 | 3 |
| command | `particle name<minecraft:particle> pos<minecraft:vec3> delta<minecraft:vec3> speed<brigadier:float> count<brigadier:integer> normal viewers<minecraft:entity>` | 24 | 3 |
| sound | `minecraft:entity.player.attack.sweep` | 22 | 4 |
| particle | `minecraft:flash` | 17 | 4 |
| particle | `minecraft:sculk_charge_pop` | 17 | 2 |
| particle | `minecraft:entity_effect` | 12 | 3 |
| command | `fill from<minecraft:block_pos> to<minecraft:block_pos> block<minecraft:block_state> strict` | 12 | 1 |
| particle | `minecraft:item` | 11 | 3 |
| particle | `minecraft:instant_effect` | 11 | 2 |
| particle | `minecraft:effect` | 10 | 4 |
| sound | `minecraft:entity.illusioner.mirror_move` | 10 | 2 |
| component | `minecraft:block_entity_data` | 7 | 2 |
| sound | `minecraft:entity.illusioner.prepare_mirror` | 6 | 2 |
| command | `fill from<minecraft:block_pos> to<minecraft:block_pos> block<minecraft:block_state> replace filter<minecraft:block_predicate> strict` | 5 | 1 |

## 未調査の頻度上位20件（定義ファイル数）

| 族 | 項目 | 定義ファイル数 | 作品数 |
| --- | --- | ---: | ---: |
| loot_condition | `minecraft:match_tool` | 8 | 4 |
| loot_condition | `minecraft:killed_by_player` | 8 | 1 |
| loot_function | `minecraft:set_potion` | 8 | 1 |
| loot_function | `minecraft:set_attributes` | 4 | 2 |
| loot_function | `minecraft:set_stew_effect` | 4 | 1 |
| loot_condition | `minecraft:survives_explosion` | 3 | 1 |
| loot_function | `minecraft:exploration_map` | 3 | 1 |
| loot_function | `minecraft:fill_player_head` | 2 | 2 |
| advancement_trigger | `minecraft:villager_trade` | 2 | 1 |
| advancement_trigger | `minecraft:summoned_entity` | 1 | 1 |
| loot_entry | `minecraft:dynamic` | 1 | 1 |
| loot_function | `minecraft:copy_components` | 1 | 1 |
| loot_function | `minecraft:set_instrument` | 1 | 1 |
