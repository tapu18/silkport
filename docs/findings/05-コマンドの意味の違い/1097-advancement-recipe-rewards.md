# 進捗の報酬によるレシピの解放（#1097）

Java 26.3 と BDS 1.26.71.1、試験プレイヤー 2 人（P1・P2）。根拠は [converted-world.servers.test.ts](../../../poc/crafting-recipes/converted-world.servers.test.ts)（自作データパックを Java で記録し、変換したワールドの BDS と比べる）。覚えているかどうかは、後の tick の `recipe take` の結果の値で見た。

| 場面 | Java | 変換後の BE |
| --- | --- | --- |
| 関数の `advancement grant P1 only …` | P1 だけが覚える | 同じ |
| 達成済みの P1 を含む `advancement grant @a only …` | 新しく達成した P2 だけが覚える。`take` で忘れた P1 は忘れたまま | 同じ |
| 関数の `give P1 …` が `inventory_changed` を達成 | P1 だけが覚える | 同じ |
| コマンドブロックの `advancement grant P2 only …` | P2 だけが覚える | 同じ |
| `rewards.recipes` の先頭に、存在しないレシピの ID がある | 飛ばして、残りを解放する | 同じ |
| 報酬の関数が、同じ報酬で解放したレシピを `recipe take @s` する | 解放が先。`take` は 1 を返し、忘れる | 解放が先。同じ tick の変更が見えないため `take` は 0 を返し、覚えたまま残る |

最後の行は、`recipe give` と `recipe take` を同じ tick に並べたときと同じ差（[#1043](1043-recipe-conversion.md)、直す作業は #1687）。
