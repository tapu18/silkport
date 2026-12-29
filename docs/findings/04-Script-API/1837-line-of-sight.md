# 擬似プレイヤーの光線の入力と、視線の先を調べる API（#1837）

BDS 1.26.71.1、`@minecraft/server-gametest` 1.0.0-beta で 2026-12-29 に測った。実クライアントでは測っていない。根拠の欄の意味は次のとおり。

- **テスト**：[handoff-inputs.servers.test.ts](../../../packages/bridge/src/handoff-inputs.servers.test.ts)（3 回）。自作のワールドを変換し、「操作の手順」（[output-validation.md](../../output-validation.md)）で動かす
- **使い捨て**：変換したワールドに置いたボタンとレバーを、2.4 ブロック手前から狙った一時的なテスト。リポジトリにはない。特記がなければ 1 回

「届く」は、`interact()`（頭からの光線、6 ブロックまで）でボタンやレバーの状態が変わったこと。

## 手前にあるものと、届くか

| 手前か、同じマスにあるもの | `interact()` | 視線の先を調べる API が返すもの | 根拠 |
| --- | --- | --- | --- |
| なし | 届く | ボタン | テスト |
| `marker`・`block_display`・`text_display`・`item_display` | 届く（#1816 の後の定義） | ボタン。エンティティは返らない | `marker`・`block_display` はテスト、ほかは使い捨て（3 回） |
| `interaction` | 届かない。`interaction` をクリックして true を返す | `interaction` | 届かないことはテスト、戻り値は使い捨て（3 回） |
| mannequin、防具立て | 届かない。false | そのエンティティ | 使い捨て（3 回）。防具立てはテストも |
| トロッコ | 届かない。true を返す | トロッコ | 使い捨て |
| ボート | 届かない。true を返す | **ボタン**（ボートを見つけない） | 使い捨て |
| 矢 | 届く | **矢** | 使い捨て |
| 落ちたアイテム、経験値オーブ、額縁、光源ブロック、水、低いカーペット | 届く | ボタン | 使い捨て |
| ガラス、草 | 届かない | そのブロック | 使い捨て（3 回）。ガラスはテストも |
| 看板、鉄格子、バリア、ストラクチャーヴォイド | 届かない | そのブロック | 使い捨て |

- API は `getBlockFromRay`（`includePassableBlocks: true`、`includeLiquidBlocks: false`）と `getEntitiesFromRay`（`ignoreBlockCollision: true`）。頭の位置からボタンの中央へ向けた。矢とボートのほかは `interact()` と食い違わなかった
- カーペットと落ちたアイテム・経験値オーブは、光線の通る高さから外れていた可能性がある。すり抜けるとは言い切れない
- `interactWithBlock` は、上のどの配置でも true を返した

## 入力の癖

| 調べたこと | 結果 | 根拠 |
| --- | --- | --- |
| `lookAtLocation` と同じ tick の `interact()` | 横向きと緩い角度では届く。真下に近い床のボタンと、大きく見上げる・見下ろすレバーには届かない | 使い捨て |
| 1 tick 後の `interact()` | どの角度でも届く | 床のボタンはテスト、ほかは使い捨て |
| 状態が変わる時 | `interact()` を呼んだ直後（同じ tick）に `button_pressed_bit`・`open_bit` が変わっている | 使い捨て |
| まだ押されたままのボタン | `interact()` も `interactWithBlock` も true を返す | 使い捨て |

## 使い方

- `interact()` は手前の `interaction` をクリックしてしまうので、`press` は、API で手前に何もないとわかったときだけ `interact()` を使う
- 戻り値だけでは、狙ったボタンを押したかがわからない。状態が変わったことを条件にする
