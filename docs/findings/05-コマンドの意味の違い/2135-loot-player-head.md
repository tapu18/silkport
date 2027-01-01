# ルートテーブルの `fill_player_head` が書く頭の持ち主（#2135）

2027-01-01、Java 1.20.4・1.20.5・26.3（Carpet の試験プレイヤー）と BDS 1.26.71.1。

| 根拠 | 版 |
| --- | --- |
| `scenarios/datapack/loot-player-head.json` | 26.3 |
| `scenarios/convert/loot-player-head-1-20-4.json`・`loot-player-head-1-20-5.json` | 1.20.4・1.20.5 |

## Java の結果

3 つの版で、置き場所とキーの名前のほかは同じだった。

| 場面 | 結果 |
| --- | --- |
| プレイヤーが実行し、`entity` が `this` | `player_head` に、そのプレイヤーの名前と UUID（`UUID` と同じ 4 つの int の配列）が付く |
| 防具立てが実行、サーバーが実行 | 付かない |
| `entity` が `killer`（26.3 では `attacker`） | 付かない。`loot … loot` には相手がいない |
| `stick` に使う | 付かない |
| 先に独自のデータを付けた頭 | 独自のデータは残り、持ち主が加わる |
| 同じ人に 2 回 `loot give` | 1 つのスタックに重なる |

| 版 | 場所 | 名前 | UUID | スキン |
| --- | --- | --- | --- | --- |
| 1.20.4 | `tag.SkullOwner` | `Name` | `Id` | `Properties` |
| 1.20.5・26.3 | `components."minecraft:profile"` | `name` | `id` | `properties` |

記録時の持ち主はどの版でも 3 つのキーを持っていた（1 回ずつ）。スキンのデータの有無は、サーバーがプレイヤーの情報を取得できたかで変わり得るため（推定）、シナリオの期待値には入れていない。

## BE での扱い

- 名前と UUID を、ほかの Java の成分と同じ場所（重なるアイテムなので説明の見えない部分、#981）に持つ。`loot give`・`loot replace`（プレイヤー・チェスト）・`loot spawn` の後に読む値、別のアイテムと storage を通した写し、1.20.4 の看板の `nbt` 成分、1.20.5 以降のフィルタが、Java の記録と一致した
- UUID は BE のプレイヤーに割り当てた Java 形式の値で、`data get entity <プレイヤー> UUID` と等しい。Java で使っていた UUID とは違う
- スキンは付かない。頭の見た目とスキンのデータは変換レポートに見た目の差として出す

## 看板の文の旧アイテムのパス

1.20.4 の看板の行に書いた `{"nbt":"Item.tag.…","entity":…}` は、`data modify block` の文字列の中にあるため、版の変換が届かず、空の文になっていた。`tellraw` などの文と同じ規則で直すようにした。作者の独自のキー（`Item.tag.mine`）も読める。直せないパスは、`tellraw` と同じ理由で変換時に報告する。
