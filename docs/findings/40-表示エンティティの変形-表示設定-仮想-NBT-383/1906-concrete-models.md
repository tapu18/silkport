# #1906 コンクリート 16 色の表示モデル

## テクスチャの名前

Mojang の公式サンプル `bedrock-samples`（main の `8f675ac1018d3c170a8cc1027421275c7867ad2b`、`version.json` の最新は 1.26.70.3、2026-12-30 に取得）で確かめた。

- `resource_pack/textures/terrain_texture.json` の `<色>_concrete` は、16 色とも `textures/blocks/concrete_<色>` を指す。色の綴りが Java と違うのは薄灰だけで、`light_gray_concrete` は `textures/blocks/concrete_silver`
- その 16 個のパスの `.png` は、すべて同じリポジトリの `resource_pack/` にある
- BDS 1.26.71.1 の同梱ファイルでは決められない。`resource_packs/vanilla_1.20.10/blocks.json` に `light_gray_concrete` などの短い名前はあるが、短い名前からパスを引く `terrain_texture.json` は入っていない

カタログには、確かめた 16 個のパスだけを書いた。公式サンプルのファイルは、リポジトリにも生成物にも入れていない。

## BDS での確認

根拠は `packages/bridge/src/display-model.servers.test.ts`（Java 26.3、BDS 1.26.71.1、Beta APIs なし）。

- 0.5×0.5×0.125 倍で保存した 16 色の `item_display` を変換すると、`je2be:display_model` がすべて 0 より大きくなった。番号の指すテクスチャは上の対応どおりで、ジオメトリは 8×8×2 の直方体だった
- BDS を再起動しても、番号と NBT は変わらなかった
- 再起動の前後とも、BDS のログにコンテンツエラーは 0 件だった

このテストはテクスチャの解決と描画を観測していない。クライアントでの見え方は確かめていない（#48）。

## 許諾作品での確認

「脱出10秒前」（はちみつ作）を変換すると、コンクリートの「モデルは生成対象外」は 0 件になった。`je2be_display` には、灰 3 つ（大きさ・位置の違い）と薄灰・黄緑・赤 1 つずつのモデルが入った。

「モデルは生成対象外」で残る種類は、作業台の `block_display` だけ。この個体は `left_rotation` で X 軸まわりに約 -90 度（-1.575 rad）回してあり、生成モデルは回転を反映しない。
