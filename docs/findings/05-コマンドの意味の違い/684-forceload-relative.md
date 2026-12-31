# forceload の相対座標・100 チャンク以上・同じ tick の解除と追加（#684）

Java 26.3 と BDS（`tools/servers.json` の固定版）で確認した。根拠は `scenarios/convert/forceload-relative`（Java の記録との照合）と `packages/runtime-host/src/forced-areas.servers.test.ts`（BDS だけの挙動）。

## Java

| 命令 | 結果 |
| --- | --- |
| 相対座標 | 実行位置に足して切り下げたブロックのチャンク。(-2000.5, 31.9) の `~ ~` は x=-2001・z=31 を含むチャンクになる |
| `add`・`remove` の結果の値 | 状態が変わったチャンク数。12×19 の範囲は 228。変わるチャンクがなければ失敗 |
| 256 チャンクを超える範囲 | 失敗（`Too many chunks in the specified area (maximum 256, …)`） |
| ワールドの外（x=30000000） | 失敗（`That position is out of this world!`） |
| `remove all` | 強制読み込みがなくても成功し、結果の値は 0 |

## BE の `tickingarea`

| 条件 | 観測 |
| --- | --- |
| 同じ tick に `remove <名前>` を2回 | 2回とも成功（`successCount` 1） |
| 同じ tick に `remove <名前>` → 同じ名前で `add` | `add` が失敗し、チャンクの読み込みが外れる。`remove_all` の後も同じ |
| 同じ tick に解除し、同じ範囲を別の名前で `add` | 成功。その tick と次の tick も読み込まれたまま |
| 名前と `remove_all` の範囲 | ディメンションごと。10 領域の上限は全ディメンションの合計 |
| Script API の領域（保存済み `forceload` の復元に使う）が 12 個ある状態 | コマンドの 10 領域の枠は減らない。`remove_all` でも消えない |

Java では、毎 tick `forceload remove all` と `forceload add ~ ~` を続けても範囲は読み込まれたまま残る。BE で同じ名前を使うと1 tick おきに外れるため、ランタイムは同じ tick に戻す領域へ別の名前（`…_2`・`…_3`）を付ける。

## 分割と残る違い

- 100〜256 チャンクの範囲は、長い辺の向きに最大 3 領域へ分ける。同じ範囲の `remove` は同じ分け方になる。256 チャンクの範囲の追加と解除は Java と同じ値を返した。
- 枠が足りないと、入る部分だけを追加して成功し、結果の値は追加した分のチャンク数になる。1領域も入らなければ失敗する。
- 追加したときと違う範囲の `remove`、範囲の重なりは Java と異なる。保存済み `forceload` の解除は [#1960](1960-saved-forceload-remove.md) で対応した。
- コマンドブロックの中で BE コマンドとして動く `tickingarea` には、別の名前の処理は働かない。
