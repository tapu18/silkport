# 保存された落下アイテムの再配置（#1201）

Java 26.3 で保存したワールドを変換し、BDS で再配置した落下アイテムを、同じ操作を続けた Java の記録と比べた。根拠はシナリオ [`datapack/saved-dropped-items`](../../../scenarios/datapack/saved-dropped-items.json) とその記録。

## 一致したもの

| 個体 | 確かめた値 |
| --- | --- |
| `Age: -32768`・`PickupDelay: 32767`・`NoGravity` の永続配置 | 個数、`custom_data`・`custom_model_data`、名前、タグ、チーム、UUID で持つスコア、位置。`nbt=` での選択。60 tick 後も `Age` と `PickupDelay` は変わらない |
| `Motion` を持って落ちる個体 | 着地した位置（0.01 ブロックの単位）、`Owner`・`Thrower`。`Age` と `PickupDelay` は保存値から数える |
| `Motion` と `NoGravity` を持ち、壁に当たる個体 | 壁際の位置 |
| `Age: 5900` の個体 | 60 tick 後には残り、さらに 60 tick 後には消えている |
| 耐久値のある剣、旗 | `Item` |
| LOAD ストラクチャーブロックが置く構造物の個体 | `Item`・`Age`・`PickupDelay`・位置・`Motion`。構造物を 90 度回しても、Java は `Motion` を回さない |

ワールドの個体は、サーバーを再起動した後も `Age: 5900` の個体を除いて同じ値を読めた。

## 違ったもの

`Age: -32768`・`PickupDelay: 32767` の同じアイテムを同じ位置に 2 個置くと、Java では 2 体のまま残り、BE では 1 体にまとまった。2 ブロック離した同じアイテムは、BE でもまとまらなかった。#2022 で直し、今は一致する（[実測](../52-落下アイテムと接地の-NBT-セレクタ-482/2022-unmerged-items.md)）。
