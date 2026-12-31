# 表示モデルのテクスチャの参照の出所（未承認の提案）

[#1799](https://github.com/tapu18/silkport/issues/1799) の比較。採否は判断 [#2076](https://github.com/tapu18/silkport/issues/2076) で決める。件数の根拠は[実測](../findings/40-表示エンティティの変形-表示設定-仮想-NBT-383/1799-texture-sources.md)。ライセンスの文面は 2026-12-31 に読んだもので、適用の解釈は未確認。

## 推奨

**PackConverter の対応表（MIT）と、変換する人の手元に取得した Java の `client.jar` のモデルを組み合わせる。**

- 引ける種類が最も多い。許諾作品 3 本では、`player_head` 以外のすべて（1 本目 32 / 33、3 本目 8 / 8）。全アイテムでは 1,535 / 1,657
- Java のモデルから形（ボタン、階段、ハーフブロックなど）と面ごとのテクスチャも読める。#874 の子 2・3 で形を手書きせずに済む見込み（推定）
- 同梱リソースパックのモデル（#1639）を読む処理が、Java のテクスチャ名から BE のパスを引く形になっている。同じ引き方に載せられる見込み（推定）

`player_head` は、どの候補でも別に作る（#1759）。

## 候補の比較

「引ける」は 1 本目 / 3 本目 / 全アイテム。2 本目は `player_head` だけなので、どの候補も 0。

| 候補 | 引ける | ライセンス | 取得の手順（`setup:converter` に足すもの） | 生成物に入るもの | 版の追従 |
| --- | --- | --- | --- | --- | --- |
| BDS の同梱ファイル | 0 / 0 / 0 | Minecraft EULA | BDS の取得（今の `setup:converter` にはない） | — | BDS の版上げと同時 |
| Geyser の対応表 | 0 / 0 / 0 | MIT（承認済み、#14） | なし | — | 今の手順 |
| BE の ID からの規則 | 21 / 3 / 503 | なし | なし | パスの文字列 | 外れを見つけるには別の資料が要る |
| `bedrock-samples` | 31 / 8 / 1,079 | Mojang の権利表示と EULA | 固定コミットの JSON 3 ファイル（約 426 KB） | 使ったモデルのパスの文字列 | BE の正式版ごとにタグが付く。固定コミットと SHA-256 を更新する |
| PackConverter だけ | 29 / 7 / 1,074 | MIT | 固定コミットの JSON 1 ファイル（約 109 KB）と LICENSE | 同上と、MIT の表示 | Java・BE の版ごとに表が更新されている。固定コミットと SHA-256 を更新する |
| **PackConverter と `client.jar`** | **32 / 8 / 1,535** | 表は MIT、`client.jar` は EULA | 上に加えて `client.jar`（26.3 で約 41 MB）。使う JSON だけを `servers/` に残す | 同上と、使ったモデルの形（座標と UV） | `client.jar` は `server.jar` と同じ版マニフェストから取れる |

どの候補も、画像はコピーしない。BE のクライアントにあるテクスチャをパスで指す。今のカタログと同じ。

## ライセンスの文面

- **`bedrock-samples`** の [LICENSE.md](https://github.com/Mojang/bedrock-samples/blob/8f675ac1018d3c170a8cc1027421275c7867ad2b/LICENSE.md)：「(c) Mojang AB. All rights reserved. By downloading the files in this repository, you agree to the Minecraft End User License Agreement and that these files are subject to its terms.」
- **PackConverter** の [LICENSE](https://github.com/GeyserMC/PackConverter/blob/1505e538ecb1c2ec061cb5651269b885261f6619/LICENSE)：「The MIT License / Copyright (c) 2019-2020 GeyserMC.」「The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.」
- **`client.jar`** の `META-INF/LICENSE`：「Use of the contents of this archive is subject to the Minecraft End-User License Agreement (EULA) and the Microsoft Services Agreement.」
- **[Minecraft EULA](https://www.minecraft.net/en-us/eula)**：「you must not distribute anything we've made unless we specifically agree to it.」

## 残る点

- PackConverter の README は「based on the Node.js module ConvertJavaTextureToBedrockApi by ozelot379」と書く。元のリポジトリは見つからず（GitHub で 404）、そのライセンスは確かめられなかった
- `client.jar` から読んだ形は、変換したワールドに座標として入る。Mojang のモデルのデータに由来するので、所有者の判断に含める
- `bedrock-samples` は、製品には使わず、開発中にパスが実在するかを確かめる資料として使う（#1203・#1906 と同じ使い方）

## 判断の後の作業

1. `setup:converter`・`setup:servers` に、固定版の PackConverter の表と `client.jar` のモデルの取得を足す。表の表示を `THIRD_PARTY_NOTICES.md` と生成物に加える
2. 手書きのカタログを、表とモデルから引く形に置き換える。立方体、ボタンの順（#874 の子 2・3）
