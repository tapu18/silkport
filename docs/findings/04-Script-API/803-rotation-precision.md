# 向きの float の下位の桁（#803）

検証: 2026-12-30、Java 26.3、BDS 1.26.71.1。

## BDS が保存する値

BDS は、受け取った角度を 32bit の演算で -180〜180 に直してから保存する。180 を足して引く間に下位の桁が落ちる。

```
turned = float(float(angle) + 180) mod 360   （負なら 360 を足して float にする）
保存値 = float(turned - 180)
```

| 書いた値 | `getRotation()` |
| --- | --- |
| 33.3（float で 33.29999923706055） | 33.30000305175781 |
| 12.7（float で 12.699999809265137） | 12.699996948242188 |
| 45.5、-30.25、90 など | 同じ値 |

- `je2be:marker`・表示エンティティ 3 種類・`je2be:interaction`・防具立て・牛・トロッコの 8 種類で、`setRotation`・`teleport`・`tryTeleport`・`tp @s ~ ~ ~ <ヨー> <ピッチ>`・`execute rotated … run tp @s ~ ~ ~ ~ ~` のどれで書いても、311 組の角度のヨーとピッチが、この式とビット単位で一致した
- 311 組のうち 165 組で、ヨーが書いた float と違う値になった（範囲外から直した分を含む）
- `setRotation` で書いた向きは、牛を除く 7 種類で 20 tick 後もヨーが変わらなかった。ピッチはトロッコだけ 0 になり、ほかの 6 種類は変わらなかった。牛は AI が自分で向きを変えることがあるので、20 tick 後の比較に入れない（#2039）
- 根拠: [`poc/entity-rotation`](../../../poc/entity-rotation/)（`results.json`。`JE2BE_ROTATION_RECORD=1` で取り直す）

## ランタイムでの扱い

`packages/runtime-host/src/exact-rotation.ts` は、書いた角度が上の式で変わるときだけ、Java の float を動的プロパティ `je2be:rotation` に残す。読むときは、残した値を式に通した結果が BDS の値と一致する軸だけ、残した値を返す。別の原因で向きが変わった軸は BDS の値を返す。

- 保存済みのエンティティ、`summon` の `Rotation`、`rotate`、NBT の書き込み、`tp <対象> <エンティティ>`、BE へ委譲した角度付きの `tp` で残す
- 委譲した `tp` は動かした対象を返さない。対象が `@s` 以外なら、行き先の 0.1 ブロック以内で、向きが式の結果と一致するエンティティに残す。行き先が `^` 座標なら残さない
- `facing` 付きの `tp` を BE がそのまま実行する場合は、BE が角度を計算するので残さない

## 根拠

- `scenarios/datapack/rotation-float`: marker・防具立て・`item_display`・`interaction` の向きを、保存、`tp`、`rotate`、NBT の書き込み、5 tick 後、再起動の後のそれぞれで storage へ写し、Java と float の全桁で比べた。`tp` の後の表示エンティティのピッチの差は #1991 で直した（[実測](1991-display-pitch.md)）
- `scenarios/datapack/entity-nbt-read`: 向きの既知差分なしで通った
- `scenarios/datapack/execute-extra`: `facing entity` の向きの既知差分なしで通った（#2015）

## 残る差

次の Java の値は、シナリオを作る途中の記録（1 回）で得た。一致しないためシナリオには入れていない。

- Java の `~` 付きの `tp` は、今の向きとの差を float で求めて今の向きに足す。77.7 の向きのエンティティを `rotated 12.34 …` から `tp … ~ ~ ~ ~ ~` で回すと、12.34 ではなく 12.339996337890625 になった。float でこの順に計算した値と一致する。ランタイムは 12.34 の float（12.34000015258789）を返す
- Java は、`tp @s ~ ~ ~ ~100.1 ~` で 112.44 から回したヨーを 212.54 のまま保存した。BE は -147.46 を返す。向きは同じ
