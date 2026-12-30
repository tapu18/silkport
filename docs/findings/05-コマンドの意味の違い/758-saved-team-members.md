# 保存済みチームの所属と team= セレクタ（#758）

2026-12-30 に、Java 26.3 で `team join` してから保存したワールドを変換し、変換後のランタイムを BDS で動かして比べた。根拠は [`datapack/saved-teams`](../../../scenarios/datapack/saved-teams.json) と [`datapack/score-selector-conditions`](../../../scenarios/datapack/score-selector-conditions.json)。どちらも3回続けて完全に一致した。

| 確かめたこと | 結果 |
| --- | --- |
| 防具立て・豚・marker・`text_display`・額縁の所属 | `team=red` でどれも選べた。両版で一致 |
| `team=!red` | ほかのチームのものと、どこにも属さないものの両方を選ぶ。両版で一致 |
| `team=`（空）・`team=!` | 前者は属さないもの、後者はどこかに属するものだけを選ぶ。両版で一致 |
| プレイヤーの所属 | 名前で引き、`@a[team=red]`・`@a[team=]` が一致 |
| `team=` で絞る `tag`・`tp`・`effect give`・`kill` | 結果値と成否が一致。対象は `nbt=` などと同じくランタイムで選び、1体ずつ委譲する |
| 存在しないチーム名 | 誰も選ばず、`tag` は0で失敗。両版で一致 |

- `team` コマンドは BE で動かない。そのため、変換後の所属はゲーム中に変わらない（#1976）。
- 複数の Java 版での保存形式の差、同じワールドを開き直した後の所属は、この照合では確かめていない。
