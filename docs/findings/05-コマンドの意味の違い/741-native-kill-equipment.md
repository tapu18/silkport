# コマンドブロックに残る kill と防具立ての装備（#741）

2026-12-30 に、Java 26.3 と BDS 1.26.71.1 で [`convert/kill-equipment-chain`](../../../scenarios/convert/kill-equipment-chain.json) を実行した。全チェーンが BE コマンドのまま残ることは `chainRoute: "native"` で固定している。

## 実測

| 項目 | Java（[記録](../../../scenarios/convert/kill-equipment-chain.java.json)） | BE（`kill` のまま） | BE（対処後） |
| --- | --- | --- | --- |
| 落ちたアイテム（消した防具立て10体の装備は合計24個） | 0 | 24 | 0 |
| 比較器の強さ：装備付き3体を1つの `kill` で消す | 1 | 3 | 1 |
| 同：防具立て1体とコウモリ1体を1つの `kill` で消す | 1 | 2 | 1 |
| 同：`execute as <3体> run kill @s` | 3 | 3 | 3 |
| 同：対象なし | 0 | 0 | 0 |
| 条件付きブロックに渡る成否、同じ tick の後ろのブロックから見える残り、残る防具立て | — | Java と同じ | Java と同じ |

- コマンドブロックの `kill` でも、Script API の `runCommand`（[#709](709-armor-stand-kill-drops.md)）と同じく装備だけが落ちた。
- BE の `kill` の比較器の強さは、消した対象の数になる。Java は対象の数によらず1。
- BE のコマンドブロックが呼ぶ関数はその場で動く。チェーンの次のブロックからは、対象がもう見えない。

## 対処

変換器は、ネイティブに残る `kill <対象>` のうち防具立てを選びうるものを、`execute if entity <対象> run function je2be/kill/<番号>` に替える（`packages/converter/src/native-kills.ts`）。関数は、対象の防具立ての手と防具の6スロットを `replaceitem … air` で空にしてから、同じ `kill` を実行する。

対象を `execute as <対象> run function …` で1体ずつ渡す形も装備を落とさなかった。ただし、3体で比較器の強さが3になり Java と合わないので採らなかった（この比較は、手で組んだ BE だけの一時的な試験で1回測った）。

## 範囲外

- 防具立てを選ばない `kill` は替えない。複数を消したときの比較器の強さは直していない（[#1959 の実測](1959-native-target-count.md)）。
- 防具立て以外の装備は [#742 の実測](742-mob-kill-drops.md)。
