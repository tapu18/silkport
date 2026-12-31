# 変換した `.mcworld` に入るデータの大きさと件数（#1983）

2026-12-31、変換器はコミット `1d58e597`、Java 26.3、Chunker 1.22.1、BDS 1.26.71.1、Geyser の対応表は `03224e6f`。`tools/measure-output-data.ts` で、自作のワールドを 3 通りに変換して数えた。表ごとの出所と範囲は [第三者データの一覧](../../proposals/third-party-data.md) にまとめた。

| 名前 | 中身 |
| --- | --- |
| `plain` | スコアとコマンドブロック 1 個。データパックは中身がない |
| `used` | `plain` に、レシピ、ブロックタグ、エンティティタグ、ダメージ種別のタグ、進捗（`recipe_crafted`）、マクロ、表示エンティティ、火の玉の召喚、`minecraft.mined` の目的変数を足した |
| `wide` | `used` に、`execute if blocks` の行と、バニラのレシピを遮断する `filter` を足した |

## ファイルごとの大きさ

単位は bytes、展開後。`behavior_packs/je2be_init/` は `init/`、`resource_packs/` は `rp/` と略す。

| ファイル | `plain` | `used` | `wide` |
| --- | ---: | ---: | ---: |
| `.mcworld`（圧縮後） | 479,840 | 488,125 | 1,281,132 |
| 展開後の合計 | 1,805,586 | 1,858,303 | 3,036,812 |
| ファイル数 | 35 | 42 | 1,940 |
| `init/scripts/main.js` | 1,635,567 | 1,635,567 | 1,635,567 |
| `init/scripts/data.js` | 94,678 | 126,381 | 798,360 |
| `init/scripts/datapacks.js` | 10,604 | 27,346 | 29,735 |
| `init/scripts/storage.js` | 27 | 27 | 27 |
| `init/recipes/*.json` | なし | 448（1 個） | 504,362（1,899 個） |
| `init/items/recipe_lock.json` | なし | 171 | 171 |
| `init/entities/armor_stand.json` | 1,942 | 1,942 | 1,942 |
| `init/entities/fireball.json` | なし | 1,607 | 1,607 |
| `init/entities/` のほか 8 個 | 6,138 | 6,235 | 6,235 |
| `init/loot_tables/`（2 個） | 2,019 | 2,019 | 2,019 |
| `init/manifest.json` | 1,046 | 1,172 | 1,172 |
| `rp/je2be_mannequin/`（6 個） | 6,357 | 6,357 | 6,357 |
| `rp/je2be_display/`（4 個） | なし | 1,759 | 1,759 |
| `db/`（4 個） | 29,074 | 29,025 | 29,252 |
| `level.dat` | 1,834 | 1,834 | 1,834 |
| `world_behavior_packs.json`・`world_resource_packs.json` | 230 | 343 | 343 |
| 表示（`LICENSE.geyser.txt` 1,094、`NOTICE.geyser.txt` 452、`THIRD_PARTY_NOTICES.md` 6,489）を 2 か所 | 16,070 | 16,070 | 16,070 |

## 表の件数

`data.js` と `datapacks.js` の表を読み込んで数えた。「元の全体」は、変換に使った資材の件数。

| 表 | `plain` | `used` | `wide` | 元の全体 |
| --- | --- | --- | --- | --- |
| `itemIds` | 1,603 件、94,357 | 同じ | 同じ | Geyser のアイテム 1,658 件 |
| `registryTags.entity_type` | 49 タグ、10,448 | 50 タグ、10,480 | 同じ | `server.jar` の 49 タグ。`used` の残り 1 件は自作 |
| `registryTags.block` | なし | 3 タグ、1,888 | 同じ | `server.jar` の 300 タグ。入ったのは条件が名指しした `logs`・`wool` と自作の 1 件 |
| `registryTags.damage_type` | なし | 1 タグ、215 | 同じ | `server.jar` の 36 タグ |
| `blockStates` | なし | BE の ID 68 個、4,992 | 絞り込みなし。BE の ID 1,293 個、676,971 | 対応表の 35,723 状態 |
| `macroBlocks` | なし | 80 状態（`oak_stairs` だけ）、20,140 | 同じ | 同上 |
| `minedBlocks` | なし | 1 件、43 | 同じ | 同上 |
| 進捗の `crafts` | なし | `stick` の材料と結果 1 件 | 同じ | `server.jar` のレシピ 2,042 件 |
| 遮断したレシピの ID | なし | なし | 1,898 件 | `bedrock-recipe-ids.json` の 1,898 件 |

- `itemIds` とエンティティのタグは、それを使う行がない `plain` にも全体が入った
- `blockStates` は、条件が名指すブロックだけなら一部、`execute if blocks` が 1 行あると全体になった

## `commands.json` は入っていない

3 通りとも、出力のどのファイルにも `commands.json` の木はなかった。

- 名前が `commands.json`・`blocks.json`・`registries.json`・`mappings.json` のファイルはない
- 木の節の `"type":` から始まる 40 文字を `commands.json` から全部取り出すと 343 種類ある。出力には 0 種類
- 木の節に付く 4 つの印（`"executable":true`、`"children":{`、`"type":"literal"`、`"type":"argument"`）は `commands.json` に 5,451 個ある。出力には 0 個
- 空白と、文字列の中の逆斜線を除いて比べた。`db/` の `.ldb` は、圧縮を解いたブロックを調べた。同じ検査を `commands.json` 自身に掛けると、343 種類と 5,451 個が見つかる

木ではないが、文法に由来する名前は入る。

- `datapacks.js`・`data.js`：入力の命令を解析した結果が入り、各引数に型の名前（`minecraft:block_pos` など）が付く。`used` では 59 種類のうち `datapacks.js` に 14 種類、`data.js` に 3 種類
- `main.js`：引数を読むコード（`packages/core/src/command/arguments.ts`）が、59 種類の型の名前をすべて持つ

この検査で分かるのは、木が JSON の形で入っていないことまで。別の形に作り直した木は見つけられない。`tools/build-runtime-host.ts` は、文法と構文解析器のモジュール（`grammar.ts`・`parser.ts`・`macro-template.ts`）が `main.js` に入るとビルドを止める。

## BDS のエンティティ定義との一致

`packages/runtime-host/pack/entities/` の定義の `components` を、BDS のバニラのパックにある最も新しい定義と比べた。

| 定義 | このリポジトリの要素 | BDS の要素 | 値まで同じ |
| --- | ---: | ---: | ---: |
| `armor_stand` | 9 | 12 | 8 |
| `fireball`・`small_fireball`・`dragon_fireball`・`wither_skull` | 8 | 8 | 8 |
| `ender_pearl` | 7 | 7 | 7 |

`armor_stand` はどの出力にも入る。ほかは、その種類を召喚する命令があるときに入る（`used` で `fireball` だけが入った）。

## 再現

```sh
npm run setup:servers && npm run setup:mappings && npm run setup:grammars -- 26.3
npm run build:runtime-host
node tools/measure-output-data.ts <結果の JSON> [Java のワールドを残すディレクトリ]
```

`.mcworld` と `.ldb` の大きさは、ワールドを作り直すたびに数百 bytes 変わる。
