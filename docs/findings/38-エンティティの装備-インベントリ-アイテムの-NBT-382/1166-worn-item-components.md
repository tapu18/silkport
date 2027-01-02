# 防具立て・モブの装備と、エンティティの容器の成分（#1166）

Java 26.3 と BDS 1.26.71.1 で 2027-01-01 に測った。固定版を上げた Java 26.4.1 でも、シナリオの記録は 26.3 と同じ値で、BDS の結果も一致した（#994）。

| 根拠 | 確かめたこと |
| --- | --- |
| [poc/stand-equipment](../../../poc/stand-equipment/stand-equipment.servers.test.ts)（[結果](../../../poc/stand-equipment/results.json)） | 防具立ての装備が個体から離れるときの BE の動き |
| [`datapack/worn-item-components`](../../../scenarios/datapack/worn-item-components.json)（[Java の記録](../../../scenarios/datapack/worn-item-components.java.json)） | 保存済み・召喚した装備の条件判定、コピー、書き込み、容器の中身が Java と一致する |
| [`worn-items.servers.test.ts`](../../../packages/runtime-host/src/worn-items.servers.test.ts) | 取り外した・落ちた装備に成分が戻る。再起動の後も読める |

## BDS の動き

- `replaceitem` で渡した損傷値は、`hasitem` の `data` で正確に比べられる（損傷 7 の兜は `data=7` だけに一致し、0 と 8 には一致しない）。
- 空の手で防具立てを右クリックすると、頭の兜が手に移る。`replaceitem` で着けた品なので、動的プロパティはない。主手の剣は、空の手では取れない。
- 別の兜を持って右クリックすると入れ替わる。同じ種類でも損傷値が違えば入れ替わり、種類・損傷値とも同じで成分もない品どうしでは何も起きない。
- 紙 5 枚を持って右クリックすると、1 枚だけが防具立ての主手に入る。
- 攻撃・爆発・`Entity.kill()` で壊すと、`beforeEvents.entityRemove` の後、同じ tick のうちに装備が 1 個ずつ `entitySpawn` で現れる。損傷値は残る。
- 模擬プレイヤーの `interactWithEntity` は `playerInteractWithEntity` を発火しない（#490 と同じ）。

## 対処

- ランタイムは、変換・`summon`・`item replace`・`loot replace`・`data` で持たせたスタック全体を、エンティティの動的プロパティ `je2be:equipment` にスロットごとに残す（`packages/runtime-host/src/worn-items.ts`）。読むときは、`hasitem` で同じ種類・個数・損傷値の品がまだあることを確かめる。モブの防具は使うと傷むので、防具立て以外では損傷値の増加だけを許して記録を合わせる。
- 防具立てから取り外した品と、壊れて落ちた品は、成分のない写しを元のスタックに置き換える。
- チェスト付き・ホッパー付きトロッコ、チェスト付きボートの `Items` と、村人・ピグリンの `Inventory` は、落下アイテムと同じ読み方で復元する。

## BE に残る差

- 着けている間のエンチャントの働き、モデル、光沢は再現しない。変換レポートに出す。
- 本、中身のあるバンドル・シュルカーボックス、染めた革の防具、色や柄のある旗は、コマンドで持たせる行が失敗する。
- モブが自然に持っていた・拾ったアイテムは、種類と個数しか読めない。
- 成分だけが違う同じ種類・損傷値の兜を、成分のない品と右クリックで入れ替える操作は、BE では何も起きない。
- 実クライアントの右クリックから `playerInteractWithEntity` が届いて成分が戻ることは、ヘッドレスでは確かめられない。テストは、届いた後の処理を直接呼んでいる。
