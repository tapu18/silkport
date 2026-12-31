# まとまらない落下アイテム（#2022）

Java 26.3 は、`PickupDelay: 32767` か `Age: -32768` の落下アイテムを、近くの同じアイテムとまとめない。BE がまとめる条件を BDS で測り、まとめさせない方法を確かめた。

## BE がまとめる条件

根拠は [poc/item-merge](../../../poc/item-merge/item-merge.servers.test.ts) と[結果](../../../poc/item-merge/results.json)。リンゴ 2 体を、最大 60 tick 見た。

| 条件 | 結果 |
| --- | --- |
| 時機 | 同時に出した 2 体は 26 tick 後に 1 体。40 tick 遅れて出した個体は、その 11 tick 後（先の個体を出してから 51 tick 後） |
| 水平の距離 | 0.7 ブロックまでまとまり、0.8 ブロックからまとまらない |
| 上下の距離（浮かせた個体） | 0.5 ブロックでまとまり、1 ブロックではまとまらない |
| 個数 | 違ってもまとまる。合計 64 はまとまり、65 は 2 体のまま（分けて詰めない） |
| エンティティの名前・タグ・動的プロパティの違い | まとまる |
| 中身の名前・説明・隠した説明（`{translate:"§r",with:[…]}`）・`keepOnDeath`・`lockMode`・`canPlaceOn` の違い | まとまらない |
| `canDestroy` の順だけの違い | まとまる |

まとまるかどうかは中身で決まり、エンティティ側の値では止められない。

## まとめさせない方法

中身の隠した説明に、個体ごとに違う印を入れる。

| 確かめたこと | 根拠 |
| --- | --- |
| 個数・`Item`・`PickupDelay`・`Age`・スコア・`nbt=`・`execute if items` が Java と一致する。値を後から書いた個体と、再起動の後も同じ | シナリオ [`datapack/unmerged-items`](../../../scenarios/datapack/unmerged-items.json) |
| `Item` を写した個体と、中身を写した容器には印が残らない | 同上（`copy`・`chest`） |
| ホッパーに入った 2 体は、Java と同じ 1 つの重なりになる | 同上（`h`） |
| 保存された個体もまとまらない | シナリオ `datapack/saved-dropped-items` |
| プレイヤーが拾うと、イベントと同じ tick に持ち物から印を消せる。持っていた同じアイテムと重なり、説明は残る | `poc/item-merge` の `pickup`、`packages/runtime-host/src/dropped-item-write.servers.test.ts` |

プレイヤーは擬似プレイヤーで測った。
