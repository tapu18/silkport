# 1.21.1 以前の容器の鍵 `Lock`（#1089）

Java 1.20.4・1.21.1（Fabric Carpet）と BDS 1.26.71.1 で 2026-12-30 に測った。1.21.2 以降の `lock` は[別の記録](1031-container-lock.md)にある。

根拠の欄の意味は次のとおり。

- **Java**：[legacy.servers.test.ts](../../../poc/container-lock/legacy.servers.test.ts) と結果（[1.20.4](../../../poc/container-lock/results.java.1.20.4.json)、[1.21.1](../../../poc/container-lock/results.java.1.21.1.json)）。2 つの版の結果は、1.21.1 だけで測った `item_name` の行を除いて同じ
- **シナリオ**：[container-lock-names.json](../../../scenarios/convert/container-lock-names.json)。1.21.1 の記録と、変換後の BDS を比べる
- **変換**：[container-lock.servers.test.ts](../../../packages/runtime-host/src/container-lock.servers.test.ts)。1.21.1 で保存したワールドを変換し、BDS の擬似プレイヤーで右クリックする

## 一致の規則

利き手のアイテムの `custom_name`（1.20.4 は `display.Name`）を文字だけにして、`Lock` と完全に一致すれば開く（Java）。

| `Lock` | 利き手のアイテム | 開くか |
| --- | --- | --- |
| `x` | 名前が `"x"`、`{"text":"x"}`、`["x"]`、赤い `x`、`extra` に入れた太字の `x` | 開く |
| `x` | 名前が `X`、`x` の後に空白、文字として `§cx` | 開かない |
| `x` | 素手、名前なし、`item_name` が `x`、題が `x` の記入済みの本、オフハンドだけに `x` | 開かない |
| `Stick` | 名前を付けていない棒 | 開かない |
| `Stone` | 名前が `{"translate":"block.minecraft.stone"}` | 開く。サーバーの英語の訳と比べる |
| `§cx` | 文字として `§cx` | 開く。赤い `x` では開かない |
| 空文字列 | 素手、名前なし | 開く。`Lock` は保存されない |

大きいチェストは、片側だけに `Lock` があっても、どちらの右クリックでも鍵が要る（Java、変換）。

## コマンド

| 操作 | 結果 | 根拠 |
| --- | --- | --- |
| `Lock` に別の文字列を書く（`set value`・`set from`・`set string`・`merge`） | 成功する。同じ値をもう一度書くと失敗する | Java、シナリオ |
| `Lock` に `""`・数・compound を書く | 成功し、鍵がなくなる。もう一度書いても成功する | Java、シナリオ |
| `Lock merge value {…}`・`Lock append value …` | 失敗し、鍵は残る | Java、シナリオ |
| `data remove … Lock` | 鍵があれば成功、なければ失敗 | Java、シナリオ |
| 小文字の `lock` を書く | 成功するが、何も変わらない | Java、シナリオ |
| `execute store … Lock` | 数になるので、鍵がなくなる | Java |
| 向きが変わる `setblock`・`fill`（NBT なし） | 鍵は残る | Java、シナリオ |
| 向きが変わる `setblock …{Items:[]}` | 鍵は消える | Java、シナリオ |
| `setblock … destroy`・別の種類のブロック | 鍵は消える | Java、シナリオ |
| **同じ状態のブロックへの `setblock …{…}`** | **失敗し、NBT は何も変わらない** | Java、シナリオ |
| `clone` | 鍵が写る | Java、シナリオ |

`Lock` を持つ種類は、チェスト、トラップチェスト、樽、ホッパー、ディスペンサー、ドロッパー、かまど、溶鉱炉、燻製器、醸造台、シュルカーボックス、ビーコン（Java）。エンダーチェスト、ジュークボックス、書見台、飾り壺、彫刻された本棚では、命令は成功しても残らない（Java）。

同じ状態のブロックへの `setblock …{…}` は、1.21.4 まで失敗し、1.21.5 から NBT を書いて成功する（Java）。`Items` でも同じ。ランタイムも、1.21.4 以前の作品では失敗させる。

## 新しい版で開いたワールド

1.21.1 で保存した `Lock:"a"` を 26.3 で読み込むと、`lock:{components:{"minecraft:custom_name":'"a"'}}` になる（Java）。JSON で書いた名前がそのまま残り、26.3 はこれを引用符を含む 3 文字の名前と読む。このため、名前が `a` のアイテムでは開かなくなる（推定。鍵の値と [26.3 の規則](1031-container-lock.md#値)から）。

Java はチャンクを読み込むまで直さないので、新しい版のワールドにも古い形が残る。変換器は、ワールドの版が 1.21.2 以降なら同じ形に直す。1.21.2〜1.21.4 への版上げは測っていない。JSON の名前を読む版なので、名前が `a` のアイテムで開くとして扱う（推定）。

## BE での再現

- 保存済みの `Lock` は表に入れ、`data`・`setblock` で付けた `Lock` と同じようにパックが持つ。再起動後も残る（変換）。
- BE のアイテムの名前は、色や太字を `§` の記号で持つ。記号を除いた文字と `Lock` を比べる（変換）。このため、文字として `§cx` と書いた名前は、BE では赤い `x` と区別できず、`x` の鍵も開ける。
- `translate` の名前は、BE では訳した文字にならないため、`Stone` のような鍵を開けない（推定。変換後の名前から）。
- `item_name` から付いた名前では開かない（変換）。

## 許諾作品

登録済みの 3 作品（[許諾台帳](../../world-permissions.md)）には、保存済みの `Lock` も、コマンドブロックと関数の `Lock` もない（手元で数えた）。
