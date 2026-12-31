# 複数の対象を取る命令と比較器の強さ（#1959）

2026-12-31 に、Java 26.3 と BDS 1.26.71.1 で [`convert/target-count-chain`](../../../scenarios/convert/target-count-chain.json) と [`convert/target-count-players-chain`](../../../scenarios/convert/target-count-players-chain.json) を実行した。どのチェーンも BE コマンドのまま残ることは `chainRoute: "native"` で固定している。強さは、コマンドブロックを読む比較器が赤石の粉に出した値。

## 実測

Java は、対象の数によらず 1（[エンティティの記録](../../../scenarios/convert/target-count-chain.java.json)、[プレイヤーの記録](../../../scenarios/convert/target-count-players-chain.java.json)）。

| 命令（Java の形） | 対象 | Java | BE |
| --- | --- | --- | --- |
| `kill`（アイテム、牛） | 3体 | 1 | 3 |
| `effect give`・`effect clear` | 3体 | 1 | 3 |
| `effect clear <対象> <効果>` | 3体のうち、効果を持つのは1体 | 1 | 1 |
| `tp <対象> <座標>`（向きの指定も） | 3体 | 1 | 3 |
| `tp <対象> <エンティティ>` | 3体 | 1 | 4 |
| `tp <対象> <エンティティ>` | 1体 | 1 | 2 |
| `scoreboard players reset <対象> <目的>` | 3体 | 1 | 3 |
| `scoreboard players set`・`add`・`operation` | 3体 | 1 | 1 |
| `tag add`・`tag remove` | 3体 | 1 | 1 |
| `execute if entity` | 3体 | 1 | 1 |
| `execute as <対象> run tag @s add` | 3体 | 3 | 3 |
| `tag add` | 0体 | 0 | 0 |
| `give`・`clear`・`xp add`・`gamemode`・`spawnpoint`・`effect give`・`effect clear`・`tp <座標>` | 2人 | 1 | 2 |
| `title … title`・`title … clear` | 2人 | 1 | 2 |
| `clear <対象> <アイテム>` | 2人のうち、持つのは1人 | 1 | 1 |
| `tellraw`・`playsound`・`stopsound`・`tag add` | 2人 | 1 | 1 |

- 条件付きブロックに渡る成否は、すべての行で Java と同じだった。違うのは強さだけ。
- `tp <対象> <エンティティ>` は、対象が1体でも Java と違う。BE の強さは、測った2つの配置（1体と3体）で対象の数より1大きい。

## 許諾作品での件数

[許諾台帳](../../world-permissions.md)の3作品のチャンクを全部読み、比較器を数えた。変換器の検出（`comparatorsInChunk`）と、展開したチャンクの中の `minecraft:comparator` の文字列検索の両方で数えた。

| 作品（作者） | 調べたチャンク | 比較器 | 比較器が読むコマンドブロック |
| --- | ---: | ---: | ---: |
| 巻き戻しサテライト ver1.4（Sukyakura） | 2,048 | 0 | 0 |
| Reversi v1.1.0（Yurufu） | 9,772 | 0 | 0 |
| 脱出10秒前 v1.0（はちみつ） | 4,317 | 0 | 0 |

データパックの関数と構造物にも `comparator` はなかった。

## 対処

該当が0件なので変換は変えず、差を [Java との差](../../compatibility/commands.md)に載せた。シナリオでは `knownDiffs` に残している。防具立てを選びうる `kill` は、[#741](741-native-kill-equipment.md) の書き換えで Java と同じ1になる。
