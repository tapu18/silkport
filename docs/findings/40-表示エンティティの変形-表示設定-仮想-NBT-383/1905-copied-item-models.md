# #1905 storage などから写すアイテム・ブロックの表示モデル

根拠は `scenarios/datapack/display-item-sources`（Java 26.3 の記録と BDS の照合）と `packages/bridge/src/display-model.servers.test.ts`（Chunker 1.22.1、BDS 1.26.71.1、Beta APIs なし。2026-12-30）。

- 空で保存した `item_display`（0.5 倍）に、storage のリストから乱数とマクロで選んだアイテムを `data modify entity … item set from storage …` で写すと、`je2be:display_model` が、選んだアイテムのテクスチャで 8×8 の大きさのモデルの番号になった。`item set value {}` で空にすると 0 になった（6 回の繰り返し）
- `from storage` の先にない要素を写しても、表示の `item` は変わらなかった。`count` のないアイテムは、表示に入ると `count: 1` を持った。Java と一致した
- marker の `data` と、ほかの `item_display` の `item` を写し元にした結果も Java と一致した

許諾作品 3 本目を変換すると、`je2be_display` に `iron_ingot`・`diamond`・`stick` のモデルが、見本の個体と同じ 0.5 倍の大きさを含めて入った。

クライアントでの見え方は確かめていない（#48）。
