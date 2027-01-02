# クラフター・棚・飾り本棚の中身を、複製を壊して読む（#2280）

BDS 1.26.71.1 と `@minecraft/server` 2.11.0 で 2027-01-03 に測った。

- **PoC**：[poc/container-copy-drops](../../../poc/container-copy-drops/record.ts) と[結果](../../../poc/container-copy-drops/results.bedrock.json)。ランタイムを使わない BDS だけの動き。CI では流さない
- **シナリオ**：[datapack/template-container-items](../../../scenarios/datapack/template-container-items.json)。Java 26.4.1 の記録と BDS の照合

## 複製を壊したときに落ちるもの（PoC）

クラフター・オークの棚・飾り本棚には `minecraft:inventory` コンポーネントがない。空中へ `clone` し、同じ tick に `setblock … air destroy` で壊した。

| 容器 | 中身 | 容器自身（`doTileDrops` が有効） | 容器自身（無効） |
| --- | --- | --- | --- |
| クラフター | すべて落ちる | 1 個落ちる | 落ちない |
| オークの棚 | すべて落ちる | 1 個落ちる | 落ちない |
| 飾り本棚 | すべて落ちる | 落ちない | 落ちない |

- 中身は `doTileDrops` が無効でも落ちる。付けた名前も残る。
- 落ちたものは、壊したコマンドの直後に読める。5 tick 後に追加で落ちるものはない。
- クラフターの棒 40 本は、12・13・15 のように分かれて落ちる。分かれ方は毎回違い、合計は変わらない。
- 元のブロックの状態と中身は変わらない。
- 対照として、中身のある元のブロックを `setblock … stone` で置き換えると何も落ちない。
- 水の入った棚と飾り壺は、複製も水を含む。壊した場所には水が残り、20 tick 後も消えない。複製を使う側が消す必要がある。

## 対処

ランタイムは構造物を置く命令の前に複製を壊して中身を読み、容器自身の 1 個を除いて、[#2252](2252-template-container-items.md) と同じ規則でその場に出す（`packages/runtime-host/src/broken-copies.ts`、`replaced-containers.ts`）。本が 1 冊もない飾り本棚は、状態 `books_stored` でわかるので複製しない。

水の片付けは、同じ処理を使う飾り壺の読み出し（[#1033](1033-decorated-pot-item.md)）にも入れた。

シナリオの `crafter_*`・`shelf_*`・`bookshelf_*` は、空気・石・空の樽のすべてで Java と一致した。オーク以外の棚は測っていない。
