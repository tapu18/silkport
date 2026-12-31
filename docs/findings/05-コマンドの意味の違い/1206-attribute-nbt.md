# 召喚・保存エンティティの `attributes`（#1206）

Java 26.3 と旧版（1.20.4・1.20.6・1.21.1・1.21.4・1.21.5）で、`attributes` を付けた牛の召喚の結果を記録した（[入力](../../../poc/attribute-nbt/cases.json)、[結果](../../../poc/attribute-nbt/results.java.json)）。BE は BDS 1.26.70.3 で測った。

## Java の読み方

| 事実 | 根拠 |
| --- | --- |
| `base` がないか数でないと 0 になる（種類の既定値ではない）。`get` は範囲の下限（最大体力は 1）を返す | `no base`・`text base` |
| 同じ属性を 2 回書くと、基礎値は後のもの、修飾子は両方が残る。同じ ID の修飾子は後のものが残る | `same attribute twice`・`same twice, modifiers`・`same modifier twice` |
| 知らない属性、種類が持たない属性、`amount` や `operation` を読めない修飾子は、その項目だけを捨てる。ほかの項目は効く | `unknown first`・`not of the type`・`bad operation`・`no amount` |
| リストでない `attributes` は無視する | `a compound` |
| `Health` を書くと、最大体力までに収める | `healed`・`too healthy` |

## 版による違い

| 版 | 違い | 根拠 |
| --- | --- | --- |
| 1.20.6 まで | `Attributes:[{Name, Base, Modifiers:[{UUID, Name, Amount, Operation}]}]`。`attributes` は無視する。`Operation` は 0・1・2 の順に `add_value`・`add_multiplied_base`・`add_multiplied_total`。`UUID` のない修飾子は捨てる | `1.20.4`・`1.20.6` の `operation *`・`no uuid`・`new form` |
| 1.21 から | `attributes:[{id, base, modifiers:[{id, amount, operation}]}]`。`Attributes` は無視する | `1.21.1` の `old form` |
| 1.21.1 まで | 属性の ID に `generic.` などの接頭辞が要る。1.21.2 からは、接頭辞付きの ID を知らない | `no prefix`・`prefixed id` |
| 1.21.4 まで | `Health` のない召喚は、最大体力を 40 にしても種類の既定の体力（牛は 10）で現れる。1.21.5 からは最大体力で現れる | `raised` の `health` |
| 1.20.4 まで | `Operation` が 0〜2 でない修飾子を捨てる。1.20.6 では `add_value` になる | `operation 3`・`operation -1` |

1.20.4 が保存した `Attributes` を 26.3 で開くと、UUID は `minecraft:<uuid>`、速度の効果など決まった UUID は `minecraft:effect.speed` などになる。UUID を抽選する 5 種類は `Name` で `minecraft:random_spawn_bonus` などになる。変換器の読み替えは 8 件すべてで一致した（`poc/attribute-nbt/upgrade.servers.test.ts`）。

## Java が保存する値

26.3 は、何も変えていないモブにも `movement_speed`・`armor` などを既定値のまま保存する（`packages/bridge/src/saved-data/java/`）。効果の修飾子（`minecraft:effect.speed`）も保存する。

`attributes` の一覧の並びは、同じ召喚でも起動のたびに変わる。属性を 2 つ書いた `text base` は、1.21.1 と 26.3 で `max_health` と `movement_speed` の順が記録と逆になることがあった（[CI の実行](https://github.com/tapu18/silkport/actions/runs/52845150649/job/163599644530)）。値は同じだった。[結果](../../../poc/attribute-nbt/results.java.json)は並べ替えて記録し、比べる。

## BDS が抽選する速さ

`minecraft:movement` の既定値と最大体力を、種類ごとに 40 体で記録した（[結果](../../../poc/attribute-nbt/results.bedrock.json)）。

- `horse`（0.113〜0.271 など）・`zombie_horse`・`panda`（0.15、怠け者は 0.07）は、個体ごとの値が Java と同じ単位で入る
- `slime`・`sulfur_cube` は大きさ 1・2・4 で 0.3・0.4・0.6 になり、Java の式（0.2 + 0.1 × 大きさ）と一致する。`magma_cube` は 0.6・0.66・0.75 で違う

## BDS のモブが元から持つ防具

12 の攻撃で減る体力を測った（[結果](../../../poc/attribute-nbt/results.bedrock.json)）。ゾンビの仲間は 11.808、ウィザーは 11.616 で、防具を着けていなくても、Java の `armor` の既定値（2 と 4）と同じだけ減る。牛・スケルトン・アイアンゴーレムは 12 のまま。`totalArmor` にはこの値が入らないので、ダメージを防具の前の値に戻すときに足す。

## 変換後の動き

| 対象 | 扱い |
| --- | --- |
| 基礎値と修飾子 | [`attribute` で変えたとき](961-attribute.md)と同じ状態に渡す。既定値のままの属性は渡さない |
| 体力 | 最大体力を渡した個体では、`Health` をその範囲で設定する。`Health` がなければ最大体力にする。1.21.4 以前の召喚は種類の既定の体力にする |
| 速さ | 種類の既定値との比で BE の速さに掛ける。速さを抽選する種類と大きさで決まる種類では、個体の元の速さとの比にする |
| `random_spawn_bonus` など、Java が抽選した修飾子と、ゾンビの `spawn_reinforcements`・馬の `jump_strength` の抽選の範囲の値 | 値は残し、保存エンティティでは警告しない（`get` の値に入るため） |
| 効果・ダッシュ・子どもなど、状態に応じてゲームが付ける修飾子 | 渡さない。BE の状態から数えるか、BE の個体が元から持つ |
| BE の動作が変わらない属性 | 値は残し、変換レポートに `ENTITY_ATTRIBUTE`（召喚は `CMD_SUMMON_NBT_APPROXIMATED` など）で出す。`scale` の保存値は従来の `ENTITY_SCALE` |
| `data get entity … attributes`・`nbt={attributes:…}`・`data` での書き込み | 未対応として報告する。Java の一覧はそれまでに使われた属性だけを含み、BE では同じ一覧を作れない。値は `attribute … get` で読む |

- `scenarios/datapack/attribute-nbt.json`・`scenarios/convert/saved-attributes.json`・`scenarios/convert/saved-attributes-1-20-4.json` で、`get`・`base get`・体力・ダメージ・防具・落下・後からの `attribute` を Java と照合した
- 速さは `packages/runtime-host/src/attributes.servers.test.ts` で、召喚と再配置の両方の個体について確かめた

## 残る違い

- 1.21.4 以前の召喚で、最大体力を既定の体力より下げて `Health` を省いた場合、Java は次の tick（1.20 では次に体力が変わるとき）まで高い体力を返す。BE ではすぐ最大体力になる
- 1.20.4 以前の `Operation` が 0〜2 でない修飾子は、1.20.6 と同じ `add_value` として読む
- `execute summon` は NBT を取らないので、`attributes` を渡す形はない

## 再測定

`JE2BE_ATTRIBUTE_RESULTS=1 npx vitest run --config vitest.servers.config.ts poc/attribute-nbt`
