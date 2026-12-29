# 代わりの定義の候補を、アドベンチャーモードの擬似プレイヤーで押した結果（#1901）

BDS 1.26.71.1 で 2026-12-29 に測った（3 回とも同じ）。**実クライアントでの見え方と操作は測っていない。** 所有者の見比べ（#1902）で確かめる。

1×1 の `interaction` の候補を壁の前に置き、2 ブロック手前から `interact()`（頭からの光線）で押した。「壁に色ガラスを使う」は、`can_place_on` を付けた色ガラスを `useItemInSlotOnBlock` で候補の後ろの壁に使った結果。

| `runtime_identifier` | 素手で押す | 色ガラスを持って押す | 壁に色ガラスを使う |
| --- | --- | --- | --- |
| `shulker_bullet` | 押せる | 押せる | 候補と同じマスに置ける |
| なし | 押せる | 押せる | 置けない |
| `llama_spit` | 押せる | 押せる | 置ける |
| `balloon` | 押せる | 押せる | 置ける |
| `shulker_bullet` と、空のクライアント定義（リソースパック） | 押せる | 押せる | 置ける |
| 個体なし（対照） | — | — | 置ける |

- 「押せる」は、定義の `minecraft:interact` のイベントが届いたこと。製品が使う `playerInteractWithEntity` は、擬似プレイヤーでは届かない（#490 と同じ）
- したがって、所有者の「色ガラスが置けないっぽい」（#1903）は、擬似プレイヤーでは再現していない
- `text_display` の候補 10 個（`runtime_identifier`、1000 ブロック下の当たり判定、`always_show`、空のクライアント定義の組み合わせ）は、保存して読み込み直した後も、位置と名札の文字が残り、コンテンツエラーは 0 件だった。文字が画面に出るかは BDS ではわからない

根拠：[stand-in-looks.servers.test.ts](../../../poc/stand-in-looks/stand-in-looks.servers.test.ts)、[results.json](../../../poc/stand-in-looks/results.json)。並べ方は [README](../../../poc/stand-in-looks/README.md)。
