# スタンドインの marker が答える位置・向きと、召喚できる場所（#1877）

2026-12-29、BDS 1.26.71.1、固定版の `@minecraft/server`。`je2be:marker`（`packages/runtime-host/pack/entities/marker.json`）で測った。同じ tick の marker を BE のエンティティにせずに持つ代役（`PendingMarker`）は、この結果のとおりに答える。

| 項目 | 結果 |
| --- | --- |
| 位置 | 召喚でも `teleport` でも、渡した座標を 32 bit の浮動小数点数に丸めた値（`Math.fround`）。乱数の座標 400 回で差は 0 |
| `getHeadLocation` | 位置と同じ |
| 向き | 32 bit で計算し、-180 以上 180 未満に折り返した値になる（yaw も pitch も） |
| `teleport`・`tryTeleport` の pitch | -89〜89 に収める。向きを渡さなくても、前からの pitch をこの範囲に収める。yaw は変わらない |
| 召喚できる高さ | -64 以上 320 未満。外では例外になる |
| 召喚できるチャンク | 読み込み範囲の境目を含む 25 チャンクで、`Dimension.isChunkLoaded` が真の所と `spawnEntity` が成功した所が一致した |
| タグ | 255 文字を超えると `addTag` が例外になる |
| `getTags` の順 | そのエンティティに付けた順ではなく、ワールドで最初に使われた順。外して付け直しても元の場所に戻る。Java のタグには順がない |
| 1 回の費用 | `spawnEntity` 約 57 µs、`kill` 約 40 µs、`isChunkLoaded` 約 0.7 µs |

## 根拠

- 位置・向き・当たり判定・タグ・`data` の答えは、`packages/runtime-host/src/pending-markers.servers.test.ts` が、同じ 30 行を代役と実体の両方で動かし、1 行ごとに比べている（タグは並べ替えて比べる）
- 高さ・チャンク・タグの長さと順・費用は、一時的なパックで測った
