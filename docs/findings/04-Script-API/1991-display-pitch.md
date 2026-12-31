# 表示エンティティのピッチ（#1991）

検証: 2027-01-01、Java 26.3、BDS 1.26.71.1。

## BDS の挙動

`je2be:text_display`・`je2be:item_display`・`je2be:block_display` は、`je2be:marker` と同じ形でピッチを保持する。

| 操作（ピッチ 10・45・89.5・90・-90） | その後の `getRotation().x` |
| --- | --- |
| `setRotation` の直後、1 tick 後、21 tick 後 | 書いた値 |
| 角度なしの `tp @s ~ ~ ~` | 変わらない |
| 角度付きの `tp`、`rotation` を省いた `tryTeleport` | 89.5・90 は 89、-90 は -89。ほかは変わらない |
| `setRotation` の後に BDS を再起動 | 書いた値 |

BDS 1.26.66.1 の `text_display` では、書いたピッチが 0 で読めた（[#640](../40-表示エンティティの変形-表示設定-仮想-NBT-383/640-saved-displays.md)）。

## ランタイムでの扱い

- ピッチを別に持つ動的プロパティ `je2be:display_pitch` は廃止し、BE の向きを読む。BE のコマンドが付けたピッチもそのまま読める
- ランタイムが BE へ委譲した `tp` の後、BE が 89 度に制限した表示エンティティのピッチを、marker と同じく 90 度へ戻す（`stand-pitch.ts`）。`~ ~` のように数字のない相対の角度でも戻す

## 根拠

- `scenarios/datapack/display-pitch`: 3 種類について、`tp` が付けるピッチを、90 度・移動・感圧板の上・5 tick 後・再起動の後で Java と比べて一致した。`rotated 12.34 5.67 … ~ ~` と `facing` は、float の下位の桁の計算が違うため 0.1 度の単位で比べた
- `scenarios/datapack/rotation-float`: `item_display` の既知差分なしで通った
- [`poc/entity-rotation`](../../../poc/entity-rotation/): 3 種類のピッチが、5 通りの書き方の 311 組の角度で式と一致し、`setRotation` で書いた 12.7 度が 20 tick 後も残った
- 表のうち 89.5 度と、`rotation` を省いた `tryTeleport` の行は、一時的なプローブ（1 回）で測った
