# 爆発と mannequin（#1752）

Java 26.3、BDS 1.26.71.1 で 2026-12-28 に測った。根拠は [explosions.servers.test.ts](../../../packages/runtime-host/src/explosions.servers.test.ts) と [Java の記録](../../../packages/runtime-host/src/explosions.java.json)（`mannequins`）。`immovable`・`NoGravity`・`Invulnerable` の有無を組み合わせた 8 体を、爆発の 1.5 ブロック先に置いた。ほかの代替エンティティは [#1742 の実測](1742-explosions.md) を参照。

## Java の挙動

爆発から約 200 tick 後の状態。

| 指定 | ウィンドチャージ | TNT |
| --- | --- | --- |
| `immovable` と `Invulnerable` | 動かない。体力 20 | 動かない。体力 20 |
| `immovable` だけ | 動かない。体力 20 | 死ぬ |
| `Invulnerable` だけ | 飛ばされる。体力 20 | 飛ばされる。体力 20 |
| どちらもなし | 飛ばされる。体力 20 | 死ぬ |

`NoGravity` の有無は、動くかどうかと生死を変えない。飛ばされた個体のうち、`NoGravity` のないものは地面の上に、あるものは空中にいた。

## BE の代替エンティティ

`je2be:mannequin` の定義に `minecraft:knockback_resistance`（1）を足した。足す前は同じテストが失敗し、足した後は 8 体とも、どちらの爆発でも置いた位置に体力 20 で残る。

Java と一致しないのは、`immovable` のない個体（Java では飛ばされる）と、`Invulnerable` のない個体への TNT（Java では死ぬ）。代替エンティティは固定・無敵の NPC を基準にした定義 1 つで、指定によって挙動を変えないため（[設計](1038-mannequin.md#段階1の設計)）。変換時に近似の警告を出す。
