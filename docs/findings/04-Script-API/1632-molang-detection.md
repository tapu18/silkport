# Molang で検知した状態がスクリプトに届くまで（#1632）

BDS 1.26.71.1、`@minecraft/server` 2.13.0-beta、2026-12-31。根拠は [poc/molang-detect](../../../poc/molang-detect/molang-detect.servers.test.ts) と[結果](../../../poc/molang-detect/results.json)。各状態のオンとオフを 6 回ずつ切り替え、6 回とも同じ tick 数だった。テストは 3 回流して同じ結果になった。

## 方法

ビヘイビアーパックのエンティティ定義に、Molang の問い合わせで状態を移るアニメーションコントローラーを足す。状態に入るときと出るときに、次の 3 つの道で知らせる。

- 印: `/tag @s add|remove`
- 通知: `/scriptevent`
- プロパティ: `@s <イベント>` から `set_property`

プレイヤーは、固定版の BDS に入っている `minecraft:player` の定義に足した（定義はリポジトリに写さず、テストのときに読む）。代替エンティティは、`je2be:marker` と同じ部品と `runtime_identifier` を持つ `probe:stand_in` を使った。プレイヤーは擬似プレイヤーで、実クライアントでは測っていない。

## 届くまでの tick 数

スクリプトが状態を変える操作をした tick を 0 とし、値が変わったのを次のどの tick で読めたかを示す。

| 対象 | 状態（問い合わせ） | Script API の値 | タグ | `scriptevent` | プロパティ |
| --- | --- | ---: | ---: | ---: | ---: |
| プレイヤー | 盾を構える（`query.blocking`） | 直接読む値がない | 1 | 1 | 2 |
| プレイヤー | 溶岩の中（`query.is_in_lava`） | 直接読む値がない | 1 | 1 | 2 |
| プレイヤー | 水の中（`query.is_in_water`） | 1（`isInWater`） | 1 | 1 | 2 |
| プレイヤー | 滑空（`query.is_gliding`） | 0（`isGliding`） | 1 | 1 | 2 |
| プレイヤー | スニーク（`query.is_sneaking`） | 0（`isSneaking`） | 1 | 1 | 2 |
| 代替エンティティ | 溶岩の中（`query.is_in_lava`） | 直接読む値がない | 1 | 1 | 2 |
| 代替エンティティ | 水の中（`query.is_in_water`） | 1（`isInWater`） | 1 | 1 | 2 |
| 代替エンティティ | 燃え始める（`query.is_on_fire`） | 0（`minecraft:onfire`） | 1 | 1 | 2 |
| 代替エンティティ | 火が消える（`query.is_on_fire`） | 1（`minecraft:onfire`） | 2 | 2 | 3 |

- 試した問い合わせはどれも、サーバー側のコントローラーで動いた。
- タグと `scriptevent` は同じ tick に届く。プロパティはさらに 1 tick 遅い。
- Script API の値より早く届いたものはない。同じ tick か、1 tick 後になる。
- `minecraft:player` の定義を上書きしたパックでも、擬似プレイヤーは参加し、上の操作ができた。

## モブの攻撃対象

攻撃対象を選ぶ行動を持つ独自のモブ `probe:hunter` を 2 体、30 ブロック離して置き、それぞれの近くに牛を出した。比べる値は、ベータ API の `Entity.target`。安定版 2.11.0 にこのプロパティはない。

| 方法 | わかること | `Entity.target` が変わってから |
| --- | --- | --- |
| コントローラーの `query.has_target` | 対象がいるかどうか | タグと `scriptevent` は 1 tick 後、プロパティは 2 tick 後 |
| `minecraft:environment_sensor` のフィルター `has_target` から、`queue_command` を `self` と `target` の順に実行 | どのモブが、どのエンティティを狙っているか | 同じ tick |

- 2 番目の方法では、狙うモブと狙われた牛の `scriptevent` が、必ず続けて届いた。6 回とも 2 体の組を取り違えず、`Entity.target` と一致した。
- 対象がいる間は毎 tick 届く。
- バニラのモブの定義を上書きしては試していない。
