# 1.20.4 以降が読む JSON の値の型（#1709）

2026-12-27、公式サーバー 1.20.4〜26.3 の対象の 18 版に、[#1682](1682-loose-json-values.md) と同じ形の自作パックを入れて実測した。結果は 1.20.4、1.20.5〜26.1、26.2、26.3 の 4 つに分かれた。

- 根拠: [`versioned-grammar-loose-json-later.servers.test.ts`](../../../packages/bridge/src/versioned-grammar-loose-json-later.servers.test.ts)、入力 [`later.ts`](../../../packages/bridge/src/loose-json/later.ts)、記録 [`java-later.json`](../../../packages/bridge/src/loose-json/java-later.json)
- 変換器との照合: [`loose-json.data.test.ts`](../../../packages/bridge/src/loose-json.data.test.ts)

## 数値と文字列の真偽値

| 形 | 1.20.4 | 1.20.5〜26.1 | 26.2・26.3 |
| --- | --- | --- | --- |
| `set_count`・`set_enchantments`・`set_damage` の `add` が `1`・`2` | `true` | **`false`** | 読み込まない |
| 同じく `0`・`0.5` | `false` | `false` | 読み込まない |
| 同じく文字列（`"true"` など） | `false` | `false` | 読み込まない |
| predicate の `flags` の `1`・`2` | `true` | 読み込まない | 読み込まない |
| 同じく `0`・`0.5` | `false` | 読み込まない | 読み込まない |

1.20.4 の結果は、`1`・`0` については 1.20.2・1.20.3 と同じ。`2`・`0.5` は 1.20.2・1.20.3 では測っていない。

`set_lore` の `replace` は 1.20.4 まで `add` と同じ。1.20.5 からは `mode` のない `set_lore` になり、`replace` の値によらず読み込まない。

## predicate の状態の範囲と `type_specific`

| 形 | 1.20.4〜26.3 |
| --- | --- |
| 文字列の範囲（`{"min": "5", "max": "7"}`、片方だけも） | 整数の範囲で比べる |
| その状態にない値（`moisture` の `"max": "9"`） | 一致しない |
| `{}` | 条件なし |
| 数値の範囲（`{"min": 5}`）、数値・真偽値の `state` | 読み込まない |

`type_specific: null` は 1.20.4〜26.1 で条件なし。26.2 からは `minecraft:type_specific/player` のように種類ごとの欄に分かれ、`type_specific` のある predicate を読み込まない。新しい欄の `null` も読み込まない。

## 読めないファイルがあるとき

26.2 までは、そのファイルだけを飛ばして起動した。26.3 は、読めないルートテーブルか predicate が 1 つでもあると起動せず、ログに読めないファイルをすべて挙げた。
26.3 では、スコアの範囲の文字列（`"3"`）が数値プロバイダーの名前（`minecraft:3`）として読まれ、その定義がないとやはり起動しなかった。
