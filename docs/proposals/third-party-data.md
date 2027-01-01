# 生成物に入る第三者データの一覧（#142、#1983）

変換した `.mcworld` に、何が、どこから、どれだけ入るかの一覧。事実だけを書き、ライセンスや利用条件の解釈はしない。

- **今の一覧**：2026-12-31、変換器のコミット `1d58e597`（#1983）。大きさと件数の根拠は [実測](../findings/10-変換の通し-Java-26-3-Chunker-1-21-0-BDS-1-26-63-1/1983-output-data.md)
- **所有者の判断**（#107）：生成物の再配布は許容する（2026-11-22）。Java の `commands.json` は生成物に入れない（2026-11-25）。`blocks.json` と Geyser の対応表は PM が扱う
- **`commands.json` を入れない判断は、今の出力でも守られている**（実測）。木は 3 通りの出力のどこにもない。解析した命令に付く引数の型の名前は入る
- 最初の調査（2026-11-22、#142）は [下](#2026-11-22-の調査履歴) に残す

## 表の全体が入るもの

入力が使う分に絞られず、元の表がまとまって入る箇所。大きさは bytes。

| 入るもの | 出所 | 入る条件 | 大きさ | 確度 |
| --- | --- | --- | ---: | --- |
| エンティティの種類のタグ（`datapacks.js` の `registryTags.entity_type`） | Mojang の `server.jar` のタグ 49 件と `registries.json` | 中身のないデータパックだけでも入る | 10,448 | 実測 |
| アイテムの ID の対応（`data.js` の `itemIds`） | Geyser の対応表 1,658 件のうち、一意に決まる 1,603 件 | いつも | 94,357 | 実測 |
| ブロックの対応の逆引き（`data.js` の `blockStates`） | Geyser の対応表。ブロックの状態は Mojang の `blocks.json`、一部は Chunker の出力の実測で補正 | `execute if blocks` の行があるとき。ほかに、条件のブロックをマクロの穴で決める行など（未確認、コードを読んだだけ） | 676,971 | 実測 |
| 遮断したバニラのレシピの ID（`recipes/*.json`） | BDS のレシピの ID 1,898 件（`bedrock-recipe-ids.json`）。材料と結果は含まない | `filter` がバニラのレシピを種類ごと遮断するとき。遮断した種類の全件 | 503,914 | 実測 |
| 投射物の定義（`entities/fireball.json` など 5 種） | BDS の定義。`components` の値が全部同じ | その種類を召喚する命令があるとき、その種類だけ | 1,487〜2,208 | 一致は 5 種とも実測。入る条件は `fireball` だけ実測、ほかは未確認 |
| 防具立ての定義（`entities/armor_stand.json`） | BDS の定義を変えたもの。要素 9 個のうち 8 個が最新の定義と同じ | いつも | 1,942 | 実測 |

## 入力が使う分だけ入るもの

| 入るもの | 出所 | 範囲 | 確度 |
| --- | --- | --- | --- |
| ブロックのタグ（`registryTags.block`） | `server.jar` と入力のデータパック | 条件が名指すタグ | 実測 |
| ダメージ種別のタグ（`registryTags.damage_type`） | 同上 | 命令と進捗が名指すタグ | 実測 |
| 進捗 `recipe_crafted` の材料と結果（`crafts`） | `server.jar` のレシピとアイテムタグ、入力のレシピ | 進捗が名指すレシピ。材料のタグはアイテムに展開する | 実測 |
| `recipeResults` | 入力のレシピと、それと見分けるための `server.jar` のレシピ | 結果に component を持つレシピがあるとき、材料が似たもの | 未確認 |
| `blockStates`（上の条件に当たらないとき） | Geyser の対応表 | 条件が名指すブロックと、同じ BE の ID になるブロック | 実測 |
| `macroBlocks` | Geyser の対応表と、`blocks.json` の既定の状態 | マクロの行に固定で書かれたブロック。1 種類の全状態 | 実測 |
| `minedBlocks` | Geyser の対応表 | `minecraft.mined` の目的変数が数えるブロック | 実測 |
| `rememberedBlocks`・`movingBlocks` | 入力の地形と、Geyser の対応表 | 条件が向きやピストンの動きを調べるブロック | 未確認 |
| 書き換えた命令・レシピ・ワールドの中の ID | Geyser の対応表 | 入力の命令とレシピに出るもの | 未確認 |
| 解析した命令（`datapacks.js`、`data.js` の `chains`） | 入力の命令。引数の名前と型の名前は `commands.json` | 入力の命令の行 | 実測 |
| 地形（`db/`・`level.dat`） | 入力のワールドを Chunker が変換したもの | 入力のワールド | 実測（大きさだけ） |

## 入力のワールドだけから作るもの

`data.js` の `objectives`、`entities`、`nativeCommands`、`lecternIds`、`signClicks`、`signTexts`、`containerLocks`、`savedLoot`、`loadBlocks`、`structureTemplates`、`templateContents`、`recipes`、`savedForceload`、`bossbars`、`teamMembers`、`maxBlockModifications`、`netherPortalsClosed`、`dispensers`、`fallingBlocks`、`itemModels`、`packTexts`、`storage.js`、`structures/`。値の中の ID は対応表で BE のものに直すことがある。`itemModels` と `packTexts` は、入力のワールドに同梱されたリソースパックのモデルと、フォント・言語ファイルを使う。

出所は、コードを読んで分けた（未確認）。今回の入力で中身が入ったのは `objectives`、`entities`、`recipes`、`savedForceload` だけ。

## このリポジトリから入るもの

| 入るもの | 大きさ | 補足 |
| --- | ---: | --- |
| `scripts/main.js` | 1,635,567 | どの出力でも同じ。コードの中に、Java と BE の ID の一覧を手で書いた表がある（バイオーム、ダメージ種別、ポーション、旗の模様、引数の型の名前など） |
| Java の版の違い（`itemListArrays`・`bundlesListOne`・`lowInteractionEyes`・`singleBoatType`・`locksByName`・`oldEyeHeights`・`potionRules`・`windBurstRules`・`signRules`） | 小さい | Java で測った規則。入力の版で選ぶ |
| `displayModels` と `rp/je2be_display/` | 1,898 | 表示エンティティのモデル。テクスチャは画像を入れず、BE の組み込みのパスを指す。入力のリソースパックを使うときは、その画像が入る（未確認） |
| `rp/je2be_mannequin/` | 6,357 | マネキンの形・姿勢と 282 bytes の画像。画像は自作（[下](#マネキンの画像の出所)） |
| 代わりのエンティティ、旗のルートテーブル、`recipe_lock.json` | 8,425 | |
| 表示（Geyser の LICENSE と NOTICE、`THIRD_PARTY_NOTICES.md`） | 8,035 | ワールドの直下と初期化パックに 1 組ずつ |

表示の大きさは `1d58e597` の時点の値。その後、`THIRD_PARTY_NOTICES.md` に `server.jar` と BDS から入るもの（上の 2 つの表）の出所を足した（#2131）。上の表に出所を足したら、表示にも足す。表示が挙げるファイルがあることは `tools/third-party-notices.test.ts` が確かめる。

### マネキンの画像の出所

`packages/converter/assets/mannequin/textures/entity/je2be_mannequin.png` は、#1053 の worker がコードで描いた自作の画像（#2131 で確認）。Mojang の画像は読み込んでいない。

- **作り方**：透明な 64×64 の画素に、8 色の矩形を 22 回塗る。`40b2667a` を作った worker の作業ログ（`1053-1797283330631.log`、git 管理外）に、画像を書き出した Python のスクリプトが残っていた。「Original 64 x 64 skin, with navy clothing, a teal coat and a copper clasp」と書かれ、読み込む画像はない
- **再現**：同じ矩形の一覧を [`tools/mannequin-texture.ts`](../../tools/mannequin-texture.ts) に移した。`tools/mannequin-texture.test.ts` が、同梱の画像の全画素と一致することを確かめる
- **Minecraft と共通する点**：頭・胴・腕・脚を画像のどこに置くかは、プレイヤーのスキンと同じ 64×64 の配置（未確認、形の定義の UV を読んだだけ）

## 2026-11-22 の調査（履歴）

以下は #142 の時点の記録。出力は 37,108 bytes で、今の出力とは合わない。M2 の予定と選択肢も当時のもの。

2026-11-22。これは #107 の所有者判断のための調査・未承認の提案であり、ライセンスや利用条件の解釈、再配布の可否はすべて**未確認**。ファイルを変換・抽出したことだけで権利上の扱いが変わるとは判断しない。#95 の受け渡しも未決定。

条件の原文は [Minecraft EULA](https://www.minecraft.net/en-us/eula)、[Minecraft Usage Guidelines](https://www.minecraft.net/en-us/usage-guidelines)、[Geyser mappings LICENSE](https://github.com/GeyserMC/mappings/blob/e9271c00413bc75d0df5b3c4f1d9ca9c9764d4c7/LICENSE) と [README の権利留保](https://github.com/GeyserMC/mappings/blob/e9271c00413bc75d0df5b3c4f1d9ca9c9764d4c7/README.md)、[Chunker LICENSE](https://github.com/HiveGamesOSS/Chunker/blob/50aaf6d82e8b68929279161b790d95fdddfe0a40/LICENSE)。Geyser の MIT は Mojang 等の素材を再許諾しない旨の留保があり、MIT 表示だけでその素材の扱いは決まらない。原文の適用・解釈は所有者が判断する。

### 調査の範囲

`npm ci`, `setup:servers`, `setup:mappings`, `build:pack` 後、`packages/bridge/src/convert-cli.servers.test.ts` で Java 26.3 の新規ワールドにスコアとコマンドブロックを置き、CLI でディレクトリと `.mcworld` を生成して BDS 1.26.63.1 に読み込む。入力はテスト用で配布マップではない。固定資材は `tools/servers.json` と `packages/converter/src/geyser-source.ts`。以下のサイズは bytes、圧縮前、固定版での測定でありワールドや版で変わる。コード読解に基づく出力経路は未確認とし、検査できたファイルの存在・サイズと区別する。内容の一致検索だけでは派生情報の不在は証明できない。

| データ・出所 | 現行の用途と出力 | サイズ・条件の所在 |
| --- | --- | --- |
| Mojang Java サーバーの reports `commands.json` | 文法解析に変換時使用。元ファイルは出力にコピーしない（コード読解、未確認）。解析結果に基づく変換コマンドはワールドに入る | 583,592。上記 EULA・ガイドライン |
| 同 `blocks.json` | 既定ブロック状態の補完に変換時使用。元ファイルはコピーしない（コード読解、未確認）。選択された状態は出力に反映され得る | 7,330,564。同上 |
| Geyser mappings 固定 revision `e9271c00413bc75d0df5b3c4f1d9ca9c9764d4c7` と Mojang の blocks report から作る `mappings.json` | 変換時に ID・状態等を引く。表全体はコピーしない（コード読解、未確認）。選択した変換結果はコマンドやエンティティに反映され得る | 10,357,025。Geyser LICENSE・README と Mojang 条件 |
| Geyser の LICENSE と出典 NOTICE | ワールド直下と `behavior_packs/je2be_init/` に各1組 | LICENSE 1,094、NOTICE 452、各2部。上記 Geyser 原文 |
| 入力ワールドとその作者のデータ | Chunker による地形・状態の変換やスコア等の復元結果が出力に入る。入力ごとに権利者・条件が異なる | サイズは入力依存。各配布元の条件を確認。テスト入力は自作 |
| Chunker 1.21.0 のコード・内蔵変換情報 | 変換時に CLI を実行。JAR 自体は出力にコピーしない（コード読解、未確認）。生成した地形には変換結果が入る | JAR 31,883,497。上記 Chunker LICENSE、素材の権利は別途未確認 |

実生成した `.mcworld` は 37,108 bytes、展開後 12 ファイル計 55,207 bytes。`unzip -l` で `commands.json`・`blocks.json`・`mappings.json` はファイル名として存在せず、初期化パックは manifest 688、`scripts/main.js` 5,353、LICENSE 1,094、NOTICE 452 bytes（計 7,587）。ワールド DB は 44,191 bytes（4 ファイル）、`level.dat` は 1,768 bytes。この一覧は入力依存であり、DB や生成スクリプトの中に表の一部に由来する値がないという証明ではない。アーカイブと入力は公開せず、再現には上記テストで `JE2BE_ACCEPTANCE_ARTIFACTS` を空の一時ディレクトリに指定する。

### M2 の予定と比較

`docs/design.md` 5.2 の案はゲーム内マクロの解析に `commands.json` をパックへ同梱する。現行 CLI の出力ではなく予定である。#141 の [PoC](../../poc/runtime-load/README.md) は文法 583,592 bytes と派生 Geyser 表 10,357,025 bytes を文字列化して含むパックを生成し、圧縮前合計 12,624,623 bytes と測定した。これは実験用で製品の確定仕様ではなく、全対応やマクロ実行を検証していない。文法以外にも対応表とそこに由来するデータの扱いを判断する必要がある。

| 選択肢 | 利点・制約と #95 への影響（推定） |
| --- | --- |
| 原文法・対応表を同梱 | 全文法を使えるが配布物が大きく、権利判断が必要。#95 は文法版と表をパックへ渡す |
| 必要部分を独自形式に変換 | 対象を絞れば小型化の余地があるが、元データの派生物である可能性は残る。#141 の全文法再構成版は合計 12,210,907 bytes。必要範囲の決定・版管理・網羅性検証が必要。#95 は版付き形式の生成と読み込みを契約にする |
| 利用者環境で公式サーバーから生成 | 開発者が元データを同梱せずに済む可能性。生成物をワールドと共に他者へ渡すならその配布の判断は別途必要。JE の版、取得・生成、EULA 同意、オフラインと BE のみの利用者への導入負担がある。#95 は生成資材の入力・欠落時エラー・版を扱う |
| 独立に作成した限定文法・対応 | 元表を直接同梱しない経路の候補だが独立性、仕様情報の由来、網羅性と権利は未確認。#141 の手書き1命令・石1件の例は合計 50,929 bytes で実用品の見積もりではない。#95 は対応範囲・版・非対応の診断を渡す |

推奨は、#95 で通常関数を変換時に版付き IR にし、実行時パーサが必要なマクロだけを限定する #141 の案を基礎に、利用者環境での資材生成と独立文法の実現性を比較検証すること。これだけではマクロを解決せず、生成物を配布する場合の判断も回避できない。元データと変換物の扱い、利用者間でワールドを渡す範囲、対応表の由来について #107 の所有者判断を得てから #95 の契約を確定する。
