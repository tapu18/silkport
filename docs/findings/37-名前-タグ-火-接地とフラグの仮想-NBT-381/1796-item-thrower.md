# プレイヤーが投げたアイテムの `Thrower`（#1796）

Java 26.3・1.20.4 と BDS 1.26.71.1 での実測。

- Java の落とし方ごとの記録：[java.servers.test.ts](../../../poc/item-thrower/java.servers.test.ts)、[結果](../../../poc/item-thrower/results.java.json)（26.3。捨てるキーと画面の操作は実際のクライアントのパケットで送る）
- Java と BE の照合：[item-thrower](../../../scenarios/convert/item-thrower.json)（26.3）、[item-thrower-1-20-4](../../../scenarios/convert/item-thrower-1-20-4.json)
- BDS の通知の記録：[observe-client.ts](../../../poc/item-thrower/observe-client.ts)（接続クライアント。CI では流さない）

## Java

最初に見た tick 関数で読んだ値。`Age` はどれも 0。

| 落とし方 | `Thrower`・`execute on origin` | `Owner` | `PickupDelay` |
| --- | --- | --- | --- |
| 捨てるキー（1 個・1 スタック）、カーソルから画面の外、画面の枠から投げる | 投げた人 | なし | 40 |
| 持ち物が満杯のまま作業台を閉じる | なし | なし | 40 |
| 死亡 | なし | なし | 40 |
| 持ち物が満杯のときの `give` | なし | 渡された人 | 0 |
| コマンドで壊したブロック | なし | なし | 10 |
| `summon` | なし | なし | 0 |

- 1.20.4 でも、投げたアイテムの値は同じ（シナリオ）。
- 投げたアイテムの `PickupDelay` は、最初に見てから 10 tick 後に 30 だった。
- Carpet の偽プレイヤーが `kill` で死んで落とした物の `PickupDelay` は 32767 で、実際のクライアントの 40 と違った。

## BDS

| 落とし方 | 届いたもの |
| --- | --- |
| 接続クライアントの捨てるキー、カーソルから画面の外 | 毎 tick の処理が先にアイテムを見て、**同じ tick の後で** `entitySpawn`、`entityItemDrop` の順に届く（捨てるキー 7 回、カーソル 1 回のすべて） |
| 死亡 | `entityItemDrop` が届くが、その時点の体力は 0。2 種類を持って死ぬと、`items` には片方しか入らなかった |
| 持ち物が満杯のときの `/give` | `entityItemDrop` が届く。体力も位置も、投げたときと区別できない |
| ゾンビの戦利品 | `entityItemDrop` の `entity` がゾンビ |
| コマンドで壊したブロック | `entityItemDrop` は届かない |
| 持ち物が満杯のまま作業台を閉じる | 500 ms の間に何も落ちなかった |

- 投げたアイテムは頭の 0.4 下から、視線の向きに 1 tick あたり 0.3 で飛び出す。最初に見えるときは 1 tick 動いた後で、`getVelocity` は動いた量の 0.98 倍だった（向きを変えた 5 通りで、ずれは 0.02 以内）。
- 投げたアイテムをプレイヤーに重ね続けると、投げて 40 tick 後に初めて拾得の通知が出た。

## 実装

[thrown-items.ts](../../../packages/runtime-host/src/thrown-items.ts)。

- `entityItemDrop` で、投げた人の Java の UUID と `PickupDelay` 40 を個体に記録する。体力が 0 のプレイヤーには `Thrower` を付けない。
- 通知だけでは、投げた物を最初に見る tick の関数に間に合わない。通知の来ていないアイテムの `Thrower`・`PickupDelay`・`on origin` を読むときは、上の位置と速度に合うプレイヤーを投げた人とする。
- 関数がその tick に書いた `Thrower` と `PickupDelay` は、後から来る通知で上書きしない。
- ランタイムが `give` を実行した tick の通知は数えない。

## 照合

- シナリオ 2 本は、Java 1.20.4・26.3 の記録と差分なしで一致した（3 回とも）。
- 変換後のワールドで、[接続クライアント](../../../poc/item-thrower/client.ts)が 5 つの向きに捨てるキーで投げた。通知より先に見る最初の tick でも、`Thrower`・`execute on origin`・`PickupDelay` が Java の記録と一致した。

## 限界

- `give` を BE のコマンドのまま動かすコマンドブロックで、渡す相手の持ち物が満杯のときは、あふれた物に `Thrower` が付く（推定）。ランタイムの `give` と同じ tick に投げた物は、最初の tick に関数が読まなければ `Thrower` が付かない（推定）。
- 水中など、投げた最初の tick の速度が変わる場所では、最初の tick に `Thrower` を読めないことがある（推定）。その tick の通知の後は読める。

## 再現

```sh
npx vitest run --config vitest.servers.config.ts poc/item-thrower
probe_dir=$(mktemp -d)
npm install --prefix "$probe_dir" --ignore-scripts bedrock-protocol@3.62.0
NODE_PATH="$probe_dir/node_modules" node poc/item-thrower/observe-client.ts
NODE_PATH="$probe_dir/node_modules" node poc/item-thrower/client.ts # 変換したワールドでの照合
```
