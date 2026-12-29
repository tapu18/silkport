# 保存済みのカスタムボスバーの形と、変換後の引き継ぎ（#657）

2026-12-30。Java が保存したワールド（1.20〜26.3 の 22 版、[記録](../23-Java-版別シナリオの記録-216/1786-saved-data-by-version.md)）の `w:bar` を読み、変換後の BDS（版は `tools/servers.json`）でも状態を照会した。

## 保存形式

| 項目 | 1.20〜1.21.4 | 1.21.5〜1.21.11 | 26.1 以降 |
| --- | --- | --- | --- |
| 場所 | `level.dat` の `Data.CustomBossEvents` | 同じ | `data/minecraft/custom_boss_events.dat` の `data` |
| `Name` | JSON の文字列（1.20.2 までは `{"text":"Bar"}`、1.20.3 からは `"Bar"`） | NBT のテキスト | 同じ |
| 非表示（`Visible`） | `0b` を書く | キーを省く | 同じ |
| 登録プレイヤーなし（`Players`） | 空のリストを書く | キーを省く | 同じ |

`Value`・`Max`・`Color`・`Overlay` のキーと型は全版で同じ。形の境目は、1.20・1.20.2・1.20.3・1.20.5・1.21.4・1.21.5・1.21.11・26.1・26.3 の保存値を見比べたもの。

変換器の読み取りは、22 版すべてで同じ値（名前 `Bar`、値 20、最大 50、非表示、`red`、`notched_6`）になる（`packages/bridge/src/saved-data.data.test.ts`）。

## 変換後の状態

`scenarios/convert/saved-bossbars`（Java 26.3）と `saved-bossbars-1-21-4`（Java 1.21.4）で、Java の続きの結果と、変換後の BDS の結果が一致した。

- `bossbar list` の本数と、`get value`・`max`・`visible` の値が同じ。`execute store` で入れた負の最大値も残る
- 保存と同じ色・区切り・名前・表示の `set` は、Java と同じく「変化なし」で失敗する。保存済みの ID への `add` も失敗する

## 移らないもの

登録プレイヤーは UUID で保存される（[#949 の実測](949-bossbar.md)）。ランタイムはプレイヤーを名前で識別するため移さず、人数を変換レポートに出す。

2026-12-30 時点の許諾作品 3 本（`worlds/`）の `level.dat` では、`CustomBossEvents` はどれも空だった。
