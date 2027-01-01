# 後に回したチェーンと、Java でその後に動くチェーンが共有する状態（#2058）

2027-01-01、Java 26.3、BDS 1.26.71.1。根拠は [`convert/chain-shared-state`](../../../scenarios/convert/chain-shared-state.json) と `packages/runtime-host/src/chain-text-order.servers.test.ts`。

## 配置

- 同じチャンクに、常時実行のリピートを2本ずつ置く。1本目は委譲した `kill` の成否を使うので、BE では tick の最後に回る。2本目は Java で1本目の後に動く
- 2本は、調べる形の状態だけでつなぐ。1本目が書いて2本目が読むか、その逆にする
- どの組も、最後に動くチェーンがトロッコを召喚した次の tick から動く。2本が同じ tick に始まり、最初に見た値だけを残す
- 条件に `execute if block` を使うと、2本目もワールドの読み取りのために後に回り、差が出ない。最初の配置で一致したのはこのためで、形の差がないからではない

## 結果

「修正前」は、`stateAccesses` がその形を数えないときの BDS の値。どの組も警告は出なかった。

| 1本目（後に回る） | 2本目 | Java | 修正前 | 修正後 |
| --- | --- | --- | --- | --- |
| `summon … {Tags:[…]}` | そのタグの有無を記録する | 1 | 0 | 1 |
| `trigger picked set 5` | `picked` を記録する | 5 | 0 | 5 |
| `function … with storage`（値を記録する） | storage を 1 から 2 に変える | 1 | 2 | 1 |
| `scoreboard players reset #gone` | `#gone` が 1 かを記録する | 0 | 1 | 0 |
| `tellraw` の `score` | スコアを 1 から 2 に変える | 1 | 2 | 1 |
| `tellraw` の `nbt`（storage） | storage を 1 から 2 に変える | 1 | 2 | 1 |
| `tellraw` の `selector` | 名前付きの防具立てにタグを付ける | 空 | Stand | 空 |

- `tellraw` の Java の値は、接続したクライアントが受け取った文。BE には表示を読む API がないので、ランタイムが文を渡した時点の BE のスコアとセレクタの結果を記録した
- 修正後は、2本目も後に回って Java の順で動く。シナリオ、ボタンで操作する検証用マップ、文のテストは、3回とも Java と一致した

## 数えない形

召喚の NBT の `Team` は、Java では2本目の `team=` で選べるが、変換で失われる（`summon NBT 未対応キー: Team`）。1本目・2本目とも後に回る配置でも BE では選べなかったので、順序の差ではない。Tier3 の文脈（`cli.ts context`）だけが数える。直す作業は #2164。
