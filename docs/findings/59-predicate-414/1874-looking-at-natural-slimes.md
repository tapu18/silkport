# `looking_at` のシナリオの揺れは、自然に湧いたスライム（#1874）

検証: 2026-12-31、Java 26.3（Carpet、検証用の平坦ワールド）。

`datapack/looking-at-touching-eyes` の Java の結果が、記録の 0 でなく 1 になることがあった。

## 実測

- シナリオは `spawn_mobs` を止めていなかった。`looking_at: {}` は種類を問わない
- 判定ごとにプレイヤー・`interaction`・モブの位置を読みながら、毎回新しいワールドで 16 回流した。始めにモブがいた回はなく、終わりには毎回 16〜59 匹のスライムがいた
- 16 回のうち 1 回、`south_in` が 1 になった。プレイヤーは (14.5, -60, 52)、向きは (-180, 0)、`interaction` は (14.5, -58.8, 48.7) で、どれも指定どおり。間の (14.37, -60, 50.04) にスライムがいた
- 湧きを止め、`up_in` の配置に `NoAI` のスライムを置いて比べた

| スライム | `#up_in` |
| --- | ---: |
| なし | 0 |
| `Size:3`、プレイヤーと `interaction` の間（z=48.4） | 1 |
| `Size:0`・`1`・`3`、`interaction` の奥（z=60） | 0 |
| `Size:3`、プレイヤーと同じ位置 | 0 |

スライムが手前にいると、隠れた `interaction` の代わりにスライムを見たことになる。

## 直し方

シナリオの `setup` の先頭で `gamerule spawn_mobs false` にする。同じく `looking_at` を使い湧きを止めていなかった `datapack/interaction-eyes`・`datapack/predicate-player-state`・`datapack/predicate-entity-fields`・`convert/interaction-eyes-1-20-5`（この版の名前は `doMobSpawning`）も同じにした。正解データは変わらない。

## 検証範囲の限界

- 報告の `#up_in` の失敗そのものは、その回のモブの位置が残っていない。同じ仕組みと推定する
- 測定は使い捨てのスクリプトで行った
