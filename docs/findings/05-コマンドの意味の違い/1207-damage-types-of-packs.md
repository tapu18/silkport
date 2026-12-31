# データパックのダメージ種別（#1207）

Java 26.3 と BDS 1.26.70.3（`@minecraft/server` 2.11.0）で照合した。根拠はシナリオ [`datapack/damage-custom-types`](../../../scenarios/datapack/damage-custom-types.json)（Java の記録は[同名の `.java.json`](../../../scenarios/datapack/damage-custom-types.java.json)、BDS の照合は続けて 3 回一致）と、[`poc/damage`](../../../poc/damage) の `results.json` の `bypass`。標準の種別は [#962 の実測](962-damage.md)。

## Java の観測

| 性質 | 結果 |
| --- | --- |
| `scaling` | `never` はどの難易度でも 6 のまま。`always` は攻撃者がなくてもイージー 4・ハード 9・ピースフル 0（失敗）。`when_caused_by_living_non_player` は、攻撃者がプレイヤー以外の生物（防具立てを含む）のときだけ同じ補正が付く |
| `bypasses_cooldown` | 無敵時間を無視して全量を与える。無敵時間はそこから始まり直し、比べる量も今回の量に置き換わる |
| `bypasses_armor`・`bypasses_resistance`・`bypasses_effects` | ハスク（防具 2）と、耐性 II を付けたハスクへの 7.5 で、標準の同じ性質の種別と同じ量になる |
| `is_fire` | 火炎耐性があると失敗 |
| `is_fall` | `fall_damage` を切ったプレイヤーには失敗 |
| `bypasses_invulnerability` | `Invulnerable` のモブとクリエイティブのプレイヤーにも効く |
| `no_knockback` | 押し出さない。`is_explosion` だけでは押し出しは消えない |
| 防具立て：`always_kills_armor_stands` | 1 回で成功して壊れる |
| 防具立て：`can_break_armor_stand` | 1 回目は成功して残り、続けて当てると壊れる |
| 防具立て：`is_explosion`・`bypasses_invulnerability` | 失敗を返すが消える |
| 標準の種別を変える | `sting` を `bypasses_cooldown` に足す、`spit` の定義を `scaling: always` にする、のどちらも `damage` に効く |

進捗の条件は次のとおり。

- `damage.dealt` は、難易度の補正の後、防具の前の量。無敵時間中に大きいダメージを与えたときも、差ではなく今回の全量になる。
- `type.tags` は全部の項目を満たすと達成する。26.3 の `id` には `#タグ`、種別の ID、種別の ID のリストを書ける。
- ダメージが通らなかった（失敗した）ときは達成しない。

ダメージ種別は起動時だけ読まれ、`reload` では増えない。シナリオは `datapack.damageTypes`・`datapack.damageTypeTags` を起動前に置く。

## BDS の観測

| 観測 | 根拠 |
| --- | --- |
| `override` は無敵時間中でも全量が通る。無敵時間中に小さい `override` を与えても通る（5 の後の 2） | `bypass.overrideLower` |
| 無敵時間中に `override` を与えると、BE が比べる量は置き換わらない。5、`override` 2 の後の `magic` 7 は 0 になる（Java の規則なら通る） | `bypass.overrideLower` |
| `override` は防具で減らない。ダイヤの防具一式でも 10 が 10 | `bypass.armored` |

このためランタイムは、`bypasses_cooldown` の種別を無敵時間中に与えるとき、防具（プレイヤーは着た防具、モブは元の防具値）と耐性の計算を自分で行い、`override` で与える。その無敵時間が終わるまでは、後続のダメージも同じ方法で差を与える。

## 原因の選び方

`packages/core/src/features/damage/pack-types.ts` が、タグから BE の原因を選ぶ。この規則を Java 26.3 の標準 51 種の定義に当てると、防具・耐性・火・難易度・ノックバック・防具立ての扱いは、実測で作った #962 の表と `spit` 以外すべて同じになる（`packages/converter/src/damage-types.data.test.ts`）。`spit` は Java では `is_projectile` に入っていないが、表では飛び道具として扱っている。

## 残る差

無敵時間中の部分的な追撃の差は #2034、進捗の残りの条件は #2035 で扱う。

- 耐性だけを無視して防具で減る種別は、当たる原因が BE にない。防具も無視する。
- `bypasses_cooldown` で防具を無視しない種別は、無敵時間中の追撃では、モブが着た防具で減らない。Script API からモブの装備を読めないため。
- `message_id`・`effects`・`exhaustion` は引き継がない。
- `bypasses_shield`・`burns_armor_stands`・`ignites_armor_stands` など、原因で表せないタグは再現しない。
- 標準の種別の性質を変えた場合、効くのは `damage` だけ。ゲーム自身が与えるダメージは変わらない。

近似したことと再現しないタグは、種別ごとに変換レポートの注意 `DP_DAMAGE_TYPE` に出る。
