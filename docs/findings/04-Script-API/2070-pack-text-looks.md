# 独自フォントの絵と言語ファイルの見比べ用ワールドを BDS で流した結果（#2070）

BDS 1.26.71.1 で 2027-01-01 に測った（3 回とも同じ）。**実クライアントでの見え方は測っていない。** 所有者の見比べ（#2071）で確かめる。

- 升が 16・32・64・128 ピクセルの `font/glyph_E2.png`〜`glyph_E5.png`（一辺 256〜2048）と、`:` を含むキー・`%s`・`%1$s`・`\n` を含む `.lang` を入れたワールドは、コンテンツエラー 0 件で読み込まれる。BDS は中身を検査しないので（[#1760](../11-コマンドの書き換え-Java-26-3-BDS-1-26-63-1/1760-pack-text.md)）、正しく見える根拠にはならない
- アドベンチャーモードの擬似プレイヤーが `interactWithBlock` で石のボタンを押すと、`buttonPush` が届き、`source` は押したプレイヤーになる
- その `source` の `runCommand` で流した `titleraw @s`（`title` と `actionbar`、28 種類）は、すべて成功件数 1

根拠：[pack-text-looks.servers.test.ts](../../../poc/pack-text-looks/pack-text-looks.servers.test.ts)。並べ方は [README](../../../poc/pack-text-looks/README.md)。
