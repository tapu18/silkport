# コマンドの形を変えるマクロの値（#615）

2027-01-01、Java 26.3 の正解データと、変換した製品パックを BDS 1.26.71.1 で動かした結果を比べた。根拠は `scenarios/datapack/macro-shapes.json`、同 `.java.json`、`packages/runtime-host/src/macro-native.servers.test.ts`、`packages/runtime-host/src/macro.data.test.ts`。

| 行 | 値 | Java | BE | BE のコンテンツログの理由 |
| --- | --- | --- | --- | --- |
| `$team add $(t)` | `shape_b "B"` | 動く（表示名が増える） | 関数ごと動かない | `macro value changes argument boundaries (brigadier:string): shape_b "B" (line 2)` |
| `$execute store result score … run data get storage m2:shapes $(p)` | `obj.v 2` | 動く（倍率が増え、結果は 6） | 関数ごと動かない（前の呼び出しの 3 のまま） | `macro value changes argument boundaries (minecraft:nbt_path): obj.v 2 (line 2)` |
| `$execute positioned $(p) …` | `as @s` | 動く（`positioned as` になる） | 関数ごと動かない | `macro value matches a literal and changes command shape (minecraft:vec3): as @s (line 2)` |

3 つとも、拒まれるのはその呼び出しだけで、同じ関数を形の変わらない値で呼ぶと動く。

## 扱い

3 つとも対応せず、拒否を保つ（PM の判断、2026-12-04、#615 のコメント）。

- 受け入れるには、埋めた行を読み直す文法が実行時に要る。全文法をパックへ配布しない静的な型紙の方式（#155）と合わない
- 変換時に形か引数の区切りが決まらずに拒まれる行は、配布マップ 19 本の 3,630 行のうち 13 行（0.3%）だった（2026-12-04、`6d6f92a`、`tools/macro-template-corpus.ts`）。行だけを見る集計なので、上の 3 つのように実行時の値で拒まれる呼び出しの件数は含まない

拒まれた呼び出しを作者が見つけられるよう、理由に行番号と渡された値を足した。利用者向けの説明は[互換表](../../compatibility/datapacks.md#形を変える値)にある。
