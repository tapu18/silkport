# 26.4 が読み込まない関数（#2191）

2027-01-02、Java 26.4.1。ケースは `packages/bridge/src/unloaded-functions/cases.ts`、記録は `packages/bridge/src/unloaded-functions/java.json`（`packages/bridge/src/unloaded-functions.servers.test.ts`、3 回とも一致）。1 ケースを 1 つの関数にし、先頭の行でスコアを足して、関数が動いたかを調べた。

26.4 は、関数を読み込むときに行の指す ID を調べる。1 行でも調べに通らなければ、**関数ごと読み込まない**。`execute if … run` の先や `return run` の先にある行も同じで、実行されない分岐の中でも読み込まない。

## 読み込まれない行

| 行 | 条件 |
| --- | --- |
| `recipe give`・`recipe take` | レシピがない（バニラの名前空間も同じ） |
| `loot … loot <表>` | 表がない。または、表が `loot` コマンドにない情報を使う（次の節） |
| `item modify … <修飾子>` | 修飾子がない。または、同じ情報を使う |
| `execute if predicate` | predicate がない |
| `advancement grant`・`advancement revoke` の `only` | 進捗がない |
| `effect give` のタグ | タグがない |

ない関数を呼ぶ `function`、ないボスバーを指す `bossbar set`、`LootTable` を持つチェストの `setblock`、`data modify block … LootTable`、表を `fish` で使う `loot` は、関数を止めない。

- 読み込まれない関数を必須で含む関数タグは、タグごと動かない（含まれるほかの関数も動かない）
- マクロの行は呼び出しのときに調べる。値を入れた行がないレシピや使えない表を指すと、**呼び出しごと失敗**し、その前の行も動かない
- コマンドブロックや RCON から直接実行した `loot` は `Argument validation failed, see log file for details` で失敗する

## ルートテーブルが使えない条件

`loot … loot` が表に渡すのは、位置と実行者（`this`）だけ。表のどこかの修飾子か数値が次を使うと、選ばれない項目でも使えない。

| 使うもの | 例 |
| --- | --- |
| 道具 | `apply_bonus`、`copy_components` の `tool` |
| 攻撃者など、`this` でないエンティティ | `enchanted_count_increase`。`set_name`・`set_lore`・`fill_player_head` の `entity`、`copy_name`・`copy_custom_data` の `source`、数値 `score` の `target` が `attacker`・`direct_attacker`・`attacking_player`・`target_entity`・`interacting_entity` |
| ブロック | `copy_state`、`copy_name` の `block_entity` |

- 参照する表・修飾子と、直接書いた表の中も調べる。表の `type` は関係しない。修飾子に付いた条件が常に偽でも、使えないまま
- バニラの `blocks/coal_ore` と `entities/zombie` は使えない。`chests/simple_dungeon` は使える
- `explosion_decay` と `furnace_smelt` は使える
- **条件は止めない。** `match_tool`・`killed_by_player`・`damage_source_properties`・`attacker` の `entity_properties` などは、ログに「この文脈では常に偽」（`inverted` の中なら「常に真」）の警告が出るだけで、関数は読み込まれる

次のデータは、関数だけでなく**サーバーの起動**を止めた（`Failed to validate loot data` など）。作品として保存されることはないので、変換器は扱わない。

- `type` が `minecraft:chest` の表で `apply_bonus` を使う（`type` の種類が持たない情報を使う）
- ない表を参照する表

## 効果のタグ

`effect give @e[tag=target] #t:pair 30 1` は、タグの効果を全部付ける。結果の値は対象の数ではなく、付いたか強くなった効果の数になり、1 体でも 2 になる。1 つも変わらなければ失敗する。

| 続けて実行した命令（対象は 1 体、タグは `speed` と `strength`） | 結果 |
| --- | ---: |
| `#t:pair infinite 1` を付ける | 2 |
| `#t:pair infinite 1` をもう一度付ける | 0（失敗） |
| `speed infinite 2` を付ける | 1 |
| `#t:pair infinite 2` を付ける（`speed` は同じ強さ） | 1 |
| `effect clear` で `#t:pair` を消す | 2 |

バニラには効果のタグがない（`servers/reports-26.4.1` と server.jar の `data/minecraft/tags`）。データパックが定義した場合だけ現れる。BE の `effect` はタグを受け付けないので、変換器は行を未対応としてタグの名前を報告する。

## 変換器の扱い

- レシピと、データパックの表を使う `loot` の分は、作品の版が 26.4 以降なら Java と同じく関数を外す（`packages/converter/src/unloaded-functions.ts`、警告 `DP_FUNCTION_UNLOADED`）。データテスト `packages/bridge/src/unloaded-functions.data.test.ts` が、外す関数を Java の記録と突き合わせる
- マクロの行は、ランタイムが値を入れた行を調べて呼び出しを失敗させる（`packages/core/src/runtime/load-references.ts`、警告 `DP_MACRO_CALL_REFUSED`）
- コマンドブロックの `loot` は、そのブロックだけを失敗させる
- 進捗・predicate・アイテム修飾子・ない表・バニラの表・直接書いた表・効果のタグの分は、関数を残して行だけを報告する（#2249）

## 26.4 で増えた種類

2027-01-02、Java 26.4.1 と BDS 1.26.71.1（シナリオ `scenarios/convert/frostbite`、目の高さは `poc/eye-height/java-26.4.1.json`）。

- BE は `frostbite`・`ice_ball` の `summon` とセレクタ、`freezing` の付与と解除を受け付ける。名前は Java と同じ `Frostbite`・`Ice Ball`
- `frostbite` の子供は `IsBaby` で決まり、目の高さは大人 1.74・子供 0.775。`ice_ball` は 0.2125 で、効果は付かない
