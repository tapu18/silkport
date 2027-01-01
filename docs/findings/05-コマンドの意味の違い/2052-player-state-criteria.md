# プレイヤーの状態を映す評価基準（#2052）

Java 26.3 と BDS 1.26.71.1。`health`・`food`・`level`・`armor` は [`player-criteria.servers.test.ts`](../../../packages/runtime-host/src/player-criteria.servers.test.ts) で、Java で保存したワールドを変換し、同じ操作の後にスコアが変わった時点と値を比べた。Java は素の接続のプレイヤー、BDS は GameTest の擬似プレイヤー。BE の API の値は [`poc/player-criteria`](../../../poc/player-criteria/results.json)。

## Java が書く時点

- 変わった値を最初に読むのは、どの操作でも次の tick の `#minecraft:tick` の関数だった。操作した関数の次の行、同じ tick のコマンドブロック、`schedule` の関数は前の値を読む。tick 関数から操作しても、コマンドブロックが呼ぶ関数から操作しても同じ。
- 書くのは、前の tick から変わった値だけ。オンライン中に作った目的変数と `reset` したスコアは、次に値が変わるまで空のままだった。
- 参加した直後と復帰した直後は、変わっていない値も書く。

| 操作 | Java のスコア |
| --- | --- |
| `damage 3` → `damage 0.5` → `damage 0.6`（体力 20 から） | 17 → 17 のまま → 16（切り上げ） |
| 体力 15.9 で `absorption`（4）→ `damage 1.5` → `absorption` を付け直す | 20 → 19 → 20（吸収を含む。付け直しは足さず 4 に戻る） |
| `max_health` を 10 に下げる → 20 に戻す | 10 → 変わらない |
| `experience add` の 3 levels → 40 points → -30 points | `level` 3 → 5 → 3 |
| 鉄のチェストプレート → ダイヤのヘルメット → 防御力の基礎値 2.5 | `armor` 6 → 9 → 11（切り捨て） |
| `kill` → 復帰 | `health`・`armor` が 0 → `health` 20・`food` 20・`level` 0 |

`xp` と `air`、下の「読み取り専用」の Java の結果は [`results.java.json`](../../../poc/player-criteria/results.java.json)（`java.servers.test.ts`）。

| 操作 | Java のスコア |
| --- | --- |
| `experience add` の 5 points → 3 levels → 20 points → `set 2 levels` → `set 0 points` → `add -4 points` → `add -100 levels` | `xp` 5 → 5 → 25 → 25 → 25 → 21 → 0 |
| 水に入る → 出る | `air` が毎 tick 1 ずつ減り、出ると 4 ずつ 300 まで戻る |

## 読み取り専用

6 個とも、コマンドでは書けない（Java の応答は `Scoreboard objective '…' is read-only`）。

| 命令 | Java | BE のランタイム |
| --- | --- | --- |
| `players set`・`add`・`remove`・`operation`（対象） | 失敗し、値は変わらない。関数は次の行へ進む | 同じ |
| `players get`・`reset`・`display name`、`operation` の相手（`=` など） | できる。空のスコアを相手にすると 0 を作る | 同じ |
| `execute store … score` | 値は変わらず、空なら 0 を作る。例外で関数全体が止まる | 値は同じ。関数は次の行へ進む |
| `operation … ><` の相手 | 対象だけを書き換え、例外で関数全体が止まる | 値は同じ。関数は次の行へ進む |

## BE で読めるもの

| 基準 | BE の値 | 判定 |
| --- | --- | --- |
| `health` | `minecraft:health` の `currentValue`。小数も持つ（20 に 3・0.5・0.6 のダメージで 15.9）。吸収は含まない | 対応 |
| `food` | `minecraft:player.hunger` の `currentValue`。整数 | 対応 |
| `level` | `Player.level`。死亡しても復帰まで残る | 対応 |
| `armor` | `minecraft:equippable` の `totalArmor`。革・鎖・銅・鉄・金・ダイヤ・ネザライトの 4 部位の値は、Java 26.3 のアイテム定義（`servers/reports-26.3`）と全部同じ | 対応 |
| `air` | `minecraft:breathable` の `totalSupply` は、水に入る前、10 秒後、溺れて体力が減った後のどれも 15。ほかの成分にも残りの酸素はない | 未対応 |
| `xp` | `getTotalXp()` はレベルとレベル内のポイントから計算した値。`addLevels(5)` だけで 55 になる（[`poc/experience`](../../../poc/experience/results.json)）。Java の累計はレベルの増減では変わらない | 未対応 |

吸収の残りは読めないので、`effectAdd` の強さから始め、`entityHurt` の `damage`（吸収される前の値）を引いて数える。

- BDS は、`absorption` を付け直すたびに残量へ足す。4 のうち 3 を受けてから付け直すと 5 になった（長さが同じ・長い・短い、どれでも）。強さを 1 上げると 9。先に効果を消してから付けると 4。Java は足さない。
- 付け直しでは `effectAdd` が出ない。効果の残り時間が延びたことで見つける。短い効果での付け直しは、残り時間も変わらないため見つけられない。
- スコアは Java の規則（残量と新しい量の大きいほう）で数える。付け直した後の BE のプレイヤーは Java より多く吸収するため、その吸収が切れるまでスコアと体力がずれる。

## 確かめていないこと

- BE のコマンドのまま残ったコマンドブロックが、これらの目的変数へ `scoreboard players set` などで書く場合。BE の目的変数は読み取り専用ではない。
- 1.20.3 より前の Java での、読み取り専用のスコアへの `execute store` と `><`。
- `minecraft:attribute_modifiers` 成分で防御力を変えたアイテム。
