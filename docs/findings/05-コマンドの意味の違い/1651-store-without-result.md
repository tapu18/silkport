# 同じ行の先が結果を返さないときの execute store（#1651）

2027-01-03 に、公式サーバー 26.4.1・1.21.1・1.20.6・1.20.4 で同じシナリオを実行した。store 先は事前に 7 を入れ、書かれたかどうかを区別した。「書かない」は 7 のまま。`store result` と `store success` は、書くかどうかが同じだった。

`r0`・`r1` は `return 0`・`return 1`、`no` は `return` のない関数、`none` は存在しない関数、`gone` は `return run function none` だけの関数、`#empty` は関数のないタグ。

## 条件の前の store

| `execute store …` の後 | 同じ行の store |
| --- | --- |
| `if function r0 run …`、`unless function r1 run …` | 書かない |
| `if function` に `no`・`return fail` の関数・`no` と `r0` のタグ | 書かない |
| `if function none run …`、`if function gone run …` | 書かない |
| `if function #empty run …`、`unless function #empty run …` | 書かない |
| `if function r1 if score …（不成立） run …` | 書かない |
| `if score …（不成立） run …` | 書かない |
| `if score …（不成立）` で行が終わる | 0 |

## 関数の中の `return run` の前の store

「呼び出し元」は、その関数を `execute store result … run function` で呼んだ行の store。

| `execute store … run` の後 | 同じ行の store | 呼び出し元 |
| --- | --- | --- |
| `return run function no` | 書かない | 0 |
| `return run execute if score …（不成立） run return 3` | 書かない | 0 |
| `return run execute if function r0 run return 3` | 書かない | 0 |
| `return run execute as <0 体> run return 3` | 書かない | 0 |
| `return run return run` の後に、上の 1・2 行目の形 | 書かない | 0 |
| `return run execute if score …（不成立）` で行が終わる | 0 | 0 |
| `return run function none`（タグ、`return run` を 2 つ重ねた形、成立した条件の後も同じ） | 0 | 書かない |
| `return run function #empty` | 0 | 書かない |
| `return run function gone` | 書かない | 書かない |
| `return run execute if function none run return 3`、`return run execute if function #empty run return 3` | 書かない | 書かない |
| `return fail`、失敗する `return run scoreboard players get` | 0 | 0 |

- まとめると、store は「その行の命令が結果を報告したとき」だけ書く。命令まで届かない行は何も報告しない。関数の呼び出し元への失敗は、それとは別に伝わる
- どの行でも関数はそこで終わり、後ろの行は動かない
- 1.20.2 には `if function` も `return run` もない（サーバーが生成した `commands.json`）
- 1.20.6・1.21.1 の結果は 26.4.1 と同じ。1.20.4 も、呼び出し元の `store success` を除いて同じ。1.20.4 の呼び出し元の `store success` は、上の表で呼び出し元が 0 になる形のすべてで 1 になる（26.4.1 は 0）。ランタイムは 26.4.1 の方に合わせている（#2292）

## ランタイム

中核は、命令まで届かなかった行と、結果のない `return run` の結果に `unreported` を付ける。`applyStores` はその行の store を書かない。呼び出し元に結果を伝えない印（`abandoned`、#1379）は、同じ行の store には使わない。

## 機械で作った関数での確認

`npm run fuzz:functions` の seed 1・2（各 1,000 列、26.4.1）で、差の手は 1,288 → 350、1,280 → 343 に減った（同じ Java の記録を、修正の前後の中核で照合）。修正の後だけに出た差は 17 手。12 手は `schedule` の列で、最初の差で照合を止めていたため前は見えなかった。残りの 5 手は、前は誤って書いた 0 が Java の 0 と偶然一致していた。

## 根拠

- [シナリオ](../../../scenarios/datapack/store-without-result.json) と、[26.4.1 の記録](../../../scenarios/datapack/store-without-result.java.json)、版別の記録（[1.20.4](../../../scenarios/datapack/store-without-result.java.1.20.4.json)、[1.20.6](../../../scenarios/datapack/store-without-result.java.1.20.6.json)、[1.21.1](../../../scenarios/datapack/store-without-result.java.1.21.1.json)）
- 記録とランタイムの照合：`packages/bridge/src/runtime-function-result.data.test.ts`（Node）、`packages/bridge/src/scenario/scenarios.servers.test.ts` の `datapack/store-without-result`（BDS）
