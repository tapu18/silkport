# コマンドブロックに残る scoreboard players の `*`（#1163）

2026-12-31、Java 26.3 と BDS 1.26.71.1 で実測。
根拠は `scenarios/convert/score-wildcard-chain.json`（BE のコマンドのまま）と
`scenarios/convert/score-wildcard-operation-chain.json`（ランタイム）、同名の `.java.json`。

## BE のコマンドのまま一致するもの

`set`・`add`・`remove`・`reset * <目的>`・`reset *` は、対象・値・条件付きブロックに渡る成否が Java と一致する。

- 対象は、どれかの目的にスコアを持つ保持者の全員。名前と防具立てを含み、操作する目的に値がない保持者にも書く
- 対象が 0 件なら失敗する。始めからスコアがないときと、`reset *` で全員を消した後で確かめた
- `reset * <目的>` は、その目的に誰も値を持たなくても成功する
- 最後のスコアを `reset` された保持者は、対象に入らない
- 存在しない目的への `set *` は失敗する

コミットしていない調査用シナリオ（1回）では、`kill` した防具立てが、同じチェーンの次のブロックの `set *` で両方とも対象から外れた。

## `operation` の違い

BE のコマンドは次の形で Java と違う（コミットしていない調査用シナリオ。変換器の振り分けを外して実測）。

| 形 | Java | BE |
| --- | --- | --- |
| source だけが `*`（`#q o += * w`） | 成功。`w` に値がない保持者にも 0 を作る | 成功。演算の結果は同じだが、`w` に 0 を作らない |
| 両側が `*`（`* f += * g`、`=` も） | 成功 | 失敗。全員が両方の目的に値を持っていても、何も変わらない |
| 対象だけが `*`、source に値がない（`* o = #none n`） | 成功。`#none` に 0 を作る | 失敗。何も変わらない |
| 対象だけが `*`、source に値がある（`* o += #a v`） | 成功 | 成功。値も同じ |

`* o >< #s t` は、`*` の並び順が違うので値の行き先が変わる。ランタイムも Java の順を再現しない（[#1060](1060-score-wildcard.md)）。

変換器は、どちらかの側が `*` の `operation` を含むチェーンをランタイムで動かす。ランタイムの結果は、0件・対象側・source 側・両側のどれも Java と一致した。

値のない source での失敗は `*` に限らない。`*` のない形と、`list *`・`unless score *` の差は #2024 で扱う。

## 再実行

```sh
JE2BE_SCENARIO_IDS='["convert/score-wildcard-chain","convert/score-wildcard-operation-chain"]' npx vitest run --config vitest.servers.config.ts packages/bridge/src/scenario/scenarios.servers.test.ts
```
