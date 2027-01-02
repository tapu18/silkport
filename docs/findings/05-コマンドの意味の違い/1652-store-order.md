# 1 行に複数の execute store があるときの書く順（#1652）

2027-01-03 に、公式サーバー 26.4.1・1.20.4・1.20.2 でシナリオを実行した。実行する命令は `scoreboard players set #b r 5`（結果 5、成功 1）で、store 先は同じにした。残った値が最後に書かれた値になる。

## 同じ行（26.4.1 と 1.20.2 で同じ）

| 左から並べた store | 残る値 |
| --- | --- |
| score の `result`、`success` | 1 |
| score の `success`、`result` | 5 |
| score の `result`、`success`、`result` | 5 |
| storage の `int 1`、`byte 2` | `10b` |
| storage の `byte 2`、`int 1` | `5` |
| `result`、`if score …`（成立）、`success` | 1 |
| `result … run execute store success` | 1 |
| `result`、`success` の後が `if score …`（成立）で終わる行、`function`（`return 5`） | 1 |

左の store から順に書き、右の値が残る。

## 関数の呼び出しと return run

- 関数を呼ぶ行と、呼ばれた関数の行の両方が同じ先に書くとき、残る値：
  - 呼ぶ行が `store result`、呼ばれた行が `store success` なら 1。逆なら 5
  - 26.4.1 では、`return` のない関数を呼ぶ行は書かない（#468）。1.20.2 では、呼ぶ行の store も呼ばれた行の結果を受け取り（#1666）、呼ばれた行の store より先に書く。残る値は同じになる
- `return run` の前の store は、`return run` の後ろの store より先に書く（26.4.1 と 1.20.4 で同じ。1.20.2 に `return run` はない）
  - `store result … run return run execute store success …` は 1、逆は 5。storage の `int 1` と `byte 2` は `10b`
  - `return run` を 2 つ重ねても、前から順に書く
  - 後ろの命令が失敗すると、どちらの store も 0 を書く
- `execute store result score #a r run return run <先>` を、`execute store result score #caller r run function …` で呼んだとき（26.4.1 と 1.20.4 で同じ。存在しない関数の照合は 26.4.1 だけ。`-` は書かない）：

| 先 | `#a` | `#caller` |
| --- | --- | --- |
| 空のタグの `function`、存在しない関数の `function` | 0 | - |
| `return` のない関数の `function` | - | 0 |
| `return` のない関数・`return 5`・`return 7` のタグの `function` | 5 | 5 |
| `execute if score …`（不成立）`run …` | - | 0 |
| `execute unless function #<空のタグ> run return 3` | - | - |

## ランタイム

`applyStores`（`execute-steps.ts`）とクロージャの `finish`（`closures.ts`）は、store を並んだ順に書く。`return run` の前の store は、`return run` の先の行に渡し、その行の store より先に書く（`command.ts`）。

## 根拠

- [`datapack/store-order`](../../../scenarios/datapack/store-order.json)（[26.4.1](../../../scenarios/datapack/store-order.java.json)・[1.20.2](../../../scenarios/datapack/store-order.java.1.20.2.json)）
- [`datapack/store-order-return`](../../../scenarios/datapack/store-order-return.json)（[26.4.1](../../../scenarios/datapack/store-order-return.java.json)・[1.20.4](../../../scenarios/datapack/store-order-return.java.1.20.4.json)）
- 存在しない関数：[`convert/missing-function-chain`](../../../scenarios/convert/missing-function-chain.json)（[26.4.1](../../../scenarios/convert/missing-function-chain.java.json)）の `#returned_store`・`#returned_store_caller`
- 記録とランタイムの照合：`packages/bridge/src/runtime-function-result.data.test.ts`（Node）、`packages/bridge/src/scenario/scenarios.servers.test.ts`（BDS）
