# 擬似プレイヤーで投げる・使う・容器を開ける・殴る・歩く（#1732）

BDS 1.26.71.1、`@minecraft/server-gametest` 1.0.0-beta で 2026-12-27 に測った。根拠の欄の意味は次のとおり。

- **テスト**：[handoff-actions.servers.test.ts](../../../packages/bridge/src/handoff-actions.servers.test.ts) の 2 件目。自作のワールドを変換し、「操作の手順」（[output-validation.md](../../output-validation.md)）で動かす
- **使い捨て**：平地に擬似プレイヤーを 1 人置いた一時的なスクリプト。リポジトリにはない。特記がなければ各 1 回

| 操作 | 結果 | 根拠 |
| --- | --- | --- |
| `dropSelectedItem` | 選んだスタックを丸ごと落とす（ダイヤ 5 個が 1 つのアイテムになる）。素手では false。平地では前へ約 1.7〜2.6 ブロックの所に止まった | 使い捨て |
| `dropSelectedItem` の前にスタックを分ける | 指定した個数だけが落ち、残りは手に残る | テスト |
| `useItemInSlotOnBlock` の戻り値 | 何も起きなくても true（石に棒、ふさがった場所や自分の立つ場所への設置、アドベンチャーで許されない設置）。素手では false で、イベントも出ない | 使い捨て |
| 何かが起きたかの見分け方 | 上の「何も起きない」場合は `beforeEvents.playerInteractWithBlock` だけが出る。設置・染色・樹皮はぎ・ボタン・容器では `afterEvents` も出る | 使い捨て。設置・樹皮はぎ・何も起きない場合はテストも |
| `useItemInSlotOnBlock` の距離 | 約 22 ブロック先にも置けた。届く距離は見ない | 使い捨て |
| アドベンチャーでの設置 | `setCanPlaceOn` に合うブロックの上だけに置ける | 使い捨て |
| `interactWithBlock`・`interact` | 看板の染色、樹皮はぎ、大釜、飾り壺、容器を開けることはできるが、`playerInteractWithBlock` は前後とも出ない。草の道と着火は起きない | 使い捨て |
| before イベントの取り消し | `useItemInSlotOnBlock` は true を返すが、樽は開かない。`interactWithBlock` では取り消しが効かず開く | 使い捨て |
| 開いた樽 | `stopInteracting`、20 ブロック先へのテレポート、歩いて離れる、跳ぶ、しゃがむ、ダメージのどれでも `open_bit` が true のまま | 使い捨て |
| `attackEntity` で弾を殴る | 矢・雪玉・小さい火の玉で true。向きは変わらない | 使い捨て。小さい火の玉が true になることはテストも |
| `attackEntity` でウィンドチャージを殴る | 見ている向きへ 1 ブロック / tick で飛び、1 tick に 0.06 ブロックずつ下がる。止まっている弾（西・北・東から各 2 回）でも、飛んでいる弾でも同じ。はじめ「向きは変わらない」と書いたのは誤り（#1607 で訂正） | 使い捨て。止まっている弾はテストも |
| `attackEntity` でガストの火の玉を殴る | 打ち返せる。火の玉は、擬似プレイヤーが見ている向き（`getViewDirection`）へ飛ぶ | 使い捨て（2 回） |
| `moveToLocation` | 座標はワールドの絶対座標。約 0.2 ブロック / tick で一直線に進み、目標の 0.04〜0.14 ブロック手前で止まる。ハーフブロックには上がり、高さ 1 の段では止まる。止まった所で `jump` すると段を越えて進み続ける | 使い捨て。段と壁はテストも |
| 歩いて感圧板を通る | `redstone_signal` が 1 になった | 使い捨て |
| ピストンの前に立つ | 押されて 0.8 ブロック動く | テスト、使い捨て |
| 作業台を `interactWithBlock` で開く | true。以後に材料や結果の枠を操作する方法はない（[#1023 の型定義の調査](../05-コマンドの意味の違い/1023-custom-crafting-recipes.md)）。`minecraft:cursor_inventory` は読むことと消すことだけができる | 使い捨て、型定義 |
