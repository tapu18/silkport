# 版ごとの、読み込まれない関数（#2249）

2027-01-03、Java 1.20.4・1.20.5・1.21.1・1.21.11・26.2・26.3・26.4.1。ケースは `packages/bridge/src/unloaded-functions/cases.ts`（前の版の書き方への変換は `earlier.ts`）、記録は同じ場所の `java-earlier.json` と `java.json`（`packages/bridge/src/unloaded-functions.servers.test.ts`）。調べ方は [2191-unloaded-functions.md](2191-unloaded-functions.md) と同じ。

| 行が指すもの | 1.20.4 | 1.20.5〜26.2 | 26.3 | 26.4.1 |
| --- | --- | --- | --- | --- |
| ないルートテーブル（`loot … loot`・`loot … fish`）、ないアイテム修飾子（`item modify`・`item replace … from`）、ない predicate（`execute if\|unless predicate`） | 読み込む | **読み込まない** | **読み込まない** | **読み込まない** |
| 行に直接書いた表・修飾子・条件の中の、ない表・修飾子・predicate | 書けない | 読み込む | **読み込まない** | **読み込まない** |
| ない進捗（`only`・`from`・`until`・`through`）、ないレシピ、ない効果のタグ | 読み込む | 読み込む | 読み込む | **読み込まない** |
| コマンドにない情報を使う表・修飾子（バニラの表、直接書いたものも） | 読み込む | 読み込む | 読み込む | **読み込まない** |
| セレクタの `predicate=`・`advancements=` が指す、ないもの | 読み込む | 読み込む | 読み込む | 読み込む |

- 1.20.5〜26.2 は、測った 4 版（1.20.5・1.21.1・1.21.11・26.2）が同じ結果だった
- 効果のタグは 26.4 からの書き方で、26.3 以前では構文の誤りになる。上の表の「読み込む」は進捗とレシピの結果
- `execute if … run` の先、`return run` の先、前の条件が偽の行でも同じ
- 進捗はあるが、ない基準を指す `advancement grant … only <ID> <基準>` は関数を止めない
- マクロの行は、同じ条件で呼び出しが失敗する。1.20.5〜26.3 でも、前の行は動かない
- JSON として読めないファイルは、26.2 以前では「ない」のと同じ扱いになる。26.3 はサーバーが起動しなかった
- `item modify` が使えない修飾子は `loot` と同じく、道具（`apply_bonus`）・攻撃者（`set_name` の `attacker`）・ブロックの状態（`copy_state`）を使うもの。`this` と条件（`match_tool`）は止めない

## 変換器の扱い

- 作品の版の条件で、Java と同じく関数を外す（`packages/converter/src/unloaded-functions.ts`、版ごとの条件は `packages/core/src/runtime/load-references.ts` の `referenceChecks`）。警告は `DP_FUNCTION_UNLOADED`。`packages/bridge/src/unloaded-functions.data.test.ts` が全部の版で記録と突き合わせ、実機のテストは各版の文法とバニラのファイルで同じことを確かめる
- バニラの ID は、作品の版の server.jar にあるかで決める。server.jar がなければ「ない」とは判定しない
- マクロの行が固定の ID で、ないものを指す関数は、ランタイムが呼び出しを失敗させる（警告 `DP_MACRO_CALL_REFUSED`）。レシピは穴の値でも調べる。ほかの種類の ID に穴がある行は、行そのものが未対応（`DP_MACRO_ARGUMENT_TYPE`）
- 有効なパックの中身がわからないとき（`trade_rebalance` などゲーム内蔵のパック）は、何も「ない」と判定しない
- 次は判定せず、関数を残す。JSON としては読めるが Java が読み込まない定義を指す行、`pack.mcmeta` の `filter` で消えるもの（レシピを除く）を指す行
