# 銅ゴーレムの召喚・保存個体の `weather_state` と `next_weather_age`（#1188）

Java 26.3、BDS 1.26.71.1、安定版 `@minecraft/server` 2.11.0 で 2027-01-01 に測った。固定版を上げた Java 26.4.1 でも、下の 2 つのテストは 26.3 の記録と一致した（#994）。動いている個体の読み書きは [#1179](1179-copper-golem-noai-weather.md)、像になる条件は [#1292](1292-copper-golem-statue-block.md) にある。

- **Java**：[initial-weather.servers.test.ts](../../../poc/copper-golem/initial-weather.servers.test.ts) と[結果](../../../poc/copper-golem/results.initial-weather.json)
- **Java と BDS の照合**：[copper-golem-initial.servers.test.ts](../../../packages/runtime-host/src/copper-golem-initial.servers.test.ts) と [Java の記録](../../../packages/runtime-host/src/copper-golem-initial.java.json)

## Java の値の読み方

| NBT | 召喚した tick | 5 tick 後と、保存・再起動の後 |
| --- | --- | --- |
| `weather_state` の 4 段階 | その値 | 同じ |
| `weather_state` が `"rusty"`・`"Exposed"`・`"minecraft:exposed"`・`2` | `unaffected` | 同じ |
| `next_weather_age` なし・`-1L`・文字列 | `-1L` | 今の時刻から 50 万〜55.2 万 tick 後の時刻（個体ごとに違う） |
| `next_weather_age` が `-2L`・`-2`（蝋を塗った個体） | `-2L` | 同じ。段階も進まない |
| `next_weather_age` が `-2.9d`・`-3L` | `-3L`（小数は切り捨て） | 過ぎた時刻として扱い、段階が 1 つ進む |
| `next_weather_age:1L`（過ぎた時刻） | `1L` | 段階が 1 つ進み、次の時刻を引き直す |
| `next_weather_age:999999999L` | その値 | 同じ |

床に置いた `oxidized` の 16 体は 3,000 tick の間に全部いなくなり（像になる）、蝋を塗った 16 体は 1 体も減らなかった。

## BDS で再現したこと

段階は [#1179](1179-copper-golem-noai-weather.md) の `writeGolemWeather` で、蝋は BE の定義にあるイベント `minecraft:wax_on` を召喚イベント（`spawnEvent`、`summon` の第 5 引数）に渡して付ける。召喚した後に同じ tick で `triggerEvent` すると、蝋は付くが、酸化のタイマーの成分グループが残った（既定の召喚イベントが後から付けるためと推定）。

| 項目 | 結果 |
| --- | --- |
| 段階と蝋（`minecraft:oxidation_level`・`minecraft:is_waxed`） | 保存個体・関数の召喚・表示エンティティの乗客の各 11 体が、召喚の 2 tick 後も再起動の後も Java の値と一致した |
| 召喚と同じ関数の中での `weather_state` の読み取り | 11 体とも Java と同じ |
| 蝋を塗って召喚した個体を、同じ関数で `oxidized` にする | 段階は `oxidized` になり、像になる成分グループは付かない |
| 酸化のタイマー（保存された個体の `definitions`） | 蝋のない個体は `minecraft:copper_oxidizing`を、`oxidized` は `minecraft:becoming_statue` を持ち、蝋を塗った個体はどちらも持たない |
| 床に置いた `oxidized` の保存個体・召喚 各 8 体 | 蝋のない 8 体は全部がいなくなり、蝋を塗った 8 体は全部残った |

## 合わせないこと

次に酸化する時刻は BE のタイマー（定義では 25,200〜27,600 秒）に任せる。再配置と召喚のたびに初めから数えるので、Java で残り時間が少なかった保存個体は、Java より遅く次の段階になる。`summon` で時刻を指定した行には近似の警告を出す。保存個体は蝋がなければ必ず時刻を持つため、警告しない。
