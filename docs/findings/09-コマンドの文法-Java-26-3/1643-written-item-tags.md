# コマンドに書くアイテムの旧形式の `tag`（#1643）

Java 1.20.4・1.20.5・26.3 と BDS 1.26.71.1 で 2026-12-27 に測った。`summon` の `Item` は [#1606](1606-summoned-item-tags.md)。

## アイテムの引数を Java 1.20.5 が直す形

1.20.4 で `item replace block … with <アイテム>` により容器へ入れたアイテムを、そのワールドを 1.20.5 で開いて読んだ。変換器が直した引数を同じ 1.20.5 で実行した結果と、[#1606 の 2 点](1606-summoned-item-tags.md#java-1205-が直す形)（空のリスト、属性を隠す `HideFlags`）を除いて一致する（[versioned-grammar-item-tags.servers.test.ts](../../../packages/bridge/src/versioned-grammar-item-tags.servers.test.ts)、18 件）。

## `give`

1.20.4 のサーバーに入れる試験プレイヤーがないため、同じ引数で 1.20.4 の容器に入れたアイテムを Java 26.3 で開いた結果を正解にした。BE は、`give` の関数を変換したワールドで擬似プレイヤーに渡した（[given-item-tags.servers.test.ts](../../../packages/runtime-host/src/given-item-tags.servers.test.ts)）。

- つるはし・ブロック・署名済みの本・エンチャント本の 4 件で、名前・説明・損傷値・壊れない・壊せるブロック・置けるブロック・エンチャント・ページが一致した。
- `RepairCost` を含む `give` は渡らず、変換レポートの `CMD_VERSION_UPGRADE` にキーの名前が出る。

## `data`・`setblock`・`item replace`

シナリオ [`convert/legacy-written-items`](../../../scenarios/convert/legacy-written-items.json)（28 項目）で、落下アイテム・額縁・チェストへの書き込みの成否と、書いた後の独自のキー・個数が Java 1.20.4 の記録と一致した。

- `Damage` のない `tag` を持つつるはしを落下アイテムに書くと、同じ値をもう一度書いても、両エディションで「変更あり」になる。
- `merge value {tag:{Damage:0}}` で損傷を 0 にしたつるはしに同じ行をもう一度実行すると、Java 1.20.4 は「変更なし」で失敗し、BE は「変更あり」で成功する（シナリオには入れていない）。損傷が 0 でない値では一致する。
