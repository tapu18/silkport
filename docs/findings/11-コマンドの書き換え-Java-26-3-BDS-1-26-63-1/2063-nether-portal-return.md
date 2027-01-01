### `allow_entering_nether_using_portals = false` とネザーポータル（#2063）

2027-01-01 に Java 26.3（Carpet の偽プレイヤー）と BDS 1.26.71.1（擬似プレイヤー）で測った。根拠は `packages/runtime-host/src/nether-portals.servers.test.ts`。

| 事実 | 値 |
| --- | --- |
| Java で `false` のとき、ポータルの中に立ち続けたプレイヤー | サバイバル（120 tick）・クリエイティブ（20 tick）ともオーバーワールドに残る |
| Java で `false` のとき、ポータルの中のプレイヤーを `execute in minecraft:the_nether run tp` で送る | ネザーへ移る。ルールはコマンドに効かない |
| BDS で、ネザーへ移ったプレイヤーをランタイムの次の実行で元の位置へ `tryTeleport` する | 戻る。ネザーにいたのは 1 tick だけで、同じポータルの中に立ち続けても、そのときの測定（サバイバルで計 200 tick）では再び移らなかった |
| BDS で、戻した後にポータルを出て入り直す | また移り、また戻せる（サバイバル） |

画面が切り替わって見えるかは、実際のクライアントで確かめていない（未確認）。BE のポータルがネザー側に作る構造物も調べていない。
