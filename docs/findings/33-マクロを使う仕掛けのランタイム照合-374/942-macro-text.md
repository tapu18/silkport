# マクロ行の `tellraw`・`title`（#942）

値が文の中に入る `$tellraw`・`$title` は、値を入れて具体化した文を、ランタイムが末尾命令として BE に委譲する。Java 26.3 のクライアントが受信した成分と、BDS で委譲した rawtext・successCount が一致した（書き換え自体は #840 で入った）。

| 形 | 例 |
| --- | --- |
| 文字列だけの文、`text` の値 | `$tellraw @a "$(v)"`、`$tellraw @a {"text":"$(v)"}` |
| `§` や非 ASCII 文字を含む値、文の構文が読むエスケープを含む値 | 値 `あ's 100% §bx`、値 `say \"hi\"` |
| 色の値、成分を丸ごと入れる値、数値の値 | `"color":"$(color)"`、`["<",$(part),">"]` |
| `score` の保持者、`translate` の `with`、`nbt` のパス | `{"score":{"name":"$(holder)","objective":"probe"}}` |
| `execute as` の後 | `$execute as @a run tellraw @s {"text":"$(v)"}` |
| `title`・`subtitle`・`actionbar` | `$title @a title "$(v)"` |

- 変換レポートに、これらの行の `DP_NATIVE_UNSUPPORTED` は出ない（同じテストで、変換の診断が空であることを確かめた）。`$title @a times $(in) $(stay) $(out)` も同じ判定を通る（Node だけ。BDS では流していない）。
- `$title @a $(place) …` のように、サブコマンドの位置に値が入る行は、引数の区切りを決められないため従来どおり動かない（変換時に報告する）。
- 比べたのは委譲した命令と成否で、実クライアントの描画は見ていない。

根拠：`packages/runtime-host/src/text-nbt.servers.test.ts` の `macro_*`（Java の記録は `text-nbt.java.json`）、警告の判定は `packages/core/src/runtime/macro-capability.test.ts`。
