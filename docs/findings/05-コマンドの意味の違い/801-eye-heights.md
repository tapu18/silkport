# 目の高さと、facing の角度（#801）

検証: 2026-12-30、Java 1.20.4・1.20.6・1.21.1・1.21.4・1.21.11・26.1・26.2・26.3 / BDS 1.26.71.1。記録は [`poc/eye-height`](../../../poc/eye-height/)（各版 1 回。`JE2BE_EYE_RECORD=1` で取り直す）。

## 目の高さ

Java は `execute as <対象> at @s anchored eyes positioned ^ ^ ^` で置いた marker と対象の Y の差、BE は `getHeadLocation()` と `location` の Y の差。BE の頭の位置は、多くの種類で Java の目と違う。

| 種類 | Java 26.3 | BE の頭 |
| --- | ---: | ---: |
| 防具立て | 1.7775 | 1.6787 |
| ゾンビ・スケルトン | 1.74 | 1.615 |
| 牛 | 1.3 | 1.105 |
| 村人 | 1.62 | 1.615 |
| クリーパー | 1.445 | 1.53 |
| 雪玉 | 0.2125 | 0 |
| トロッコ | 0.595 | 0.35 |

- 測った全種類の値は `java-<版>.json` と `bedrock.json`
- 幼体の高さは版で変わる。測った版の中では、1.20.4〜1.21.11、26.1、26.2・26.3 の 3 通り（種類が新しく増えたものを除く）
- 成体の高さが変わったのはウサギ（1.21.11 まで 0.425、26.1 から 0.59）と、1.20.4 のスライム・マグマキューブ（0.0001〜0.0005 高い）。小さい防具立ては 1.20.4 が 0.49375、1.20.6 からが 0.9875。`Marker:1b` の防具立ては 0
- スライム・マグマキューブは `Size` 0・1・3 で 0.325・0.65・1.3、サルファキューブは 0.175・0.35・0.7。BE のスライムの頭は `minecraft:variant` 1・2・4 で 0.442・0.884・1.768

### プレイヤー

| 姿勢 | Java 26.3（Carpet の偽プレイヤー） | BE の頭（GameTest の試験プレイヤー） |
| --- | ---: | ---: |
| 立つ | 1.62 | 1.52 |
| スニーク | 1.27 | 1.17 |
| 這う・泳ぐ（Java は天井の下、BE は `swim()`） | 0.4 | 0.3 |
| 寝る | 0.2 | 測れていない（寝かせられなかった） |

## facing の角度

Java の `facing` は、正確な atan2 を float にした値と違う。256 等分の逆正弦の表と、逆平方根の近似 1 回で atan2 を求めて float にすると、400 組の座標で、ヨーもピッチも Java 26.3 の記録とビット単位で一致した。真上は -90 でなく -89.99999。ほかの 7 版の記録も 26.3 と同じ値だった。

## 変換への反映

- ランタイムは、種類・幼体・大きさ・プレイヤーの姿勢ごとの Java の高さを使う（`packages/runtime-host/src/eye-height.ts`）。`anchored eyes`・`facing entity … eyes`・`rotate`・`spectate`・述語の `looking_at` に効く。幼体とウサギの値は変換元の版で選ぶ（初期化パックの `oldEyeHeights`）
- プレイヤーは、BE の頭の高さから姿勢を選び、Java の値にする。差の 0.1 を足さないのは、接続した実際のプレイヤーで測っていないため
- 角度は `packages/core/src/runtime/java-angle.ts` で計算する

## 根拠

- `scenarios/datapack/eye-heights`：20 種類（幼体 4 つを含む）と立ったプレイヤーで、目の Y（1000 倍の整数）と `facing entity … eyes` の向き（100 倍の整数）が Java 26.3 と BDS で一致した。3 回続けて通った
- `scenarios/datapack/spectate`：牛の既知差分なしで通った
- `packages/bridge/src/facing-angle.data.test.ts`、`packages/runtime-host/src/eye-height.test.ts`：記録との突き合わせ
- `scenarios/datapack/execute-extra`：防具立てへの `eyes` のピッチは、marker から読み戻すと BE が -17.44384765625、Java が -17.443849563598633 で、差は 2e-6 度。ヨーは -45 と -45.000003814697266。同じ操作を BDS なしで中核だけで動かすと Java の記録と完全に一致する（`runtime-context-ir.data.test.ts`）ので、差は計算の後、BDS の marker に向きを書いて読む間に生じていた。#803 で一致した（[実測](../04-Script-API/803-rotation-precision.md)）

## 検証範囲の限界

- 防具立ての `Small`・`Marker` は変換で移さないため、普通の防具立ての高さになる。属性 `scale`、ファントムとサケの大きさ、座ったラクダ（Java は 0.845）も反映しない
- 測っていない版は、直後の測った版と同じに扱う（1.20〜1.20.3 は 1.20.4 と同じ）
