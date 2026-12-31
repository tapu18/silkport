# 投射物とポーションの召喚（#1213）

Java 26.3 と BDS 1.26.71.1 で測った。値は [`poc/summon-projectiles`](../../../poc/summon-projectiles)（`results.java.json`・`results.bedrock.json`）、製品の照合はシナリオ [`datapack/summon-projectiles`](../../../scenarios/datapack/summon-projectiles.json)（関数・再起動）と [`convert/legacy-summon-potion`](../../../scenarios/convert/legacy-summon-potion.json)（Java 1.21.4 の `potion`、コマンドブロック）。「手元」は 1 回だけの測定で、リポジトリに残していない。

| 種類 | 扱い |
| --- | --- |
| `small_fireball`・`dragon_fireball`・`wither_skull` | `fireball` と同じく、BE の定義を召喚できるようにした写しに置き換えて出す |
| `breeze_wind_charge` | 1 体だけ入れたストラクチャーから出す |
| `ender_pearl` | エンダーマイトを出さない成分に切り替えられる、定義の写しで出す |
| `eye_of_ender`・`lingering_potion`・`llama_spit` | ストラクチャーから出し、軌道をランタイムが Java の規則で動かす（`ender_pearl`・`splash_potion` も） |
| `potion`（1.21.4 以前） | `Item` の `id` が `lingering_potion` なら `lingering_potion`、ほかは `splash_potion` として召喚する |
| `fishing_bobber` | 召喚しない。Java も `Can't summon entity of type minecraft:fishing_bobber` で拒む（手元） |
| `ominous_item_spawner` | 召喚しない。`item` のない個体は両版とも次の tick に消える。Java は `item` と `spawn_item_after_ticks` があると、その tick 後にアイテムを落とす（手元） |
| `illusioner` | 召喚しない。BE に種類がない |

## 動き

`y` は速度の縦成分、1 tick ごと。

| 種類 | Java | BE |
| --- | --- | --- |
| 火の玉の 3 種 | `Motion` の向きに 0.1 を足し、0.95 倍してから動く。止まったものは動かない | 同じ速さで進む。止まったものは動かない |
| `breeze_wind_charge` | `Motion` の向きに 0.1 を足してから動く | 同じ速さで進む |
| `ender_pearl` | `y` から 0.03 を引き、0.99 倍してから動く | 動いてから `y` から 0.025 を引く。減速しない |
| `lingering_potion`・`splash_potion` | `y` から 0.05 を引き、0.99 倍してから動く | 動いてから同じ計算をする |
| `llama_spit` | 動いてから 0.99 倍し、`y` から 0.06 を引く | 動いてから `y` から 0.06 を引く。減速しない |
| `eye_of_ender` | `Motion` のまま進み、81 tick 目に消える。アイテムは残らない | `Motion` に関係なく、BE が決めた方向へ曲がる |

表の下 4 行は、毎 tick Java の次の移動量を速度として与えると、位置と `Motion` が Java と一致する（`datapack/summon-projectiles`）。火の玉類は #1212 の方針に合わせて加速を足さず、変換レポートに警告を出す。プレイヤーやモブが投げたものは変えない。

## 当たったとき

- 火の玉の 3 種とブリーズのウィンドチャージは両版とも当たって消える。小さい火の玉がブタとゴーレムに与えるダメージと、壁に火が付くことは同じ。体力 10 のブタに当てたウィザーの頭は、Java では 1.8 を残し、BE では倒した。
- 撃った個体のいないラマの唾は、Java では個体を素通りして地面で消えるが、BE では当たって消える。どちらもダメージはない。
- 効果のない残留ポーションは、Java では雲を残さず、BE では残す。ランタイムが消す。
- 個体に当たった残留ポーションの雲は、Java 26.3 では個体の足元に出る。1.21.4・1.21.5・1.21.6・1.21.11・26.1・26.2 では当たった位置に出る（手元。鉄のゴーレムの真上 8 ブロックから落とした）。ランタイムは作品の版に合わせ、プレイヤーが投げたものにも同じ規則を使う。
- BE のエンダーパールは、投げた個体がなくても約 5% でエンダーマイトを出す（着弾 1,151 回で 58 匹。モブの自然発生を切っても 1,009 回で 60 匹。手元）。Java では出なかった。
