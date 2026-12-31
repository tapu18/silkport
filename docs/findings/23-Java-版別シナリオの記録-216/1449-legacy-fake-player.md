# 作品の版の偽プレイヤーで、所持品の判定とボタンを記録する（#1449）

2026-12-31、Java 1.20.4（Fabric Loader 0.20.1、1.20.3 用の Carpet 1.4.128）と固定版（Java 26.3・BDS 1.26.71.1）で実測した。根拠はシナリオ [convert/legacy-player-key](../../../scenarios/convert/legacy-player-key.json)（[記録](../../../scenarios/convert/legacy-player-key.java.json)）。

偽プレイヤーが床の石のボタンを右クリックすると、下のコマンドブロックの関数が `@a[nbt={Inventory:[{id:"minecraft:stick",tag:{t3_key:1b}}]}]` で鍵を調べる。

| 操作 | 鍵の判定 | 扉の印のブロック |
| --- | --- | --- |
| `tag` のない棒だけを持って押す | 0（棒そのものは 1） | 空気のまま |
| 関数の `give @a stick{t3_key:1b} 2` の後に押す | 1（別の値 `t3_key:2b` は 0） | `gold_block` |

- 押した回数は 2、所持品の棒は合計 3 本だった
- このワールドを書き直しなしで変換した BDS の結果も、スコア・所持品の数・ブロックのすべてで一致した
