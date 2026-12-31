# 同梱リソースパックのフォントと言語ファイルで描く文字（#1760）

対象: BDS 1.26.71.1、許諾作品 3 本（[許諾台帳](../../world-permissions.md)）。2026-12-31。
根拠: [`poc/pack-text`](../../../poc/pack-text/)。素材はすべて自作。案の比較は[提案](../../proposals/pack-text.md)にある。実クライアントの見た目は確かめていない（#2071）。

## 使用状況

[`survey.ts`](../../../poc/pack-text/survey.ts) で、ワールドの版で有効になる関数を数えた。

| 作品 | 同梱パック | 関数の行 | `font` か `translate` を含む行 |
| --- | --- | ---: | ---: |
| 巻き戻しサテライト ver1.4（作者 Sukyakura） | なし | 10,081 | 0 |
| リバーシ（Reversi v1.1.0、作者 Yurufu、MIT） | あり | 1,720 | 24 |
| 脱出10秒前 v1.0（作者 はちみつ、CC0） | なし | 892 | 0 |

`extract` の出力（コマンドブロック、保存済みのエンティティ・storage など）も調べた。`font`・`translate` があったのはリバーシだけだった。

リバーシの内訳。

| 項目 | 数 |
| --- | --- |
| 行の種類 | `title … title` 8、`title … actionbar` 6、`tellraw` 3、storage に入れる `data modify` 7 |
| `translate` の使用 | 83 回（21 種類）。うち位置合わせ 80 回、そのうち負の幅 51 回 |
| フォント `reversi` | `bitmap` 38（1 文字ずつ）、`space` 1（1,025 文字、幅 −512〜512） |
| `bitmap` の高さ | 9〜48。全画面の背景だけ 256 |
| 言語 | `en_us` 1,043 キー、`ja_jp` 18 キー。位置合わせのキーは `en_us` だけにある |
| シェーダー | `rendertype_text` を置き換え、文字の色の値で表示位置をずらす |

ほかに、進捗の題名と説明が 14 個のキーを使う。

## BDS が検査する範囲

[`pack-text.servers.test.ts`](../../../poc/pack-text/pack-text.servers.test.ts)、[結果](../../../poc/pack-text/results.json)。3 回連続で同じ結果。

| リソースパック | BDS のエラー・警告 |
| --- | --- |
| `font/glyph_E2.png`（256×256）、`glyph_E3.png`（2048×2048）、`texts/` の 2 言語 | 0 件 |
| `glyph_E2.png` の中身が画像でない | 0 件 |
| `glyph_E2.png` が 200×100 | 0 件 |
| `.lang` に `=` のない行 | 0 件 |
| `languages.json` が JSON でない | 0 件 |
| `manifest.json` が JSON でない | パックが見つからない警告 |

**BDS のエラー 0 件は、画像と言語ファイルが正しい根拠にならない。** 変換器の出力は、ファイルを読み戻して確かめる必要がある。

## クライアントに届く文字列

Beta APIs の擬似プレイヤーではなく、接続クライアント（bedrock-protocol 3.62.0）で `set_title` のパケットを 1 回記録した（[結果](../../../poc/pack-text/results.client.json)）。

- `translate` はキーと引数のまま届く。パックにあるキーも、ないキーも同じ。文にするのはクライアントで、サーバーの成功件数（1）からは、キーがあるかわからない
- `score` は値の文字列になって届く
- 私用領域の文字（U+E200、U+E3FF）と連続した空白は、そのまま届く
- パックはクライアントに 1 つ提示された

CI では流さない。再現する手順。

```sh
probe_dir=$(mktemp -d)
npm install --prefix "$probe_dir" --ignore-scripts bedrock-protocol@3.62.0
NODE_PATH="$probe_dir/node_modules" node poc/pack-text/client.ts
```

## 今の変換が出す文字列

リバーシの結果の画面の行を、終局の関数が storage に書く初期値で解決し、`toRawText` に通した（使い捨てのスクリプトで 1 回）。

- `actionbar` は 31 部品になり、キーの名前 16 個と文字を合わせて 483 文字。`yrf_system:space_56` のようなキー、位置合わせの漢字（`臿`）、絵に割り当てた漢字（`緑`）が並ぶ
- 全画面の背景は `背` の 1 文字になる
- 位置を表す 16 進の色（`#1818xx`、`#180000`）は、近い書式コードの `§1`・`§0` になる
