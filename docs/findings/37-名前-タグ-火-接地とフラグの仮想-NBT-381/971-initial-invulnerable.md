# 召喚・再配置した個体の `Invulnerable`（#971）

Java 26.3 と BDS 1.26.71.1 での実測。

## mob

保存した個体（変換後に再配置）と、`summon` で出した個体の両方を照合した。

- [entity-initial-invulnerable](../../../scenarios/datapack/entity-initial-invulnerable.json)（[Java の記録](../../../scenarios/datapack/entity-initial-invulnerable.java.json)）：牛と村人の `Invulnerable` は 1 と読め、`damage … mob_attack` と 60 tick の溶岩で体力が減らない。`out_of_world` の 3 ダメージと `kill` は通る。`0b` に戻すと次の攻撃で減る。`Invulnerable:0b` の牛は溶岩で死ぬ。26 項目がすべて一致した。
- [initial-invulnerable.servers.test.ts](../../../packages/runtime-host/src/initial-invulnerable.servers.test.ts)（[Java の記録](../../../packages/runtime-host/src/initial-invulnerable.java.json)）：BE にある 85 種類の mob で、フラグがある間は `damage` で体力が減らず、`0b` に戻すと減ることが一致した。ウィザーとウォーデンは、フラグがある間だけを比べる。フラグを外しても、ウィザーは BE で、ウォーデンは Java で、減らないことがあったため。
- エンダードラゴンは部位でダメージを受けるので、照合していない。
- Java のアレイは、`damage` で減った 1 が数 tick で戻る。当てた直後は 10 回とも 19 で、`dump()` の後までに 6 tick 以下なら 19、7 tick 以上なら 20 と保存された。`tick freeze` 中は、当てた 1 秒後の `dump()` でも直後の値と同じだった。このため、Java の記録は `tick freeze` の中で取る（[#2036 の実測](https://github.com/tapu18/silkport/issues/2036)）。

## 防具立て

[poc/armor-stand-invulnerable](../../../poc/armor-stand-invulnerable/armor-stand-invulnerable.servers.test.ts) で、`minecraft:armor_stand` の定義を上書きし、イベントで足す成分グループで壊れなくできるかを測った（[BDS の結果](../../../poc/armor-stand-invulnerable/results.json)、[Java の結果](../../../poc/armor-stand-invulnerable/results.java.json)）。

| 起こしたこと | Java（`Invulnerable:1b`） | BE（成分なし） | BE（`damage_sensor` で全ダメージを拒否） | BE（さらに `fire_immune` と `reflect_projectiles`） |
| --- | --- | --- | --- | --- |
| 火・溶岩・ウィザーローズ | 残る | 体力が減るか消える | 減らない | 減らない |
| 矢 | 残る | 消える | 消える | 減らない |
| 爆発（威力 2） | 残る | 消える | **消える** | **消える** |
| サバイバルのプレイヤーの続けて 2 回の攻撃（間隔 0・2・4 tick） | 残る（3 回） | 消える | **消える** | **消える** |
| アドベンチャーのプレイヤーの攻撃 | 残る | 残る | 残る | 残る |
| クリエイティブのプレイヤーの攻撃、`kill`、奈落 | 消える | 消える | 消える | 消える |

- 爆発・矢・攻撃では `beforeEvents.entityHurt` も出ず、スクリプトで取り消せない。
- 測った成分では、爆発とサバイバルの攻撃を防げない。守れる場合だけ反映すると、値は 1 なのに壊れる個体になるため、防具立ての `Invulnerable` は反映せず、変換時に警告する（`ENTITY_INVULNERABLE`）。アドベンチャーモードのプレイヤーの攻撃では、もともと Java と同じく壊れない。

## 乗り物・エンドクリスタル・落下アイテム

トロッコ・ボート・エンドクリスタルでは `entityHurt` が出ない（[#892 の実測](892-health-owner-pickup.md)）。mob 以外の種類は、防具立てと同じく省いて警告する。定義の上書きは試していない。
