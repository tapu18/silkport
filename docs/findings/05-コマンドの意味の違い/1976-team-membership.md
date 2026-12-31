# team add・remove・empty・join・leave の成否と結果値（#1976）

2026-12-31 に Java 26.3 で記録し、変換後のランタイムを BDS で動かして比べた。根拠は [`datapack/team-membership`](../../../scenarios/datapack/team-membership.json)、[`datapack/team-wildcard`](../../../scenarios/datapack/team-wildcard.json)、[`datapack/team-restart`](../../../scenarios/datapack/team-restart.json)。26.3 とは、3本とも BDS 1.26.71.1 で3回続けて一致した。

| 命令 | 成功したときの結果値 | 失敗するとき |
| --- | --- | --- |
| `team add` | 足した後のチームの数 | 同じ名前のチームがある |
| `team remove` | 残ったチームの数 | チームがない |
| `team empty` | 外した人数 | チームがない、メンバーがいない |
| `team join <チーム> <対象>` | 対象の数。すでに属していた対象も数える | チームがない、セレクタが何も選ばない |
| `team join <チーム>` | 1（実行者が入る） | 実行者がエンティティでない |
| `team leave <対象>` | 実際に外した数。誰も外れなくても成功で、結果値は 0（26.2 以前は[対象の数](#版による違い)） | セレクタが何も選ばない |

- 所属は1つだけで、`join` は前のチームから外す。`team remove` の後に同じ名前で作り直したチームに、前のメンバーはいない
- `*` はスコアを持つ保持者で、チームに属するだけの名前は入らない
- `scoreboard players reset` は所属を変えない
- `kill` した防具立て・marker・豚は所属から外れ、`team empty` の人数に入らない（豚は死んでから 40 tick 後に確かめた）
- predicate の `team` は、所属のないエンティティには成立しない。空の文字列は誰にも成立せず、`team=`（空）と違う
- 再起動の後も、作ったチーム、消したチーム、移した所属、架空の名前の所属が残る

## 版による違い

`team leave` の結果値だけが違う。`team-wildcard` を 1.20.6・1.21.11・26.1・26.2 でも記録した（`team-wildcard.java.<版>.json`）。

| 版 | `team leave` の結果値 |
| --- | --- |
| 1.20.6・1.21.11・26.1・26.2 | 対象の数。属していない対象も数える |
| 26.3 | 実際に外した数 |

`*` の対象、`join`・`empty` の結果値、`leave` の成否は、この5つの版で同じ。変換では、26.2 以前のワールドに `teamLeaveCountsAll` を渡して対象の数を返す（[`convert/team-leave-1-21-11`](../../../scenarios/convert/team-leave-1-21-11.json)）。
