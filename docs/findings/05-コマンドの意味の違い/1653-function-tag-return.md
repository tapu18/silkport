# 関数タグが止まる所と結果（#1653）

Java 26.4.1 と BDS 1.26.71.1 で、複数の関数を持つタグの呼び方ごとに、動いた関数と結果を照合した（2027-01-03）。`l0`・`l1`・`l2`・`lf` は、記録を残してから `return 0`・`1`・`2`・`fail` する関数。`n`・`m` は `return` のない関数。

| 呼び方 | 動く関数 | 結果 |
| --- | --- | --- |
| `function #<タグ>` | 全部 | `return` した関数の結果を int で足す。2147483647 と 1 なら -2147483648 |
| `return run function #<タグ>` | 最初に `return` した関数まで | その関数の結果。`lf` なら失敗・0、`l0` なら成功・0。全部に `return` がなければ失敗・0 |
| `execute if\|unless function #<タグ>` | 最初に `return` した関数まで | その結果が 0 でない成功なら `if` が成立し、0 か失敗なら `unless` が成立する。全部に `return` がなければ `unless` が成立する |

- `return` を通らない関数は、どの呼び方でも飛ばして次へ進む
- `return run` と `function` の間に `execute positioned …` があっても、`return run return run` と重ねても同じ
- `return run execute as <2 体> run function …` は、1 体目の関数だけを動かして終わる。タグでも関数 1 個でも同じで、その関数に `return` がなくても 2 体目へ進まない

## 空のタグ

`[]` と、全部が読み込まれない `required: false` のタグは同じ結果になった。

| 形 | 結果 |
| --- | --- |
| `execute store … run function #<空>` | 失敗。store に 0 を書く |
| 関数の中の `return run function #<空>` | 関数をそこで終え、呼び出し元の store は書かない |
| `execute if\|unless function #<空> run …` | どちらも先が動かない |
| 関数の中の `return run execute unless function #<空> run return 3` | 関数をそこで終え、呼び出し元の store は書かない |

`return run function #<空>` で終わる関数がタグの 1 個目にあるとき、普通の呼び出しは次の関数へ進む。`return run` と `if|unless function` は次へ進まない。[存在しない関数](../34-コマンドブロックからランタイムを起動する仕掛けの照合-375/1379-missing-function-chain.md)と同じ。

根拠は [シナリオ](../../../scenarios/datapack/function-tag-return.json) と [Java の正解データ](../../../scenarios/datapack/function-tag-return.java.json)。BDS の照合は `packages/bridge/src/scenario/scenarios.servers.test.ts`（`datapack/function-tag-return`）、Node の照合（行の解釈とクロージャの両方）は `packages/bridge/src/function-tag-return.data.test.ts`。
