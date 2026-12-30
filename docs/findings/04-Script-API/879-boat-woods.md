# ボートの木の種類（#879）

BDS 1.26.71.1 で 2026-12-30 に測った。根拠は [poc/boat-woods](../../../poc/boat-woods/bedrock.servers.test.ts)（値は [results.bedrock.json](../../../poc/boat-woods/results.bedrock.json)）と、Java 26.3 の記録と照合したシナリオ [convert/boat-woods](../../../scenarios/convert/boat-woods.json)。実クライアントでの見た目は確かめていない。

## BE の持ち方

- エンティティの種類は `minecraft:boat` と `minecraft:chest_boat` の 2 つだけ。木の種類は、保存データの `Variant`（整数）で決まる。
- 構造物（`.mcstructure`）に `Variant` を書いたボートを置くと、壊したときに次のアイテムを落とした。Java 26.3 の 22 種類がすべてそろう。

| `Variant` | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 木 | oak | spruce | birch | jungle | acacia | dark_oak | mangrove | bamboo（イカダ） | cherry | pale_oak | poplar |

- 11 と 12 はオークを落とした。
- ディスペンサーから 22 種類のアイテムを出すと、`boat` か `chest_boat` になり、壊すと元のアイテムに戻った。

## script から見えるもの

- `minecraft:variant` コンポーネントはなく、`localizationKey` もどの木でも `entity.boat.name`・`entity.chest_boat.name` だった。生きているボートの木の種類を読む方法は、この 2 つでは見つからなかった。
- `summon` と `spawnEntity` で作ると、オークになる（[#964](../05-コマンドの意味の違い/964-summon-types.md)）。

## 変換での扱い

- オーク以外は、木ごとの構造物から置き、木の種類をエンティティの動的プロパティに残す。コマンドの召喚、`execute summon`、保存された個体の再配置で同じ。
- ランタイムは、動的プロパティから `minecraft:birch_boat` などの Java の種類に戻す。`type=`、種類のタグ、述語、`name=` が Java と一致した。`kill`・`tag`・`tp`・`damage` の対象もランタイムで選ぶ。
- 動的プロパティのないボートはオークとして扱う。プレイヤーやディスペンサーが置いたボートがこれに当たり、`tag=` のない `type=oak_boat` などには `CHAIN_BOAT_SELECTOR`・`DP_BOAT_SELECTOR` の注意を出す。
- Java 1.21.1 以前のワールドでは、`Type` の木で置き、種類は `boat`・`chest_boat` のままにする（[convert/boat-type-1-21-1](../../../scenarios/convert/boat-type-1-21-1.json) を 1.21.1 の記録と照合）。
