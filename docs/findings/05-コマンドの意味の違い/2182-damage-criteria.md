# ダメージの統計の評価基準（#2182）

Java 26.3、BDS 1.26.71.1。根拠は [`damage-criteria.servers.test.ts`](../../../packages/runtime-host/src/damage-criteria.servers.test.ts) と [試行の定義](../../../packages/bridge/src/scenario/runtime-host/damage-criteria.ts)。Java で保存したワールドを変換し、同じ関数を両方で実行して、命令の次の行で読んだ値と、試行の終わりの値を比べた。Java は素の接続のプレイヤー 2 人、BDS は GameTest の擬似プレイヤー 2 人。57 試行のうち 52 試行で両方の値が一致した。残る 5 試行は「[一致しない場合](#一致しない場合)」に示す。

## Java で何が増えるか

どれも量の 10 倍を、単精度のまま四捨五入して足す（0.35 は 4、0.04 は 0）。「吸収」は衝撃吸収 I（4）、「耐性」は耐性 II（4 割減）。

| 場合 | 増えた基準 |
| --- | --- |
| プレイヤーに 5 | 受けた側の `damage_taken` 50 |
| 5 の直後に 8（無敵時間の中） | `damage_taken` 80 |
| 体力 20 のプレイヤーに 100 | `damage_taken` 1000 |
| `kill`（吸収の有無によらず） | なし |
| `damage … generic_kill` の 5（耐性あり）、クリエイティブに `out_of_world` の 5 | `damage_taken` 50 |
| 耐性の上から 10 | `damage_taken` 60、`damage_resisted` 40 |
| 耐性の上から 5 の直後に 8 | `damage_taken` 48、`damage_resisted` 32 |
| 耐性 V の上から 10 | `damage_resisted` 100 |
| 耐性の上から `starve` の 5 | `damage_taken` 50 |
| 耐性と、ダメージ軽減 II のダイヤの防具一式の上から 10 | `damage_taken` 12、`damage_resisted` 12（耐性の分は、エンチャントを引く前の量） |
| 吸収の上から 10 | `damage_taken` 60、`damage_absorbed` 40 |
| 吸収と耐性の上から 10 | `damage_taken` 20、`damage_absorbed` 40、`damage_resisted` 40 |
| `damage <牛> … player_attack by <プレイヤー>` | `damage_dealt` は増えない。牛に吸収・耐性があれば、`damage_dealt_absorbed`・`damage_dealt_resisted` が増える |
| 同じ牛に `damage … arrow by <矢> from <プレイヤー>` | 上と同じ |
| 同じ牛に、飼っているオオカミの攻撃か、攻撃者のないダメージ | なし |
| プレイヤーが牛を素手で殴る | `damage_dealt` 10 |
| 体力 0.5 の牛を素手で殴る | `damage_dealt` 5（残りの体力まで） |
| 吸収のある牛を殴る | `damage_dealt_absorbed` 10 だけ |
| 防具立てを殴る | なし |
| プレイヤーを殴る | 殴った側の `damage_dealt` 10、受けた側の `damage_taken` 10 |
| 吸収・耐性のあるプレイヤーを殴るか、`damage` で攻撃者にする | 受けた側の `damage_absorbed`・`damage_resisted`。殴った側の `damage_dealt_absorbed`・`damage_dealt_resisted` は増えない |

## BDS の通知

- 1 回のダメージにつき、`entityHurt` の before と after が 1 回ずつと、`entityHealthChanged` が 1 回届く。減らなくても（20 から 20 でも）届く。
- 同じ tick の `entityHurt` が全部届いた後に、`entityHealthChanged` が同じ順で全部届く。`setCurrentValue` で変えた体力も、間に同じ形で届く。
- 致命傷の `newValue` は 0 で止まらず、体力 20、衝撃吸収 I の 100 で −76 になった。`currentValue` は 0 になる。
- 耐性 V では、ダメージ 0 の `entityHurt` が届く。
- `entityHurt` のダメージは、防具、耐性、エンチャントの順に引いた後の値。エンチャント 1 レベルごとに、ダメージ軽減は 4%、火炎耐性（火・溶岩・マグマ）と爆発耐性は 8%、落下耐性（落下・石筍）は 12% を引いた。ダメージ軽減は `void`・`starve`・`sonicBoom` には効かなかった。飛び道具耐性は、スクリプトから `projectile` を与えられず、測っていない。この項目の値は使い捨てのプローブで測った。テストに残したのは、ダメージ軽減 II と耐性の組だけ。

## 一致しない場合

| 場合 | Java | BE |
| --- | --- | --- |
| 耐性 V 以上の相手を殴る、即時ダメージの効果 | `damage_resisted`・`damage_dealt_resisted` が増える | 増えない。通知のダメージが 0 で、元の量がわからない。変換レポートに注意を出す。`damage` 命令では一致する |
| 衝撃吸収がある相手を `damage` で倒す | 次の行で読める | 終わりの値は同じだが、次の行ではまだ増えていない。吸収した量が、後の `entityHealthChanged` でしかわからない |

効果の命令（`effect give … instant_damage`）のダメージは、BE では通知を受けてから数える。試行では命令の次の行の値を比べていない。
