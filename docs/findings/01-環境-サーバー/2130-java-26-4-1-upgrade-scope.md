# Java 26.4.1 への版上げの量（#2130）

2027-01-01 に、main `036b751e`（固定版は Java 26.3、BDS 1.26.71.1、Chunker 1.22.1、Geyser `03224e6`）で測った。リポジトリの固定は変えず、外に置いた複製で `tools/servers.json` と `geyser-source.ts` を 26.4.1 に差し替えて動かした。

| 使ったもの | 値 |
| --- | --- |
| Java 26.4.1 | DataVersion 5141、データパックの形式 129.0、`server.jar` の SHA-1 `20079a472e74225dc17f924ae69eb7710b372f58` |
| `blocks.json` | 37,840 状態、SHA-256 `0d77188e52156b52e77e90d706071add8d1873a6f3af673f73535eca1629f2c4`（#994 にある 26.4 の値と同じ） |
| Geyser | `4d3f66faca828944622b037076e63267bfc89dca`（2026-12-30、README は Java 26.4.1 / BE 1.26.70） |
| Carpet | `26.4.1+v261219`、Fabric Loader 0.20.1 |

## Geyser の対応表

`npm run setup:mappings` の結合は通った。対応のない状態は 0。変換器が読む 4 つの表の、`03224e6` との差は次のとおり。

| 表 | 件数 | 追加 | 削除 | 行き先の変更 |
| --- | --- | ---: | ---: | ---: |
| ブロック状態 | 35,723 → 37,840 | 2,119 | 2 | 0 |
| アイテム | 1,658 → 1,686 | 28 | 0 | 0 |
| 音 | 1,970 → 2,028 | 58 | 0 | 0 |
| 粒子 | 92 → 92 | 1 | 1 | 2 |

- ブロックの追加は、新しい 25 ブロックの 2,115 状態と `jukebox` の 4 状態。`jukebox` は `playlist_mode` が付き、元の 2 状態が 4 状態に置き換わった
- 粒子は `freezing` が増え、`enchant` が消えた。`crit` は `critical_hit_emitter` から `basic_crit_particle` に、`totem_of_undying` は `totem_particle` から `totem_manual` に変わった
- `LICENSE` は同じ。`effects.json`・`item_data_components.json` など、ほかに変わったファイルは変換器が読まない

`registries.json` では、`minecraft:fluid` から `flowing_water`・`flowing_lava` が、`minecraft:particle_type` から `item_snowball` が消えた。エンティティは `frostbite`・`ice_ball`、効果は `freezing` が増えた。

## Chunker 1.22.1

26.4.1 で保存した自作のワールド（石レンガ、階段、書見台、チェスト、看板、ジュークボックス、コマンドブロック、26.4 の新しい 6 ブロック）を `-f BEDROCK_R26_70` で変換できた。終了コードは 0 で、ログは入力を `Java 26.4.0` と表示した。

出力を BDS 1.26.71.1 で開き、空気と地面を除く 34 ブロックを Java の保存データと比べた。食い違いは 0。24 個は Java の状態が 1 つに決まって一致し、10 個は BE の状態に当たる Java の状態が複数あり、その中に元の状態があった。

確かめたのはこの 34 ブロックだけで、全 37,840 状態の計測（#111 の手順）はしていない。

## 今の変換器に 26.4.1 のワールドを入れたとき

`convert:world` は拒む。黙って 26.3 として読むことはない。ディレクトリでも ZIP でも終了コード 1 で、出力もレポートも作らず、次の 1 行だけを出す。

> 変換の対象外の版です（DataVersion 5141）。対象は Java 1.20〜26.3 の安定版です（一覧は docs/command-versions.md）

`extract --summary` は続ける。終了コード 0 で集計を出し、`java.version` は `null`。固定版の `blocks.json` で代用したことを警告する。

### 固定版を変えずに版別文法だけを足したとき

複製の `tools/java-grammars.json` に 26.4.1 を 1 件足し、`setup:grammars -- 26.4.1` を実行すると、固定版と対応表が 26.3 のままでも同じワールドを変換できた（終了コード 0）。

固定版も対応表も 26.4.1 にした複製と警告を比べると、差は新しいブロックとアイテムの命令だけだった。`setblock … snow_bricks` と `give … ice_ball` が要対応（`CMD_NOT_NATIVE`・`CHAIN_UNSUPPORTED`）で残る。`summon frostbite` はどちらでも要対応になる。この出力は BDS では開いていない。

## シナリオの正解データ

固定版で記録するシナリオは 300 本。1 本に平均 31 秒かかった（2 本並列、ほかの作業と同じマシン）ため、抜き取りで測った。

| 範囲 | 版 | 本数 | 固定版の記録と同じ | 値が変わる | 実行できない |
| --- | --- | ---: | ---: | ---: | ---: |
| 2026-12-14 の canary（[実行 49369263939](https://github.com/tapu18/mc-je2be-map-converter/actions/runs/49369263939)、#994 のコメント） | 26.4 | 108 | 106 | 0 | 2 |
| canary の後に増えた 192 本のうち、版の差に関わる語（ルートテーブル、レシピ、氷など）を含む全部 | 26.4.1 | 20 | 19 | 1 | 0 |
| 192 本の残り 172 本から等間隔 | 26.4.1 | 20 | 18 | 2 | 0 |
| 測っていない | — | 152 | — | — | — |

変わり方は 3 種類。

| 種類 | シナリオ | 内容 |
| --- | --- | --- |
| データパックを読み込めない | `datapack/loot` | 関数 `probe:components` の検証が、ルートテーブルの文脈にない `tool`・`attacking_entity` をエラーにする |
| データパックを読み込めない | `datapack/predicate-location-state` | 述語の `minecraft:flowing_water` がレジストリにない |
| コマンドの結果 | `convert/macro-lines-players` | 知らないレシピを渡すマクロ関数で、`#give_unknown` が 0 から値なしに、本体の実行回数 `#ran_give` が 5 から 4 になる |
| 座標の丸め | `convert/noai-rotation-blocks`、`convert/stand-pitch-blocks` | 5 体の z が 47.380 から 47.379 になる |

- 読み込めない 2 本は 26.4.1 でも同じ失敗になった
- 値が変わる 3 本は、26.4.1 で 2 回とも同じ差になり、同じ手順の 26.3 では記録と一致した
- 正解データは記録した版の名前（`java`）を持ち、固定版と違えば照合が失敗する。値が同じシナリオも、版上げでは 300 本すべて記録し直しになる
- シナリオ以外の `*.java.json`（`packages/`・`poc/` の 75 ファイル）は流していない

## 固定版を上げた複製での単体テスト

`vitest run` は 375 ファイル中 9 ファイル、24 件とスイート 1 つが失敗した。

| 原因 | 失敗 |
| --- | --- |
| 固定値どうしの照合。`chunker-block-mappings.ts` の `measured` が 26.3 の計測のまま。系列のテスト 1 件は、版上げ先として 26.4 を直書きしている | `version-series` 15 件 |
| 26.4.1 の Java の記録がない | `lectern-books`・`loose-json`・`text-values` の各 1 件、`saved-data` のスイート |
| 固定版でなくなった 26.3 が版別文法の一覧にない | `lectern-books`・`text-values` の各 1 件（26.3 を足すと通った） |
| テストが `commands.json` を `parseCommandTree` を通さずに読む | `command-numbers` 1 件（通すと通った） |
| 新しいブロックの高さマップの計測がない（52 行） | `counted-blocks` 1 件 |
| 生成した文書・表示が古い | `compatibility-details`（4 ファイル、7 行）、`third-party-notices` の各 1 件 |
