# #1050 `interaction`・`marker` 以外のカスタム `data`

2026-12-30、Java 26.3・1.21.4 と BDS 1.26.71.1 で測った。版の境界（1.21.5）は [#1036 の実測](1036-entity-custom-data.md) を参照。

## Java

[convert/entity-data-types](../../../scenarios/convert/entity-data-types.json) は、文字列・long・int 配列・複合タグを持つ `data` を次の種類に付け、読み取り・マクロ・変更・再起動を記録する。

| 個体 | 種類 |
| --- | --- |
| 保存済みと召喚 | `cow`・`husk`・`villager`・`armor_stand`・`mannequin`・`minecart`・`end_crystal`・`item_frame`・`item`・`text_display`・`block_display`・`item_display` |
| 召喚だけ | `oak_boat`・`trident`・`area_effect_cloud`・`painting`、表示エンティティに乗せた `cow` |

- 26.3 では、測った全種類が同じ結果になった。`data get`、`data modify … set|append`、`data merge`、`data remove`、`execute store result entity`、`function … with entity @s data`、`nbt={data:{…}}` が使え、値は再起動後も残る（乗客の `cow` は、召喚直後の読み取りだけを測った）。
- 26.3 では、`data` を整数か空の複合タグに置き換える命令は成功を返し、その後の `data get entity … data` は失敗する。
- 落下アイテムの `Item` と絵画の `variant` を同じ関数の中で書き換えても、`data` は残る。
- 1.21.4 では `marker` だけが `data` を持つ。`pig`・`interaction`・`item`・`text_display`・`armor_stand` は、書き込みの命令が成功を返しても値が読めず、マクロは失敗し、`nbt=` にも一致しない（[convert/entity-data-1-21-4](../../../scenarios/convert/entity-data-1-21-4.json)）。`marker` は、整数に置き換えた後も `data` を読める。

## BDS との照合

上の 2 つと [datapack/entity-custom-data-java](../../../scenarios/datapack/entity-custom-data-java.json) は、BDS で 3 回流し、毎回 Java の記録と完全に一致した。

保存済みの落下アイテムは、再配置（#1201）と一緒に `data` も引き継ぐ。木別のボート（#879）は再配置そのものが未対応で、`data` も引き継がない。個体ごとに変換レポートに出る。
