# stopsound の書き換え（#1940）

対象: Java 26.3、BDS 1.26.71.1。
根拠: `scenarios/datapack/stopsound.json`（Java の記録 `stopsound.java.json` と、変換した関数の BDS での照合）、`packages/bridge/src/sound-particles.servers.test.ts`、`packages/bridge/src/rewrite.servers.test.ts`。

- Java の `stopsound` は、鳴っている音があるかに関係なく成功し、結果は対象のプレイヤーの数（2 人なら 2）。対象がいなければ失敗する。引数なし・`* <音>`・`<カテゴリ> <音>`・カテゴリだけの形、登録のない音の名前のどれでも同じだった。
- BE は `stopsound "example:a/b"` のような、存在しない音の名前（`:` と `/` を含み、引用符で囲んだもの）も成功件数 1 で受理した。
- 委譲した BE の `stopsound`（`execute … run` の形）の成功件数は、対象が 2 人でも Java の結果と一致しなかった（人数を数える処理を外してシナリオを流すと `scores.r` が食い違う）。結果を読む行では、ランタイムが数えた対象の人数を返す。

書き換えは次のとおり（`packages/core/src/features/sound/capability.ts`）。

| Java | BE | 警告 |
| --- | --- | --- |
| `stopsound <対象>` | 同じ | なし |
| `stopsound <対象> * <音>` | `stopsound <対象> <BE の音>` | なし |
| `stopsound <対象> <カテゴリ> <音>` | `stopsound <対象> <BE の音>` | ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <対象> <カテゴリ>` | `stopsound <対象>` | 対象のプレイヤーのすべての音を止める |
| 対応表にない音 | Java の名前のまま（引用符付き） | 何も止まらない |

クライアントで実際に何が止まるかは比べていない。
