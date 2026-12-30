## 表示エンティティの四元数を正規化する段階（#863）

Java 26.3 と BDS 1.26.66.1 の実測（2026-12-30）。根拠は [段階のテスト](../../../packages/bridge/src/display-rotation.servers.test.ts)、[シナリオ](../../../scenarios/convert/display-rotation.json) と [Java の正解データ](../../../scenarios/convert/display-rotation.java.json)。入力は合成したもの。クライアント描画は観測に含まない。

### Java が値を変える段階

`block_display` を6種類の四元数で召喚し、`data get` と保存ファイルの型付き NBT を段階ごとに読んだ。45度・30度の値は正規化のたびに変わるため、どの段階で正規化したかを区別できる。

| 段階 | 回転の正規化 |
| --- | --- |
| 召喚（NBT の読み込み） | する。`0.70710677f`（0.7071067690849304）が 0.7071068286895752 になる |
| `data get`（繰り返しても） | しない |
| 保存（`save-all`） | しない。保存ファイルの値は直前の `data get` と同じ |
| 再起動後の読み込み | する |
| `data modify` で別のキー（`view_range`）を書く | する |

- 45度の `[0f,0.38268343f,0f,0.9238795f]` は、召喚で `[0, 0.38268348574638367, 0, 0.9238796234130859]`、再起動で `[0, 0.3826834261417389, 0, 0.9238795042037964]` になり、次の書き込みで前の値に戻った。30度と負の45度も往復した。90度・180度・`[0.1f,0.2f,0.3f,0.4f]` は、1回目の後は変わらなかった。
- どの段階の値も、その回数だけ `prepareDisplay` に通した値と float まで一致した。

### Issue の差の原因

Issue の 0.7071067690849304 は入力そのままの値で、当時の変換ランタイムは召喚時に正規化していなかった。正規化は #890（コミット 0f0399b3）で入っており、同じ召喚は 0.7071068286895752 になる。

### 変換した BE との対照

- 保存個体（変換時に正規化）と、BE で実行した召喚の両方で、左右の回転を含む `transformation` は4種類とも Java と完全一致した。Java 側は、保存個体を1回読み込ませてから比べた。
- さらに再起動すると、Java では45度・30度の値がもう一方へ移り、BE では元の値のままだった。90度と `[0.1f,0.2f,0.3f,0.4f]` は再起動後も一致した。差はシナリオの `knownDiffs` 4件に限る。扱いは `docs/design.md` 5.8 に定めた。

```sh
npx vitest run --config vitest.servers.config.ts packages/bridge/src/display-rotation.servers.test.ts
JE2BE_SCENARIO_IDS='["convert/display-rotation"]' npx vitest run --config vitest.servers.config.ts packages/bridge/src/scenario/scenarios.servers.test.ts
```
