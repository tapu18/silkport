# `positioned over` の 4 種の高さ（#2051）

Java 26.3 と BDS 1.26.71.1（2027-01-01）。

## Java がどのブロックを数えるか

`blocks.json` の全 1,286 種・35,723 状態を 1 つずつ空中に置き、4 種の高さがそのブロックのすぐ上になるかを測った（[`poc/heightmaps`](../../../poc/heightmaps/)、[結果](../../../poc/heightmaps/results.java.json)）。

| 数える高さ | ブロック |
| --- | --- |
| 4 種すべて | 石・ハーフブロック・感圧板など 986 種。水に沈んだ葉 |
| `ocean_floor` 以外 | 水、溶岩、気泡の柱、コンブ、海草と、下の行のブロックのうち水に沈んだもの |
| `motion_blocking_no_leaves` 以外 | 水に沈んでいない葉 14 種 |
| `world_surface` だけ | 花、松明、カーペット、雪の層、看板、光源、クモの巣、ボタン、レールなど 276 種 |
| なし | `air`・`cave_air`・`void_air` |

- 結果を変える状態は `waterlogged` だけだった。雪の層は 8 段でも `world_surface` だけに数える
- `ocean_floor` に数えないブロックは、`spreadplayers` が足場にしない 283 種（[#1941](../05-コマンドの意味の違い/1941-spreadplayers.md)）と同じ
- 高さはブロックの Y + 1。ハーフブロックやカーペットの厚みは見ない
- 何もない列は、ディメンションの一番下（オーバーワールドで -64）になる
- 読み込まれていない列では、その枝が失敗する

## BE での読み取り

`getTopmostBlock` は草・水・葉などを飛ばすので、それだけでは 4 種を区別できない。ランタイムは、`getTopmostBlock` が返す高さより上にある空気以外のブロックを上から順に調べ、なければその下へ続ける（`packages/runtime-host/src/heightmap.ts`）。

どの種類に数えるかは Bedrock の ID と `isWaterlogged` で決める。対応表のすべての状態で Java の結果と合い、区別できない種類は残らなかった（`packages/runtime-host/src/counted-blocks.data.test.ts`）。

変換後の動作は、次のシナリオで Java の記録と一致した。

- [`datapack/heightmaps`](../../../scenarios/datapack/heightmaps.json)：石、葉、水、水に沈んだハーフブロックと葉、花、松明、カーペット、雪、看板、光源、クモの巣、感圧板、地面だけの列、何もない列、間が空いた列、同じ tick に置いた・消したブロック、読み込まれていない列
- [`convert/heightmap-chain`](../../../scenarios/convert/heightmap-chain.json)：コマンドブロックのチェーン。ランタイムで動く
- [`datapack/execute-extra`](../../../scenarios/datapack/execute-extra.json)：石・水・葉を積んだ列での位置と向き

読み込まれている範囲は Java と BE で違うことがあり、BE で読み込まれていない列では失敗する。
