# BE のコマンドが読む数の書き方（#1758）

対象: Java 26.3、BDS 1.26.71.1（`tools/servers.json`）。
根拠: `packages/bridge/src/command-number-tokens.servers.test.ts`（BE の構文）、`scenarios/convert/number-tokens.json`・`scenarios/datapack/number-tokens.json` と同名の `.java.json`（Java 26.3 で記録）。

Java は `.5` と `1.` を数として読む。BE は次の書き方を構文エラーにし、コマンド全体が動かない。

| 書き方 | 行の途中 | 行の末尾 |
| --- | --- | --- |
| `.5` | **構文エラー** | **構文エラー** |
| `1.`・`-1.`・`~1.`・`~-1.`・`^1.` | 読む | **構文エラー** |
| `-.5`・`~.5`・`~-.5`・`^.5` | 読む | 読む |
| `0.5`・`1.0`・`05`・`-0` | 読む | 読む |
| `1e-7`・`1E3` | **構文エラー** | **構文エラー** |

- 結果は、`tp`（座標・向き・`facing`）、`summon`、`playsound`（座標・音量・高さ・最小音量）、`particle`、`setblock`、`fill`、`setworldspawn`、`execute` の `positioned`・`rotated`・`facing`・`if block` で同じだった
- セレクタの `x=`・`y=`・`r=`・`rm=`・`dx=`・`rx=` も `.5` と `1e-7` を読まない
- `tp` の `5.` は `5.0` と同じ位置になり、`5` のようにブロックの中心（`5.5`）へは寄らない。Java も同じ

変換器は、座標と小数の引数の `.5` を `0.5`、`1.` を `1.0` に直す（`packages/core/src/command/bedrock-number.ts`）。整数は中心寄せの意味が変わるので、整数のまま渡す。
セレクタの数は値から書き直しているため `.5` は残らないが、`distance=..0.0000001` のような小さい値が指数の形になっていたので、これも桁で書く。

## BE のコマンドへ渡る小数の引数

`tools/command-numbers.data.test.ts` が、Java の文法にあるすべてのコマンドの形に `.5` と `1.` を入れて書き換え、BE が読まない形が残らないことを確かめる。書き換えた数が BE へ渡る引数の一覧も、同じテストに固定してある。整数だけを取る引数（個数、スコアなど）は対象にしていない。
