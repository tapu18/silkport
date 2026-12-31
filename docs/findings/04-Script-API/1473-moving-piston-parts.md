# 伸縮の途中のピストンの頭と本体（#1473）

Java 26.3、BDS 1.26.71.1。[動いているピストンの実測](1420-moving-piston.md)の続き。

## 見えるブロックの順

6方向のピストンと粘着ピストン、押すもの、引くもの、押せないもの、変換前に伸びていたものを並べ、動力を入れて切り、頭と本体の位置を毎 tick 調べた。

| 位置 | Java で見える順 |
| --- | --- |
| 頭（ブロックなし） | 空気 → `moving_piston` 2 tick → `piston_head` → 空気 |
| 頭（粘着ピストンがブロックを引く） | 最後に、引かれるブロックの `moving_piston` が 2 tick 入る |
| 本体 | ピストン → `moving_piston` 2 tick（縮む間だけ） → ピストン |

- 途中の `moving_piston` は `facing` がピストンの向き、`type` が粘着なら `sticky`、ほかは `normal`。`source` は `1b`、`progress` は `0.0f`・`0.5f` が 1 tick ずつ
- BDS でも、頭の BE のブロックの隣にある本体の部品の `state` が `Expanding` の間を頭の、`Retracting` の間を本体の途中とみなすと、順も tick 数も Java と一致した。ID・状態・NBT・ブロックタグ・predicate の location の条件と、反復のコマンドブロックで確かめた
- 動力を入れてから動き始めるまでの長さは Java と BE で違うので、比べたのは順と tick 数

根拠は [シナリオ](../../../scenarios/convert/piston-moving-parts.json) と Java の正解データ（`.java.json`）。

## 26.3 の `blockState` の形

26.3 は、状態を持つブロックでも、すべて既定の状態なら `blockState` を文字列で保存する。`piston_head[facing=north,type=normal]`、`piston[facing=north]`、`oak_log[axis=y]`、既定の `oak_stairs` は `blockState:"…"` だけが成立し、`oak_log[axis=x]` は `blockState:{id:"…"}` だけが成立した。変換した条件はこの違いを区別しない（#2044）。

根拠は、北向きの頭と本体は上のシナリオの Java の正解データ（`{id:…}` の条件が成立しない）。原木と階段、文字列の条件は一時シナリオの Java の記録で、条件と結果は #2044 にある。

## 許諾作品での使われ方

`worlds/` の 3 作品のうち、ピストン・頭・`moving_piston` の条件があるのは「巻き戻しサテライト ver1.4」（作者 Sukyakura）の関数だけで、コマンドブロックにはなかった。作品を BDS で動かした確認は未実施。
