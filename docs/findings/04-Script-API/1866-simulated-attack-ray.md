# 擬似プレイヤーの光線の攻撃（#1866）

BDS 1.26.71.1、`@minecraft/server-gametest` 1.0.0-beta で 2026-12-31 に測った。実クライアントでは測っていない。根拠の欄の意味は次のとおり。

- **テスト**：[handoff-inputs.servers.test.ts](../../../packages/bridge/src/handoff-inputs.servers.test.ts)。自作のワールドを変換し、「操作の手順」（[output-validation.md](../../output-validation.md)）で動かす
- **使い捨て**：同じワールドで、幅 0.3・高さ 0.6 の `interaction` の中央を 1 tick 前から向いて叩いた一時的なスクリプト。リポジトリにはない。各 1 回

| 調べたこと | 結果 | 根拠 |
| --- | --- | --- |
| `attack()` が届く距離 | 頭から `interaction` の前面まで約 3.0 ブロック（プレイヤーの z 24.3）で当たり、約 3.2 ブロック（z 24.5）で外れた。間は測っていない。`interact()` の 6 ブロックより短い | 使い捨て。当たる・外れる 1 か所ずつはテストも |
| 当たったとき | true を返し、同じ tick に `entityHitEntity` が出る。`hitEntity` は叩いた `interaction` | 使い捨て |
| 外れたとき | false を返すが、腕は振る（`playerSwingStart` が出る） | 使い捨て |
| 次の攻撃 | 当たっても外れても、2・4・6・8 tick 後の `attack()`・`attackEntity` は false で、10 tick 後の `attackEntity` は true だった | 使い捨て（当たり・外れ各 1 回） |

## 使い方

- 外れた後に `attackEntity` で叩き直すときは、10 tick 待つ。待たないと「叩けなかった」になる
- `attack()` は何に当たったかを返さないので、`entityHitEntity` で相手を確かめる
