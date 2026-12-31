## 使用頻度の低い命令の BE の受け皿（#388）

Java 26.3 と BDS 1.26.71.1（2026-12-30）。BE は [`bedrock.servers.test.ts`](../../../poc/low-frequency-commands/bedrock.servers.test.ts) で、変換後のランタイムと同じ Script の `runCommand` と API から試した（[結果](../../../poc/low-frequency-commands/results.bedrock.json)）。Java は [`java.servers.test.ts`](../../../poc/low-frequency-commands/java.servers.test.ts) で成否・結果の値・メッセージを記録した（[結果](../../../poc/low-frequency-commands/results.java.json)）。形ごとの方式は[台帳の上書き](../../compatibility-verdicts.jsonl)（`issue: 388`）にある。

BE の `runCommand` から得られるのは成功件数だけで、下の「結果の値」はそのまま `execute store result` に入る値を指す。

### BE にない命令

`worldborder`・`tick`・`trigger`・`dialog`・`waypoint`・`swing`・`stopwatch`・`fillbiome`・`posteffect`・`defaultgamemode`・`teammsg`（`tm`）と、引数のない `difficulty` は、BE では構文エラーになる。

### 時刻・天候・難易度

| 操作 | Java | BE |
| --- | --- | --- |
| 30000 から `time set minecraft:day`・`minecraft:midnight` | 49000・42000 へ進む | 同じ |
| 30000（ちょうど noon）で `time set minecraft:noon` | 失敗し、時刻は変わらない | 成功し、時刻は変わらない |
| `time pause`・`time resume` | 成功。既にその状態なら失敗 | 成功（既にその状態のときは試していない）。`pause` 中は `getAbsoluteTime` が 10 tick 進まなかった |
| `time of minecraft:overworld add・pause・resume・query time` | 成功（`query` だけ確認） | 成功 |
| `time of minecraft:the_end query time` | 成功 | 成功件数 0。`World.getClock` も見つからないと例外を出す |
| `time rate 2` | 成功 | 構文エラー |
| 30000 で `time query minecraft:day`・`… repetition`・`minecraft:moon` | 6000・1・30000 | `minecraft:day` は構文エラー |
| 同じ難易度への `difficulty` | 失敗 | 成功 |
| 難易度を変えたとき、照会したときの結果の値 | 0、難易度の番号（easy は 1、hard は 3） | 1、構文エラー（`World.getDifficulty` では読める） |
| `weather rain 100`・`weather rain` の結果の値 | 100・-1 | 1・1 |

### 音とメッセージ

- BE の構文は `stopsound <プレイヤー> [音]`。`* <音>` は構文エラー。`stopsound <プレイヤー> master` と、存在しない音の名前は成功件数 1 になる。対象のプレイヤーがいなければ、Java も BE も 0。
- `Player.stopMusic` と、`playSound` が返す `SoundInstance.stop` は例外なく動いた。聞こえ方は確かめていない。
- `msg`・`tell`・`w` は、BE でもプレイヤーがいれば 1、いなければ 0。`me` も成功する。本文にセレクタを書いても成功する。

### `spreadplayers`

- BE の構文は `spreadplayers <x> <z> <間隔> <範囲> <対象> [maxHeight]`。Java の引数順は構文エラー。
- 豚 3 体は、範囲と間隔を守り、ブロックの中央で最も高いブロックの上に置かれた。屋根（y=-50）がある所で `maxHeight` を -55 にすると、屋根の下の床に置かれた。
- 結果の値は、Java が散らした数（3）、BE が 1。対象がなければどちらも 0。
- 間隔 5・範囲 5 は、Java では成功し、BE では 0 だった。
- Java は範囲 1 未満を構文エラーにする。
- 高さの境界・中心の小数・足場にするブロックは [#1941](1941-spreadplayers.md) で測った。

### `enchant`

- BE も Java も、プレイヤーとゾンビが持つ鉄の剣に `sharpness` を付けた。上限を超えるレベル、合わない道具、素手はどちらも失敗する。
- BE は名前空間付きの ID（`minecraft:sharpness`）と `sweeping_edge`・`sweeping` を構文エラーにする。

### `locate` と `place`

- `locate biome` は、BE では名前空間が要る（`minecraft:plains` は成功、`plains` は構文エラー）。Java の結果の値は距離で、BE からは取れない。
- `place template` は BE にない（データパックの構造物は [#950](950-place-template.md) で書き換え済み）。
- `minecraft:oak` は BE のフィーチャーにない。Java では成功する。
- `place structure minecraft:trial_chambers` は BE の命令では成功件数 0、同じ位置の `StructureManager.placeJigsawStructure` では置けた。置かれる範囲は実行ごとに変わる（同じ位置でも、手元と CI で範囲が違った）。`minecraft:village_plains` は API でも「Invalid structure name」になる。

### API だけの受け皿

- ゾンビを指す色付きの `EntityWaypoint` をプレイヤーの `locatorBar` に足し、色を変えられた（上限 256）。
- `Entity.playAnimation` はゾンビで例外なく動いた。
- `UIManager.closeAllForms` は例外なく動いた。擬似プレイヤーではフォームの応答が返らないため、閉じたことは確かめていない。
- `Player.setGameMode` は擬似プレイヤーのモードを変えた。
- 固定版の型定義（`@minecraft/server` 2.11.0）には、tick の速さ・停止、バイオームの書き込み、画面効果のシェーダーに当たる項目がない。
