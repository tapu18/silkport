# 中身入りの容器に同じブロックを重ねる（#957）

中身入りの容器へ、中身を書かない `setblock`・`fill`・`clone` を重ねたときに中身が残るかを、2026-12-30 に測った。

根拠の欄の意味は次のとおり。

- **シナリオ**：[datapack/container-replace](../../../scenarios/datapack/container-replace.json)（関数）と [convert/container-replace](../../../scenarios/convert/container-replace.json)（コマンドブロック）。Java 26.3 の記録と、変換後の BDS 1.26.71.1 を比べる
- **版別の記録**：同じ関数のシナリオを Java [1.21.4](../../../scenarios/datapack/container-replace.java.1.21.4.json) と [1.21.5](../../../scenarios/datapack/container-replace.java.1.21.5.json) で記録したもの
- **PoC**：[poc/container-replace](../../../poc/container-replace/record.ts)。ランタイムを使わない BDS だけの動き。[1.26.71.1](../../../poc/container-replace/results.bedrock.json) と [1.26.66.1](../../../poc/container-replace/results.bedrock-1.26.66.1.json)。CI では流さない

## 結果

| 操作 | Java 1.21.4 | Java 1.21.5・26.3 | BDS 1.26.66.1 | BDS 1.26.71.1 |
| --- | --- | --- | --- | --- |
| 同じ状態への `setblock`（`replace`） | 失敗し、空になる | 失敗し、残る | 失敗し、空になる | 失敗し、残る |
| 向きや `lit` だけが違う `setblock` | 成功し、空になる | 成功し、残る | 成功し、空になる | 成功し、残る |
| `fill`（基本形・`replace`・`outline`・`hollow` の外側・同じ種類の条件付き） | 空になる | 残る | 空になる | 残る |
| `setblock … keep`・`fill … keep` | 残る | 残る | 残る | 残る |
| `setblock … destroy`・`fill … destroy` | 空になる | 空になる | 空になる | 空になる |
| `clone`（基本形・`masked`・`move`） | コピー元の中身になる | 同じ | 同じ（`move` は未測定） | 同じ |
| シュルカーボックスを別の色にする `setblock` | 空になる | 空になる | 空になる | **残る**（#2001） |

- `clone` でコピー元が空なら、コピー先も空になる。両版で同じ。
- `fill` が返す個数は、同じ状態の容器を数えない。基本形・`replace`・`keep`・`destroy`・条件付きで、ランタイムの値は Java と一致した。
- 容器は、チェスト・トラップチェスト・樽・ホッパー・ディスペンサー・ドロッパー・かまど・燻製器・溶鉱炉・醸造台・シュルカーボックスで測った。銅のチェストは PoC とコマンドブロックのシナリオだけ。
- コマンドブロックから直接実行しても、BDS 1.26.71.1 では `setblock`・`fill` とも中身が残る（PoC、シナリオ）。
- Script API の `Dimension.fillBlocks` は、1.26.71.1 でも同じ状態の容器を空にする。`blockFilter.excludePermutations` で同じ状態を除けば残る（PoC）。

## わかったこと

- **[#889](889-container-nbt.md) で見つけた差は、BDS の 1.26.66.1 と 1.26.71.1 の間の変更でなくなった。** 間の版（1.26.70.3）は測っていない。変換器とランタイムには対処を入れていない。コマンドブロックに残るチェーンの振り分けも変わらず、遅延実行は増えない。
- **Java は 1.21.4 と 1.21.5 の間で動きが変わった。** 1.21.4 以前の作品では、Java は空になり BE は残るという逆向きの差がある。扱いは #1974 で決める。
