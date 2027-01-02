# 毎 tick の読み取りで数える統計（#2183）

Java 26.3 と BDS 1.26.71.1（Java 26.4.1 でも同じテストが成功）。`total_world_time`・`time_since_death`・`time_since_rest`・`sleep_in_bed`・`sleep_in_straw_bed`・`jump` の増え方を、[`tick-statistics.servers.test.ts`](../../../packages/runtime-host/src/tick-statistics.servers.test.ts) で比べた。Java で保存したワールドを変換し、`#minecraft:tick` の関数が毎 tick 読む値の変化の順を照合する。Java は素の接続のプレイヤー、BDS は GameTest の擬似プレイヤー。

## Java の増え方

増えた値を最初に読むのは、次の tick の `#minecraft:tick` の関数。同じ tick のコマンドブロックは、その tick の tick 関数と同じ値を読む。スコアがなければ 1 から始まり、コマンドで書いた値にはその続きを足す。

| 場面 | `total_world_time` | `time_since_death` | `time_since_rest` | `sleep_in_bed` | `sleep_in_straw_bed` |
| --- | --- | --- | --- | --- | --- |
| 起きている間（スペクテイターも） | 毎 tick 1 | 毎 tick 1 | 毎 tick 1 | — | — |
| 夜にベッドで寝始めた tick | 1 | 1 | 0 に戻る | 1 | — |
| 夜にわらのベッドで寝始めた tick | 1 | 1 | 0 に戻る | — | 1 |
| 寝ている間 | 毎 tick 1 | 毎 tick 1 | 増えない（コマンドで 50 にすると 50 のまま） | — | — |
| 起きた後（ベッドを壊す、朝になる） | 毎 tick 1 | 毎 tick 1 | 毎 tick 1 | — | — |
| 昼にベッドを使う（寝られない） | 毎 tick 1 | 毎 tick 1 | 毎 tick 1 | — | — |
| tick 関数の `kill`・`damage` で死ぬ。次の行が読む値 | 変わらない | 0 | 0 | — | — |
| コマンド以外で死ぬ（エヴォーカーの牙、衰弱の効果）。次の tick 関数が読む値 | 1 | 0 | 1 | — | — |
| 死んでから復活するまで | 毎 tick 1 | 増えない | 毎 tick 1 | — | — |
| エンドへ移る、戻る | 毎 tick 1 | 毎 tick 1 | 毎 tick 1 | — | — |
| ログアウト中 | 増えない | 増えない | 増えない | — | — |
| 再び参加した後 | 続きから毎 tick 1 | 同じ | 同じ | — | — |

同じ tick にスコアを `reset` してから `kill` しても、`time_since_death` と `time_since_rest` は 0 になる（空のままではない）。

### `jump`

サーバーは、クライアントが送る移動のパケットで、接地していた状態から、接地していない上の位置へ動いたときに 1 を足した。**跳ぶ入力の有無は問わない。**

| 送った移動 | `jump` |
| --- | ---: |
| 接地 → 0.42 上、接地なし | 1 |
| 接地 → 0.5 上、接地のまま | 0 |
| 水の中で、接地 → 0.04 上、接地なし | 1 |
| 浮遊の効果の中で、接地 → 0.1 上、接地なし | 1 |

[#2055](../04-Script-API/2055-statistic-criteria.md#jump) の Carpet の偽プレイヤーでは、水中と浮遊は 0 だった。今回の操作とは動かし方が違う。実クライアントが水中や浮遊でこのパケットを送るかは測っていない。

## BDS

上の表の場面すべてで、値の変化の順が Java と一致した（コマンド以外の死亡は、牙の代わりに `applyDamage` で起こした）。`jump` は #2055 の 12 通りで、Carpet の偽プレイヤーの値と一致した。

- 衰弱の効果で死ぬと、体力は 0 なのに `entityDie` が届いていない tick があった。通知だけで 0 に戻すと Java より 1 tick 遅れるため、体力の読み取りでも死亡を見分ける。
- わらのベッドで寝ているプレイヤーの位置のブロックは `minecraft:straw_bed` で、ほかのベッドと見分けられた。
- `setblock` で足側を置いた後に頭側を置くと、`bed`・`straw_bed` とも成功数が 0 だった。

## 一致しない場合

- `jump`：水中や浮遊など、跳ぶ入力によらず地面から上へ離れたとき、ランタイムは増やさない（警告 `SCORE_JUMP_INPUT`）。
