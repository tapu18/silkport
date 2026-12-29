# 書見台の本を Script API で差し替える（#1863）

2026-12-29、BDS 1.26.71.1、`@minecraft/server` 2.11.0（安定版）。

書見台の `minecraft:inventory` の `container.setItem(0, 本)` で、置いてある書見台の本を、実行時に作った文の本に替えられる。構造物の素材（[#495](../50-コマンドで置く書見台-495/01-コマンドで置く書見台-495.md)）と違い、変換時に文が決まっていなくてよい。

| 見たもの | 結果 |
| --- | --- |
| 差し替えた本を Script API で読む | 題・著者・ページの文が、書いたとおり |
| BDS が保存したブロックのデータの `book.tag.pages` | 差し替えた本のページ数（2 → 8、10 → 6、1 → 50） |
| BDS を正常に止めて起動し直した後 | 差し替えた本が残る（50 ページ） |
| ブロックのデータの `hasBook` | 1 |
| ブロックのデータの `totalPages` | **変わらない。** 変換した書見台は元の本のページ数のまま、`setblock` で置いた書見台は 0 のまま |

`totalPages` は、次のどの方法でも更新されなかった（元の本 2 ページ → 8 ページ、各 1 回）。

- そのまま `setItem`
- 空にしてから `setItem`（同じ tick と、2 tick 後）
- 書見台を空気にして置き直してから `setItem`
- 差し替えた後に、構造物として保存して置き直す

## 作るときの注意

- 1 ページの上限は UTF-8 で 256 バイト（[#1012](../05-コマンドの意味の違い/1012-loot-modifiers.md)）。日本語は 85 文字まで。超えると `setContents` が例外を投げる
- `getItem(0)` で得た `ItemStack` を変数に持たずに `getItem(0)?.getComponent("minecraft:book")` と続けると、後で `contents` や `pageCount` を読むときに `InvalidItemStackError` になった。`ItemStack` を変数に残すと読める

## わからないこと

実クライアントで、`totalPages` より後ろのページまでめくれるか。擬似プレイヤーでは画面を開けないため、所有者の確認に回す（#48）。

## 根拠

比較に使ったスクリプトは、このホストの `~/.local/share/silkport/h1863/escape10/tools/` の `probe-pages.ts`（5 つの方法）と `probe-book.ts`（変換した書見台と再起動）。本を差し替える実装の照合は[許諾作品 3 本目の記録](../10-変換の通し-Java-26-3-Chunker-1-21-0-BDS-1-26-63-1/1863-permitted-works-tier3.md)。
