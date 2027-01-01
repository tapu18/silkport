# 倒した数の評価基準（#2053）

Java 26.3、BDS 1.26.71.1。根拠は [`kill-criteria.servers.test.ts`](../../../packages/runtime-host/src/kill-criteria.servers.test.ts) と [試行の定義](../../../packages/bridge/src/scenario/runtime-host/kill-criteria.ts)。Java で保存したワールドを変換し、同じ関数を両方で実行して、命令の次の行で読んだ値と、試行の終わりの値を比べた。Java は素の接続のプレイヤー 2 人、BDS は GameTest の擬似プレイヤー 2 人。Carpet の偽プレイヤーは死亡時に退出し、死亡の統計が付かない（#385）ため使っていない。34 試行のすべてで両方の値が一致した。

## 何が増えるか

「総数」は `totalKillCount`、「モブ」は `minecraft.custom:minecraft.mob_kills`。

| 場合 | 増えた基準 |
| --- | --- |
| プレイヤーが牛を攻撃して倒す、`damage … player_attack by`、矢（`damage … arrow by <矢> from`） | 総数、モブ、`killed:cow` |
| プレイヤーが 1 回攻撃した牛が、20 tick 後に攻撃者のないダメージ・ゾンビの攻撃・`kill`・衰弱の効果で死ぬ | 総数、モブ。`killed:cow` は増えない |
| 同じ牛が 110 tick 後に死ぬ | なし |
| 同じ牛を別のプレイヤーが倒す | 倒したほうだけに、総数、モブ、`killed:cow` |
| 同じ牛の体力を `data merge` で 0 にする | なし |
| 飼い主のいるオオカミが倒す、またはオオカミの攻撃の 20 tick 後に別の原因で死ぬ | 飼い主に、総数、モブ。`killed:cow` は増えない |
| 飼い主のいる猫、野生のオオカミ、ゾンビが倒す | なし |
| `execute as <プレイヤー> run kill`、攻撃者のないダメージ | なし |
| プレイヤーが防具立てを壊す | なし |
| プレイヤーが別のプレイヤーを倒す（直接、手柄の後の `kill`、飼っているオオカミ） | 倒した側に、総数、`playerKillCount`、`player_kills`。倒された側に `killed_by:player`。`killed:player` は増えない |
| 自分の攻撃で死ぬ | `killed_by:player` だけ |
| ゾンビ・野生のオオカミ・クリーパーの爆発で死ぬ | `killed_by:<種類>` |
| ゾンビに攻撃され、20 tick 後に攻撃者のないダメージ・`kill`・衰弱で死ぬ | `killed_by:zombie` |
| 同じ場合で、死ぬのが 110 tick 後か、先にゾンビが死んでいる | なし |
| 別のプレイヤーに攻撃され、20 tick 後にゾンビに倒される | `killed_by:player` と、そのプレイヤーの総数・`playerKillCount`・`player_kills`。`killed_by:zombie` は増えない |
| 別のプレイヤーの攻撃から 120 tick 後、ゾンビの攻撃から 60 tick 後に死ぬ | `killed_by:zombie` |

- `killed:<種類>` だけは、最後の一撃を与えたのがプレイヤー本人のときに限る。ほかは、直近の攻撃者の手柄になる。
- `kill`・`damage` で倒した分は、両方とも命令の次の行が読めた。

## 種類

Java で、`fishing_bobber` と `player` を除く 159 種類を召喚し、プレイヤーがそれを倒した数（`killed`）と、それを攻撃者として死んだ数（`killed_by`）を調べた。

- 生き物の 91 種類は両方が 1 増えた。`armor_stand` は `killed` だけ増えず、`killed_by` は 1 増えた。
- ほかの種類（ボート、トロッコ、投射物、`item`、ディスプレイなど）は、どちらも増えなかった。
- BDS では、Java の種類に対応するエンティティのある 89 種類を出現させ、同じ値になった。`giant`・`illusioner` は BE に対応する種類がない。`mannequin` の代替エンティティは通常のダメージを受けず、比べていない。

## BDS のイベント

- ウィザーの体力は致命傷の時点で 0 になるが、`entityDie` はその 200 tick 後に届いた。ほかの種類では同じ tick だった。このため、ウィザーは `entityHurt` の時点で数え、後の `entityDie` では数えない。
- 爆発したクリーパーは、`afterEvents` の時点で無効になっているが、`typeId` は読めた。
