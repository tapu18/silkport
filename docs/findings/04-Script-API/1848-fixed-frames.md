# 固定（`Fixed`）の額縁（#1848）

Java 26.3、BDS 1.26.71.1、擬似プレイヤーで 2026-12-30 に測った。

- **測定**：[guard.servers.test.ts](../../../poc/item-frame/guard.servers.test.ts) と[結果](../../../poc/item-frame/results.guard.json)
- **照合**：[fixed-frames.servers.test.ts](../../../packages/runtime-host/src/fixed-frames.servers.test.ts) と [Java の記録](../../../packages/runtime-host/src/fixed-frames.java.json)。保存済みと召喚の額縁を変換後のワールドで操作し、Java と比べる

## Java（測定）

| 操作 | `Fixed` | `Invulnerable` だけ | どちらもない |
| --- | --- | --- | --- |
| 使う | 変わらない | 回る | 回る |
| サバイバル・アドベンチャーで殴る | 変わらない | 変わらない | 中身が落ち、次に額縁が落ちる |
| クリエイティブで殴る | 1 回で額縁ごと消える | 中身が消え、次に額縁が消える | 測っていない |
| 支えのブロックを消して 6 秒 | 宙に残る | 落ちる | 落ちる |
| 隣で TNT が爆発 | 残る | 落ちる | 落ちる |

`Fixed` と `Invulnerable` の両方を付けた結果は `Fixed` だけと同じ。`data merge entity … {Fixed:1b}` は次の操作から効き、`data remove … Fixed` で戻る。

## BE で止められる操作（測定）

| 操作 | イベント | 結果 |
| --- | --- | --- |
| サバイバルで中身のある額縁を殴る | `entitySpawn`（落ちたアイテム）、`entityHitBlock` の順。どちらも後のイベントで、`playerBreakBlock` の前のイベントは来ない | **取り消せない**。`entityHitBlock` の時点で中身はもうない |
| クリエイティブで殴る | `playerBreakBlock` の前のイベント | 取り消すと中身も額縁も残る |
| 擬似プレイヤーの `interactWithBlock` | `playerInteractWithBlock` が来ない | 照合ではアイテムを持って使う（`useItemInSlotOnBlock`） |
| 殴る前に `createFromWorld` した写しを `place` する | — | 向きと中身が戻る |

## 実装

- `Fixed` の額縁は、タグがなくても専用エンティティを付ける。
- 使う操作と、クリエイティブ以外で壊す操作は、前のイベントで取り消す。
- サバイバルの一撃は、`entityHitBlock` で写しを置き直し、直前に現れた同じ種類のアイテムを 1 個消す。
- 同じ tick でも、`runInterval`・`system.run` の処理は、落ちたアイテムの `entitySpawn` より先に動くことがある（照合を作る途中のログで見た）。先に中身を戻したときは、後から届いたアイテムを消す。
- クリエイティブの一撃は、BE では先に中身だけが消えるので、取り消してから額縁ごと消す。
- 爆発で消えた額縁は、支えが残れば写しから戻す。支えがなければエンティティだけを残す（見えない）。

照合（3 回流して 3 回とも一致）では、保存済み・召喚の両方で、アドベンチャーとサバイバルの「使う・殴る・続けて殴る・別のアイテムを使う」の後の中身・回転・落ちたアイテムの数が Java と一致した。`Fixed` のない額縁は、回る・中身が落ちる・別のアイテムが入る、が Java と一致した。クリエイティブの一撃、隣の TNT、支えの消失の後の額縁の有無と落ちたアイテムの数も一致した。

## `data` で書き換える行

許諾作品 3 本の関数（`.mcfunction`、18,435 行）で `Fixed` を含む行は `summon` の 33 行だけで、`data` の行は 0 だった。このため `data` での読み書きは対応せず、今の警告のままにする。

## 測っていないこと

- 実クライアントでの見た目（中身が一瞬消えるか、音）と、何も持たずに使ったとき
- 矢などの飛び道具が当たったとき
