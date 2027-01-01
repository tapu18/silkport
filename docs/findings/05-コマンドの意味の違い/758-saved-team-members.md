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

- この時点では `team` コマンドが動かず、変換後の所属はゲーム中に変わらなかった。#1976 で[変えられるようにした](1976-team-membership.md)。
- 複数の Java 版での保存形式の差、同じワールドを開き直した後の所属は、この照合では確かめていない。

## 行を飛ばす仕組みを通すと team= が外れていた（#2028）

2026-12-31 に実測。何も変えない行を飛ばす仕組み（#1593、製品の既定で有効）は、選択に渡すエンティティを、読んだ属性を控える包み（`line-skips.ts` の `Followed`）に入れる。この包みに `team` がなく、1 つの tick の中で動く関数の行では、所属のあるエンティティも属さないものとして扱われた。

- `datapack/saved-dropped-items` を使い回しの検証モード（`JE2BE_VERIFY_REUSE=1`、操作を tick の中で呼ぶ）で流すと、`team=red` が Java と違い 0 になった。通常のモードは操作を tick の外で呼び、包みを通らないので一致していた
- 包みに `team` を足した後は、`datapack/saved-dropped-items` と `datapack/saved-teams` がどちらのモードでも通った
- 属性の抜けは型では見つからなかった（`RuntimeEntity.team` は省ける）。包みは `Record<keyof RuntimeEntity, unknown>` も満たすようにし、抜けると型チェックで落ちる。値の照合は `packages/runtime-host/src/line-skips.data.test.ts`
- 2027-01-01 に、`actions` の操作は環境変数がなくても tick の中で呼ぶようにした（#2081）。修正前のコード（`401c4299` の親）にこの呼び方だけを当てると、`datapack/saved-dropped-items` は検証モードなしで落ち（`#a.pin.team`・`#b.pin.team` が Java 1、BE 0）、`JE2BE_ACTIONS_IN_TICK=0`（tick の外）では通った。今は PR の CI でも見つかる
