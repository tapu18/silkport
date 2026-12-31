# `pack.mcmeta` の `filter` が遮断するバニラの資源（#1719）

Java 26.3 と BDS 1.26.71.1 での実測（2026-12-31）。

- テスト：[pack-filter.servers.test.ts](../../../poc/crafting-recipes/pack-filter.servers.test.ts)（遮断の有無の 2 通りを Java で記録し、変換したワールドと素の BDS で同じ配置を動かす）
- 接続クライアント：[filter-client.ts](../../../poc/recipe-crafted/filter-client.ts)、[結果](../../../poc/recipe-crafted/results.filter.json)
- 「使い捨て」は、テストに残していない測定

## 進捗

| 事実 | 根拠 |
| --- | --- |
| Java は `minecraft` の `advancement/` を遮断すると、丸石を持っても進捗（Stone Age）の達成を知らせず、`advancement grant … minecraft:story/root` は `Unknown advancement` で失敗する。遮断しなければ達成を知らせる | テスト |
| BDS に `advancement` コマンドはない（構文エラー） | テスト |

BE の実績（Xbox）は進捗とは別のもので、ここでは測っていない。

## BE でバニラのレシピを作れなくする

同じ ID のレシピをビヘイビアーパックに入れると、バニラの定義と置き換わる。

| 事実 | 根拠 |
| --- | --- |
| 作業台のタグ（`crafting_table`）のレシピのうち、材料を機械的に選べた 1,210 種をクラフターで試した。素の BDS は 1,186 種を作り、すべての ID を置き換えると 0 種になった | 使い捨て |
| 接続クライアントが作業台と持ち物の 2×2 で作業台・棒・板材を作ると、素の BDS は受け付け、置き換えた BDS は拒否する（応答 35）。パック独自のレシピは、どちらでも作れる | 接続クライアント |
| `tags` を `deprecated` にしたレシピは、クラフターでも、かまどでも使われない。読み込みのエラーも出ない。`deprecated` は BDS のバニラのパック自身が、一部のレシピに付けている | テスト |
| かまどのレシピは `recipe_furnace` のまま置き換える。別の種類（`recipe_shapeless`）で同じ ID を書くと、元の精錬が残る | テスト、使い捨て |
| 醸造のレシピは、`tags` を変えても、別の種類で同じ ID を書いても残る。`recipe_brewing_mix` のまま、材料をだれも持たないアイテムにすると止まる | テスト、使い捨て |
| 鍛冶台の強化は `smithing_table` 以外のタグを受け付けず、`base` に装備、`addition` に `transform_materials` のタグのアイテムが要る。`template` だけをだれも持たないアイテムにすると読み込める | テスト（読み込みのエラーがないこと）、使い捨て |
| 防具の装飾（`recipe_smithing_trim`）は、`base` に防具、`addition` に正規の素材を求め、だれも持たないアイテムでは読み込めない | 使い捨て |
| 花火と、道具どうしの修理は、すべての ID を置き換えても作れる | テスト |

石切台と鍛冶台で作れなくなることは測っていない。石切台はクラフターと同じ `recipe_shapeless` の置き換えなので止まると**推定**する。鍛冶台は、読み込めることだけを確かめ、材料が手に入らないので止まると**推定**する。

`doLimitedCrafting` は使わない。`WorkBench_recipeId` のように常に解放済み（`AlwaysUnlocked`）のレシピがあり、ほかも材料を条件に解放される（BDS のレシピの定義を読んだ。動作は未確認）。ワールドのゲームルールの値も変わってしまう。

## Java の版による違い

`server.jar` の中身を 1.20.4・1.20.6・1.21・1.21.11・26.1・26.2・26.3 で数えた（使い捨て）。

- 1.20.6 までは `recipes`・`advancements`・`tags/items`、1.21（DataVersion 3953）からは `recipe`・`advancement`・`tags/item`
- 醸造のレシピ（`recipe/brewing/`）があるのは 26.3（DataVersion 5023）だけ。それより前の `filter` には、醸造を遮断する対象がない

## 変換での扱い

実装は `packages/converter/src/pack-filter.ts` と `blocked-recipes.ts`。

- 規則を、`server.jar` のバニラのファイル（ワールドの版のパスに直したもの）と、下位のデータパックのファイルに当てて分ける。正規表現は、これまでと同じく部分一致で当てる。ファイルの一覧は 26.3 のものを使う
- レシピは種類（クラフト・石切台・かまどと焚き火・鍛冶台・醸造）ごとに見る。すべて遮断していれば、BE のその種類の ID をすべて置き換える（`DP_FILTER_RECIPE`）。BE と Java で ID が違い 1 件ずつは対応しないため、一部だけの遮断は `DP_FILTER_RECIPE_PARTIAL` にする
- クラフトを遮断したワールドでは、パックのレシピがバニラの定形・不定形のレシピと材料で重なっても変換する。重なる相手が BE にもないため
- 進捗は情報 `DP_FILTER_ADVANCEMENT`、ほかの対象は要対応 `DP_FILTER` に種類を名指しする。`server.jar` がなければ推測せず `DP_FILTER` にする
- BE の ID の一覧（`bedrock-recipe-ids.json`）は `node tools/bedrock-recipe-ids.ts` が BDS から作る。ID だけで、材料や結果は含まない。テストが固定版の BDS と照合する

許諾作品のデータパックの読み取り（`collectDatapacks`、2026-12-31）では、3 本とも `DP_FILTER` が 0 件になった。巻き戻しサテライト（Sukyakura）は進捗の情報だけ、Reversi（Yurufu）と脱出10秒前（はちみつ）は進捗の情報と `DP_FILTER_RECIPE`（クラフト・石切台・かまどと焚き火・鍛冶台）になる。脱出10秒前の独自レシピ 9 個は、これまでどおりすべて変換する。ワールド全体の変換と、通して遊ぶ確認はしていない。

## 再現

```sh
npm run test:servers -- poc/crafting-recipes/pack-filter.servers.test.ts
probe_dir=$(mktemp -d)
npm install --prefix "$probe_dir" --ignore-scripts bedrock-protocol@3.62.0
NODE_PATH="$probe_dir/node_modules" node poc/recipe-crafted/filter-client.ts
```
