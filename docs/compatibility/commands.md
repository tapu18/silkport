# コマンドの非対応と既知の誤差

[記号と確度の読み方](README.md#読み方)を先に見る。表の部分は [`npm run docs:compatibility`](README.md#再生成) が作る。

- [コマンド一覧](#コマンド一覧)
- [`execute` の修飾句と条件](#execute-の修飾句と条件)
- [セレクタ](#セレクタ)
- [既知の誤差](#既知の誤差)
- [BE のブロックに残らない状態](#be-のブロックに残らない状態)
- [スコアの評価基準](#スコアの評価基準)
- [ゲームルール](#ゲームルール)
- [コマンドごとの形](#コマンドごとの形)

## コマンド一覧

<!-- generated:command-overview -->

- **全部の形を受け付ける**：[`advancement`](#advancement)、[`attribute`](#attribute)、[`bossbar`](#bossbar)、[`damage`](#damage)、[`difficulty`](#difficulty)、[`experience`](#experience)（別名 `xp`）、[`gamemode`](#gamemode)、[`kill`](#kill)、[`playsound`](#playsound)、[`return`](#return)、[`rotate`](#rotate)、[`say`](#say)、[`schedule`](#schedule)、[`setworldspawn`](#setworldspawn)、[`spawnpoint`](#spawnpoint)、[`spectate`](#spectate)、[`stopsound`](#stopsound)、[`tag`](#tag)、[`teleport`](#teleport)（別名 `tp`）、[`tellraw`](#tellraw)、[`title`](#title)、[`trigger`](#trigger)、[`weather`](#weather)
- **一部の形・値だけ受け付ける**：[`clear`](#clear)、[`clone`](#clone)、[`data`](#data)、[`effect`](#effect)、[`fill`](#fill)、[`forceload`](#forceload)、[`function`](#function)、[`give`](#give)、[`item`](#item)、[`loot`](#loot)、[`particle`](#particle)、[`place`](#place)、[`random`](#random)、[`recipe`](#recipe)、[`scoreboard`](#scoreboard)、[`setblock`](#setblock)、[`spreadplayers`](#spreadplayers)、[`summon`](#summon)、[`team`](#team)、[`time`](#time)。`execute` は[修飾句と条件](#execute-の修飾句と条件)、`gamerule` は[ゲームルール](#ゲームルール)
- **どの形も受け付けない**（実行すると失敗する）：`ban`、`ban-ip`、`banlist`、`compute`、`datapack`、`debug`、`defaultgamemode`、`deop`、`dialog`、`enchant`、`fetchprofile`、`fillbiome`、`help`、`jfr`、`kick`、`list`、`locate`、`me`、`msg`・`tell`・`w`、`op`、`pardon`、`pardon-ip`、`perf`、`posteffect`、`publish`、`reload`、`ride`、`save-all`、`save-off`、`save-on`、`seed`、`setidletimeout`、`stop`、`stopwatch`、`swing`、`teammsg`・`tm`、`test`、`tick`、`transfer`、`unpublish`、`version`、`waypoint`、`whitelist`、`worldborder`

<!-- /generated -->

コマンドブロックは、BE のコマンドで表せるチェーンを BE に残し、それ以外をランタイムへ移す。どちらにもできない命令は BE で動かない（警告 `CHAIN_UNSUPPORTED`・`CHAIN_BLOCK_SKIPPED`）。

## `execute` の修飾句と条件

<!-- generated:execute-forms -->

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `execute align <axes>` | ○ |  |
| `execute anchored <anchor>` | ○ |  |
| `execute (as\|at) <targets>` | ○ |  |
| `execute (facing\|positioned\|rotated) …` | ○ |  |
| `execute (if\|unless) biome <pos> <biome>` | ○ |  |
| `execute (if\|unless) block <pos> <block>` | ○ |  |
| `execute (if\|unless) blocks <start> <end> <destination> (all\|masked)` | ○ |  |
| `execute (if\|unless) data block <source> <path>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `execute (if\|unless) data entity <source> <path>` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `execute (if\|unless) data storage <source> <path>` | ○ |  |
| `execute (if\|unless) dimension <dimension>` | ○ | カスタムディメンションは BE にないため、`if` は常に不成立 |
| `execute (if\|unless) entity <entities>` | ○ |  |
| `execute (if\|unless) function <name>` | ○ |  |
| `execute (if\|unless) items (block\|entity) <source> <slots> <item_predicate>` | △ | 受け付けない値の例: `#minecraft:logs`。受け付けない理由: このアイテム・条件・修飾子に未対応 |
| `execute (if\|unless) loaded <pos>` | ○ |  |
| `execute (if\|unless) predicate <predicate>` | △ | 受け付ける値の例: `a:b`。受け付けない理由: この修飾句・条件をランタイムが実行できない。条件の JSON をコマンドに直接書く形は未対応。データパックの ID で指定する |
| `execute (if\|unless) score <target> <targetObjective> …` | ○ |  |
| `execute (if\|unless) slots (block\|entity) <source> <slots>` | × | この修飾句・条件をランタイムが実行できない |
| `execute (if\|unless) stopwatch <id> <range>` | × | この修飾句・条件をランタイムが実行できない |
| `execute in <dimension>` | △ | 受け付けない値の例: `a:b`。受け付けない理由: BE にないディメンションは指定できない |
| `execute on (attacker\|target)` | △ | `interaction` だけ。`target` は最後に右クリック、`attacker` は最後に左クリックしたプレイヤーを選ぶ。モブの攻撃対象・最後の攻撃者は選べず、その行は失敗する |
| `execute on (controller\|leasher\|origin\|owner\|passengers\|vehicle)` | ○ |  |
| `execute store (result\|success) block <target> <path> (byte\|double\|float\|int\|long\|short) <scale>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応。[看板の文・色・ワックス](#看板の文)と容器の `Items` だけ |
| `execute store (result\|success) bossbar <id> (max\|value)` | ○ |  |
| `execute store (result\|success) entity <target> <path> (byte\|double\|float\|int\|long\|short) <scale>` | △ | 受け付ける値の例: `Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `execute store (result\|success) score <targets> <objective>` | ○ |  |
| `execute store (result\|success) storage <target> <path> (byte\|double\|float\|int\|long\|short) <scale>` | ○ |  |
| `execute summon <entity>` | △ | 受け付けない値の例: `minecraft:illusioner`。受け付けない理由: この種類を召喚できない |

<!-- /generated -->

## セレクタ

<!-- generated:selectors -->

| 条件 | `execute as` など | `kill`・`tag`・`effect`・`tp` | ほかの BE コマンド（`gamemode` など） | 差 |
| --- | --- | --- | --- | --- |
| 条件なし | ○ | ○ | ○ |  |
| `type` | ○ | ○ | — |  |
| `type`（タグ） | ○ | ○ | — |  |
| `name` | ○ | ○ | ○ | ほかの BE コマンドでは、プレイヤー以外の名前の比べ方が異なる（警告 `CMD_SELECTOR_NAME`・`DP_SELECTOR_NAME`）。村人の職業などデータで変わる種類の名前は読めない（警告 `CHAIN_SELECTOR_NAME_TARGET`・`DP_SELECTOR_NAME_TARGET`） |
| `tag` | ○ | ○ | ○ |  |
| `scores` | ○ | ○ | ○ |  |
| `distance` | ○ | ○ | ○ |  |
| `x`・`y`・`z` | ○ | ○ | ○ |  |
| `dx`・`dy`・`dz` | ○ | ○ | ○ | BE コマンドで選ぶときは、箱の面に接するだけのエンティティも選ぶことがある（警告 `CMD_SELECTOR_VOLUME_TOUCH`・`DP_SELECTOR_VOLUME_TOUCH`） |
| `x_rotation`・`y_rotation` | ○ | ○ | ○ |  |
| `level` | ○ | ○ | ○ |  |
| `gamemode` | ○ | ○ | ○ |  |
| `limit`・`sort` | ○ | ○ | ○ |  |
| `advancements` | ○ | ○ | × |  |
| `predicate` | ○ | ○ | × | 対応する条件は[データパック](datapacks.md#predicate) |
| `team` | ○ | ○ | × |  |
| `nbt`（`OnGround`） | ○ | ○ | × |  |
| `nbt`（`fall_distance`・`FallDistance`） | ○ | ○ | × |  |
| `nbt`（`SleepTimer`） | ○ | ○ | × |  |
| `nbt`（`data`・`BlockState`・`active_effects`） | ○ | ○ | × | カスタム `data`、[落下ブロックの種類](entities.md#落下ブロックの-blockstate)、効果の `id` だけ |
| `nbt`（`SelectedItem`・`Item`） | ○ | ○ | × | `id`・`count` と `custom_data`・`custom_model_data`・`damage`・`enchantment_glint_override`・`item_name` を比べる |
| `nbt`（プレイヤーの `Inventory`・`equipment`） | ○ | ○ | × | `@a`・`@p`・`@r`・`@s`・`type=player` だけ。`Inventory` では `Slot` も比べられる。アイテムのキーとコンポーネントは `SelectedItem`・`Item` と同じ |
| `nbt`（`Tags`） | × | × | × |  |

<!-- /generated -->

## 容器の中身

`data … block`、`data … from|string block`、`execute if|unless data block`、`execute if|unless block …{NBT}`、`execute store … block`、`function … with block`、`setblock …{Items:[…]}` は、次の範囲の `Items` と容器の鍵、飾り壺の `item` を扱う。範囲外は変換レポートに理由付きで出し（`DP_BLOCK_NBT`、`setblock` は `DP_NATIVE_UNSUPPORTED`）、その行は実行時に失敗する。

| 項目 | 範囲 |
| --- | --- |
| ブロック | チェスト、トラップチェスト、銅のチェスト、樽、シュルカーボックス、ホッパー、ディスペンサー、ドロッパー、かまど、燻製器、溶鉱炉、醸造台。つながった大きいチェストは、Java と同じく半分（27 枠）ずつ扱う（[範囲と制限](#大きいチェスト)） |
| 読み書きできるキー | `Slot`、`id`、`count`、`components` の `damage`・`custom_data`・`custom_model_data`・`item_name`、読むだけの `bundle_contents` |
| `components."minecraft:item_name"` の読み出し | `give`・`item replace`・容器への書き込みで保存した Java の値を読める |
| 書くだけのコンポーネント | `give` で使えるものはすべて書ける（[一覧](items-and-text.md#アイテムのコンポーネント)）。見た目と働きの差は `give` と同じ警告 `DP_ITEM_APPEARANCE`・`DP_ITEM_EFFECT` で出す（#1059）。storage などから写す値の差は変換時にわからず、警告しない。`can_break`・`can_place_on` は命令に直接書いた値だけで、storage から写すと失敗する |
| `bundle_contents`（バンドルの中身） | 読み出しと条件に使える。入れ子のバンドルも同じ（[実測](../findings/09-コマンドの文法-Java-26-3/1762-bundle-contents-and-storage-stacks.md)）。空のバンドルにはキーがない。個数 1 の `count` は、Java と同じく 26.1 以降の作品では付かない。並びは BE のバンドルのスロット順。アイテムごとの書き込み（`setblock`・`Items append` など。storage・別の容器から写すときも）では中身も入る。中身だけを書き換えるパスは、全体の `set` だけ使える |
| `written_book_content` | 著者 `author` と題 `title.raw` を読み出して条件に使える。空の彫刻された本棚からプレイヤーが入れた本も対象（#1077）。本棚に確認できない本がある場合は `if data block` と `unless data block` が失敗する。容器への既存の書き込みに対応する |
| 個数 | BE の最大数まで。それより多いと失敗する |
| 読むだけのキー | 座標 `x`・`y`・`z` |
| `lock`（容器の鍵、1.21.2 以降） | 読み・書き・条件・`setblock` に対応する。条件は `items`（ID）・`count`・`components`（`custom_name`・`item_name`・`custom_data`・`custom_model_data`・`enchantment_glint_override`）・`predicates`（`custom_data`・`damage`・`custom_model_data`）。アイテムタグとほかの成分は不可で、その行は失敗し、容器は開いたままになる。`execute store … lock` は不可 |
| `Lock`（容器の鍵、1.21.1 以前） | 読み・書き・条件・`setblock` に対応する。利き手のアイテムの名前の文字を、書式を除いて比べる（[実測](../findings/04-Script-API/1089-container-lock-name.md)）。1.21.2 以降の作品では受け付けない。`execute store … Lock` は不可 |
| `LootTable`（容器の中身のルートテーブル） | `data modify block … LootTable set value "<表>"` だけ。元の中身を消し、データパックの表の結果をその場で空きスロットへ散らして入れる（[Java との差](#容器の-loottable)）。バニラの表とデータパックにない表は入れられず、行は失敗して元の中身が残る。読み出し・条件・`remove`・`merge`・`set from` は不可 |
| LOAD ストラクチャーブロック | `name` の読み書きと条件、`mode`・`posX`〜`posZ`・`rotation`・`mirror`・`ignoreEntities`・`powered` の読み出しと条件。ワールドに保存されていたブロックだけ（[詳細](datapacks.md#load-ストラクチャーブロック)） |
| 飾り壺の `item` | 読み出し・条件と、空にする `data remove block … item`・`data modify block … item set value []`・`{}`。`id`・`count`・`components` の範囲は容器の `Items` と同じ。中身を入れる書き込みと `setblock decorated_pot{item:…}` は不可（[読み方と制限](#飾り壺の-item)） |
| 動いているピストン | `blockState`・`progress`・`extending`・`facing`・`source` の条件だけ（[範囲と制限](#動いているピストン)）。書き込みは不可 |
| ほかのキー（`BurnTime` など） | 読み書きできない。`setblock` では警告して省く。`Items` がなく `LootTable` だけの `setblock` は失敗する |
| 1.20.4 以前の書き方 | `Count` は新しい形に直す。`tag` は、書くアイテムでは[この範囲](items-and-text.md#コマンドに書くアイテムの旧形式の-tag)、条件と読み取りのパスでは[別の範囲](items-and-text.md#条件とパスに書く旧アイテム-tag)を直す。パスで `tag` の中へ書く行の範囲は[別の表](items-and-text.md#旧アイテム-tag-への書き込み)。容器の `Items[…].Count` は byte で読み書きする（[実測](../findings/09-コマンドの文法-Java-26-3/1617-legacy-container-counts.md)）。容器とエンティティから storage にアイテムごと写した値は旧い形になる（[範囲](items-and-text.md#旧形式のアイテムを-storage-に写す)） |

### パスのない写す元

`data modify … from <写す元>` にパスを書かないと、写す元の全体を 1 つの複合として写す（[実測](../findings/05-コマンドの意味の違い/2133-whole-source.md)、[シナリオ](../../scenarios/datapack/nbt-whole-source.json)）。写す先は、パスのある行と同じ範囲で書ける。

| 写す元 | 扱い |
| --- | --- |
| `storage <ID>` | エンティティ・ブロック・storage のどれへも写せる。値のない ID は空の複合になる |
| `entity <落下アイテム>` | エンティティ・ブロック・storage のどれへも写せる。[読めるキー](entities.md#落下アイテムの-nbt-全体)だけが入る（警告 `DP_DROPPED_ITEM_NBT`） |
| `entity`（ほかの種類） | 不可。読めないキーが欠けた写しになるため、理由を付けて拒否する（`DP_ENTITY_NBT`、ブロックへ写す行は `DP_BLOCK_NBT`） |
| `block <位置>` | 不可。`id` や名前など読めないキーが欠けた写しになるため、理由を付けて拒否する（`DP_BLOCK_NBT`、エンティティへ写す行は `DP_ENTITY_NBT`）。`Items` などのパスを書けば写せる |

### 大きいチェスト

`data`・`execute`・`setblock …{Items:[…]}`・`item`・`loot` は、つながったチェストの座標ごとに、その半分の 27 枠を読み書きする（[実測](../findings/04-Script-API/956-large-chest-halves.md)、[シナリオ](../../scenarios/datapack/large-chest.json)）。Java では単独のまま並ぶチェストが BE でつながった場合も同じ。

- どちらの半分かを調べるとき、ランタイムは近くの空いた場所 2 か所にチェストの複製を一瞬だけ置き、その tick のうちに消す。置く場所が見つからないときは行が失敗し、コンテンツログに位置と理由を 1 回出す。
- `Items` を書かない `setblock`（`destroy` を除く）と `fill` で片方を置き換えると、BE ではもう片方の中身も消える。Java では残る（[#2225](https://github.com/tapu18/silkport/issues/2225)）。

### 動いているピストン

`execute if|unless block <位置> moving_piston{…}` と `execute if|unless data block <位置> {…}` で、ピストンが運んでいるブロックを調べられる（[実測](../findings/04-Script-API/1420-moving-piston.md)、[シナリオ](../../scenarios/convert/moving-piston.json)）。

| 値 | 範囲 |
| --- | --- |
| `blockState` | ブロックの種類だけを書いた条件。26.2 までは `{Name:"…"}`、26.3 は状態のないブロックが `"…"`、あるものが `{id:"…"}`。`Properties`・`properties` を書いた条件は不可 |
| `progress` | 動き始めの tick が `0.0f`、次の tick が `0.5f` |
| `extending`・`facing`・`source` | Java と同じ値。`facing` の型は作品の版に合わせる（1.21.4 まで int、1.21.5 から byte） |
| `block_state` | Java にもない名前。`if` は成立せず、`unless` は成立する |

- 種類を調べるとき、ランタイムは近くの空いた場所 2 か所にブロックを一瞬だけ置き、その tick のうちに消す。置く場所が見つからないときは `if` も `unless` も成立せず、コンテンツログに位置と理由を 1 回出す。
- BE の状態が 32 通りを超えるブロックと、BE で別の Java のブロックと同じになるブロックは、種類を調べられない。マクロの行の `blockState` も不可。どちらも変換レポートに `DP_BLOCK_NBT` が出る。
- 伸びる途中の頭と縮む途中の本体の位置も、Java と同じく `moving_piston` とみなす（[範囲](#be-のブロックに残らない状態)）。`blockState` の種類は `piston_head` かピストン、`source` は `1b`。
- 26.3 の作品では、状態がすべて既定のブロック（`oak_log[axis=y]` など）の `blockState` を、Java は `{id:"…"}` ではなく文字列で保存する。BE では `{id:"…"}` の条件が成立してしまい、文字列の条件は未対応になる（[#2044](https://github.com/tapu18/silkport/issues/2044)）。
- BE のピストンは、動力の変化から動き始めるまでが Java より 2 tick 長い。

### 飾り壺の `item`

BE のスクリプトは壺の中身を直接読めない。壺を同じチャンクの空いている場所に複製して壊し、落ちたアイテムを読んで、その場で消す（[実測](../findings/04-Script-API/1033-decorated-pot-item.md)）。元の壺は変わらない。

- 複製先は、上下と四方も空気のブロックに限る。チャンク内に見つからないときは、`if data block` も `unless data block` も成立せず、コンテンツログに壺の位置と理由を1回出す。
- 読むたびに、近くのプレイヤーに壺の壊れる粒子が届く。ランタイムは、壺を置き換える命令がない限り、同じ tick の読み取りを壺ごとに1回にまとめる。
- 空にする行は、向きが同じ空の壺を、複製先と同じ場所から重ねる（[実測](../findings/04-Script-API/1921-empty-decorated-pot.md)、[シナリオ](../../scenarios/datapack/decorated-pot-empty.json)）。アイテムは落ちず、水と、壺に付いた松明は残る。次の2つは Java と違う。
  - 模様（`sherds`）は消えて無地になる。スクリプトから付け直せない。模様が消えたときは、コンテンツログに壺の位置を出す（`doTileDrops` が無効の間は模様の有無がわからず、出さない）。中身がなかった壺は置き直さないので、模様も残る
  - `LootTable` を持ち、まだ中身を作っていない壺では、`LootTable` も消える。Java では `LootTable` が残り、`data remove` は失敗する。BE では普通の中身と見分けられないので、ログにも出ない
- 壺を別のブロックに置き換えると、BE は中身を落とす。ランタイムは、Java で落ちない置き換えのときに、落ちたアイテムをその場で消す（[実測](../findings/04-Script-API/1167-decorated-pot-replace.md)）。次の2つは対象外で、中身が落ちる（[実測](../findings/04-Script-API/1217-pot-replace-without-runtime.md)）。調べた配布マップに、保存された壺の中身がこれで落ちる箇所は見つからなかった。
  - BE のコマンドのまま残るコマンドブロックの `setblock`・`fill`・`clone`・`structure load` での置き換え
  - 読み込まれていないチャンクへの構造物の配置（LOAD ストラクチャーブロックを含む）。中身は、後でチャンクが読み込まれたときに落ちる
- `LootTable` を持ち、まだ中身を作っていない壺は、Java では `item` がなく、BE では読むたびに表から作ったアイテムが見える。

### 看板の文

立て看板・壁看板・吊り看板の `front_text`・`back_text`・`is_waxed`・`allow_op_features` を、上と同じコマンドで読み書きできる（[実測](../findings/04-Script-API/1141-sign-text-nbt.md)、[シナリオ](../../scenarios/datapack/sign-nbt.json)）。

| 項目 | 範囲 |
| --- | --- |
| 読み書きできるキー | 各面の `messages`（1 行ずつでも全体でも）・`filtered_messages`・`color`・`has_glowing_text`。変換元で置いてあった看板と、`setblock` で置いた看板のどちらも対象 |
| 形式 | 1.21.4 以前の作品は JSON 文字列、1.21.5 以降は SNBT のテキスト成分で読み書きする |
| スコア・セレクタ・`nbt` | Java の版と同じ時点で値に置き換える。**Java 26.3 の作品では `allow_op_features:1b` の看板だけ**で、ほかの看板では置き換えず、BE の看板には何も出ない（`selector` は書いた文字がそのまま出る） |
| 読めない値 | 3 行以下や数値などを書いた面は、1.21.5 以降は空に戻り、1.21.4 以前は元の文が残る（Java と同じ） |

Java との差は次のとおり。最初の 2 つは変換時に警告 `DP_SIGN_APPROXIMATED` を出す。

- 発光（`has_glowing_text`）は BE で見えない。値は読み返せる。
- `data` で書いた文のクリック操作は登録されず、押しても動かない。`setblock` で書いた看板と、変換元で置いてあった看板のクリックは動く。その行を `data` で書き換えると、クリックも消える。
- BE に文のない成分（`keybind`、`object` など）を直接書いた行は変換しない（`DP_BLOCK_NBT`）。storage などから写した場合は実行時に失敗し、看板は変わらない。
- 1 面の文は書式コードを含めて 512 文字まで。超えると実行時に失敗し、看板は変わらない。
- プレイヤーが BE で文を書き直した面は、見えている文字と色から読む。発光と、文字に出ない成分は消える。
- 旧形式の `Text1`〜`Text4` は `setblock` でだけ使える。

### 容器の `LootTable`

Java は、容器が次に開けられる・ホッパーで抜かれる・壊されるなどの時に中身を作る。BE ではスクリプトから `LootTable` を設定できないので、行を実行した時に作る。入るアイテムの種類と個数、スタックの分け方、あふれた分が消えることは Java と同じ（[実測](../findings/04-Script-API/1032-container-loot-table.md)）。作る時が早いため、次の点が違う。

- 開ける前から中身がある。`data get block … Items` や `if data block … Items` は、Java では何も見えず、BE では中身が見える。
- `if data block … LootTable` などで、まだ開けていないことを調べられない。その行は未対応として報告する。
- 設定した後の `data modify … Items` は、Java では捨てられ、BE では中身を変える。`data remove … Items` は、Java では中身が後で作られ、BE では中身が消える。
- 表の条件と、名前・説明文の `nbt`・`score`・`selector` は、行を実行した時の状態で決まる。`this` は開けたプレイヤーでなく、行の実行者になる。実行者がいなければ、これらの成分を持つ名前・説明文は付かない。
- 開けないまま同じ表をもう一度設定すると、Java は失敗して何も変えず、BE は成功して中身を作り直す。
- `LootTableSeed` は使わない。中身は毎回変わる。

## 既知の誤差

受け付ける形でも、次の点は Java と違う。

| コマンド | Java との差 | 根拠 |
| --- | --- | --- |
| 小数の引数（座標、向き、音量・音の高さなど） | Java が読む `.5` と `1.` を BE は構文エラーにするため、`0.5` と `1.0` に直して渡す。成否と位置は Java と一致した | [実測](../findings/11-コマンドの書き換え-Java-26-3-BDS-1-26-63-1/1758-number-tokens.md) |
| `clone … move` | 移動元と移動先が重なると、BE は何も動かさず失敗する。重なりが変換時にわかれば受け付けず、わからなければ警告する | [実測](../findings/05-コマンドの意味の違い/clone-fill-setblock-387.md) |
| `clone`・`fill`・`setblock` | ブロックの ID は 28 通りの配置で一致した。`destroy` で落ちるもの・更新の順序・`setblock` の結果値は比べていない | 同上 |
| `setblock`・`fill`（BE のコマンドで指定できないブロック） | 羊毛・コンクリート・方解石・磨かれた方解石・磨かれた方解石レンガ・氷レンガ・雪レンガの重ねたハーフブロック（`type=double`）、`moving_piston`、`end_gateway`、`test_block`、`test_instance_block` は置けず、行が失敗する。変換レポートが行ごとに「要対応」で示す。条件に書いた `fill … replace`・`clone … filtered` も同じ | [実測](../findings/05-コマンドの意味の違い/2202-unnamed-blocks.md) |
| `setblock`・`fill`（`waterlogged=true`） | ランタイムが置いた後に水を入れ、Java と同じに流れ出る。BE のコマンド 1 個では水が入らないため、コマンドブロックもランタイムへ移す（移せなければ未対応として知らせる）。葉・マングローブの根・銅の格子・バリアは、BE では Java と違って水が漏れるので、水を入れずに置いて警告する。はしごや開いたトラップドアなど、一部の面だけを塞ぐブロックは、BE では塞いだ面からも漏れることがある。看板の文や容器の中身を付けた水没ブロックは未対応 | [実測](../findings/05-コマンドの意味の違い/2223-placed-waterlogged.md) |
| `setblock`・`fill`（水没したブロックか水の上） | ランタイムは、空気や乾いたブロックを置いた後に残る水を消し、Java と同じにする。BE のコマンドのまま残るコマンドブロックでは水が残るので、書く範囲の保存地形に水があるか、ほかのコマンドがそこへ水没ブロックを置くときは、チェーンごとランタイムへ移す。移せないとき（比較器が成否を読むなど）は `CMD_WATER_KEPT` を警告する。プレイ中に流れてきた水、実行位置が変わる相対座標、マクロで置いた水は変換時にわからず、警告なしで水が残る | [実測](../findings/05-コマンドの意味の違い/2262-over-waterlogged.md) |
| `clone`（水没したブロックの上、水没したブロックの移動） | BE のコマンドは、水没したブロックへ空気を写すか `masked` で乾いたブロックを写したときの写し先と、水没したブロックを `move` した後の移動元に水を残す。ランタイムは残った水を消し、Java と同じにする。写し元の水没と水はそのまま写る。BE のコマンドのまま残るコマンドブロックは、写し先か `move` の移動元の保存地形に水没したブロックがあるか、ほかのコマンドがそこへ水没したブロックを置く・写すときに、チェーンごとランタイムへ移す。写すものが空気かどうかは変換時に見ないので、水が残らない `clone` も移すことがある。移せないとき（比較器が成否を読むなど）は `CMD_WATER_KEPT` を警告する。プレイ中に水没したブロックと、実行位置が変わる相対座標は変換時にわからず、警告なしで水が残る | [実測](../findings/05-コマンドの意味の違い/2285-clone-over-waterlogged.md) |
| `setblock`・`fill`（水・溶岩） | 水・溶岩そのものを置く命令は Java と同じに流れる | [実測](../findings/05-コマンドの意味の違い/1822-placed-fluids.md) |
| `fill`（結果の値） | Java の結果は変えたブロックの数、BE は成功すると 1。ランタイムは、BE で実行できるすべての形（`hollow`・`outline` も含む）で数え直して Java に合わせる | [実測](../findings/05-コマンドの意味の違い/1016-fill-volume.md)、[hollow・outline](../findings/05-コマンドの意味の違い/1102-clone-shell-count.md) |
| `clone`（結果の値） | Java の結果は写したブロックの数（写す先がすでに同じブロックの分も含む）、BE は成功すると 1。ランタイムは、BE で実行できるすべての形で数え直して Java に合わせる | [実測](../findings/05-コマンドの意味の違い/1102-clone-shell-count.md) |
| `clone`（押されている感圧板） | 上に何も乗らない写し先は、Java では元の感圧板が次に調べる tick に戻り、BE では写した次の tick に戻る。石の感圧板だけを測った | [実測](../findings/06-ブロック-座標/1778-saved-block-tick-differences.md) |
| `fill`・`clone`（32,768 ブロックを超える範囲） | BE は何も変えずに失敗する。`fill` は `max_block_modifications` の値まで、ランタイムが分割して実行する。`clone` と、`fill` の `hollow`・`outline` は実行できず、変換レポートが行ごとに知らせる | 同上 |
| `effect give`（成否と結果の値） | ランタイムは変わった対象を数えて Java に合わせる。粒子の表示だけが変わる場合は Java が成功、変換後は失敗になる。同じ tick に即時効果を重ねた2回目は Java が失敗、変換後は成功になる（#1119）。コマンドブロックのまま残るチェーンは合わせず、効果が変わらなくても後ろの条件付きブロックが動く（#1120）。残る効果は一致する | [実測](../findings/05-コマンドの意味の違い/917-effect-give-result.md) |
| `effect give … glowing` | 光は表示しない（警告 `DP_GLOWING_DISPLAY`・`CMD_GLOWING_DISPLAY`）。対象・残り時間・重ねがけ・成否・結果の値と、時間切れ・死亡・牛乳・不死のトーテム・再起動・再参加での消え方と、モブの変化・スライムの分裂での引き継ぎは Java と同じ。強制読み込みした範囲の隣のチャンクでは、Java は個体を選べて残り時間が減らないが、BE はそのチャンクを読み込まないので選べない（[実測](../findings/05-コマンドの意味の違い/2256-effect-glowing-rest.md)）。`active_effects` や predicate では読めない（#1021） | [実測](../findings/05-コマンドの意味の違い/2204-effect-glowing.md) |
| `effect clear`（成否と結果の値） | 結果を読む行では、効果を持っていた対象を数えて Java に合わせる。コマンドブロックのまま残るチェーンは合わせない | 同上 |
| `kill`（防具立て） | BE の `kill` は装備だけを落とす。ランタイムの `kill` でも、コマンドブロックに残る `kill` でも、Java と同じく落ちないように直す。成否と比較器の強さも Java と一致した | [ランタイム](../findings/05-コマンドの意味の違い/709-armor-stand-kill-drops.md)、[コマンドブロック](../findings/05-コマンドの意味の違い/741-native-kill-equipment.md) |
| `kill`（装備を持つ mob） | ゾンビの装備（落下確率が既定か 0）は Java と同じく落ちず、狐がくわえたものは同じく落ちる。確実に落ちる `drop_chances` の装備とアレイの手持ちは、Java だけが落とす。`DeathLootTable` は使えず、種類の戦利品が落ちる（#1972） | [実測](../findings/05-コマンドの意味の違い/742-mob-kill-drops.md) |
| 複数の対象を取る命令（比較器の強さ） | コマンドブロックに残る `kill`（防具立てを選ばないもの）・`effect`・`tp`・`give`・`clear`・`xp`・`gamemode`・`title`・`spawnpoint`・`scoreboard players reset` は、読む比較器の強さが対象の数になる（`tp <対象> <エンティティ>` は対象の数＋1で、1体でも 2）。Java は 1。比較器が点くかどうかと、条件付きブロックの動きは同じ。強さを見分ける回路だけが影響を受ける | [実測](../findings/05-コマンドの意味の違い/1959-native-target-count.md) |
| `tp`（向き） | BE は、ランタイムが管理しない個体の縦の向きを数 tick で 0 に戻す。ランタイムが向きを設定した防具立ては保つ。`NoAI` で止めた mob（[`NoAI` に対応する種類](entities.md)）も、`tp`・`rotate`・`Rotation`・召喚・保存データの向き（ヨー・ピッチ）を保つ。比較器が成否を読むなど、ランタイムへ移せないコマンドブロックの `tp` が付けた向きは元に戻り、警告を出す。`NoAI` に対応しない種類は保たない。AI のある mob は、Java でも縦の向きが次の tick に 0 へ戻る | [防具立て](../findings/05-コマンドの意味の違い/427-entity-pitch.md)、[通常の mob](../findings/05-コマンドの意味の違い/604-mob-pitch.md)、[`NoAI` の mob](../findings/05-コマンドの意味の違い/1954-noai-rotation.md) |
| `spawnpoint`・`setworldspawn` | リスポーン時の向きを落とす | [形の表](#spawnpoint) |
| `forceload` | コマンドで追加した領域の部分的な解除、重なり、`remove all` の影響は Java と違い得る（警告あり）。相対座標と 100〜256 チャンクの範囲はランタイムが実行し、追加・解除の結果の値も一致した。Java で保存済みのチャンクの解除は、ランタイムが実行するときだけ効く | [単独チャンク](../findings/05-コマンドの意味の違い/462-forceload.md)、[相対座標・分割](../findings/05-コマンドの意味の違い/684-forceload-relative.md)、[保存済みの解除](../findings/05-コマンドの意味の違い/1960-saved-forceload-remove.md) |
| `scoreboard objectives add`・`modify … displayname`（色・書式） | 固定の文字の色・書式は `§` コードにして表示名に入れる。16 進の色は 16 色のうち近い色にし、取り消し線・下線は落とす（警告あり）。画面での見た目は確かめていない | [実測](../findings/05-コマンドの意味の違い/787-styled-objective-name.md) |
| `scoreboard objectives modify … numberformat` | 成否と結果の値は Java と同じ。BE のスコアボードに書式がないため、`blank`・`fixed`・`styled` のどれでも数値をそのまま表示する（警告あり） | [実測](../findings/05-コマンドの意味の違い/810-objective-number-format.md) |
| `scoreboard objectives modify … rendertype`・`… displayautoupdate`、`scoreboard players display numberformat` | 成否と結果の値は Java と同じで、`numberformat` は Java と同じくスコアのない保持者に 0 を作る。BE に設定がないため、ハートや書式にせず数値をそのまま表示する（警告あり） | [実測](../findings/05-コマンドの意味の違い/2267-score-draw-settings.md) |
| `scoreboard players display name` | 別名は保存するが、画面には元の保持者名が出る | [実測](../findings/05-コマンドの意味の違い/386-score-display-runtime.md) |
| `scoreboard objectives add`（統計の基準） | [対応する評価基準](#スコアの評価基準)だけ。ほかの基準の目的は作れず、行が失敗する | [実測](../findings/05-コマンドの意味の違い/scoreboard-の評価基準-385.md) |
| `scoreboard players operation` | 割り算と余りの丸め方、桁あふれは BE のコマンドと Java で違うが、ランタイムが Java の結果に合わせる。`*` を使う行はコマンドブロックでもランタイムで動かす。`*` の並び順は再現しない | [実測](../findings/05-コマンドの意味の違い/01-コマンドの意味の違い.md) |
| `scoreboard players operation … /=`（0 で割る） | コマンドブロックに残る行では、Java は失敗し、BE は成功するため、条件付きの後続が BE だけで動く。割られる値はどちらも変わらない（警告 `CMD_REWRITE_CHANGED`） | [実測](../findings/22-execute-の追加修飾句-134/02-スコア保持者とゼロ除算-140.md) |
| `scoreboard players add`（桁あふれ） | コマンドブロックに残る行では、結果が int の範囲を超えると、Java は反対側の端へ折り返し、BE は失敗して値が変わらない。値は変換時にわからないため、警告は出ない | [実測](../findings/05-コマンドの意味の違い/01-コマンドの意味の違い.md) |
| `scoreboard players …`（UUID で書いた保持者） | Java は同じ UUID のエンティティにスコアを付ける。変換後はその文字列の名前の保持者になり、エンティティには付かない。コマンドブロックの行には警告 `CMD_REWRITE_CHANGED` を出す。データパックの関数の行には警告が出ない | [実測](../findings/22-execute-の追加修飾句-134/02-スコア保持者とゼロ除算-140.md) |
| `experience`・`xp`（レベルの上限） | BE のプレイヤーは 24791 レベルまでしか持てない。ランタイムが動かす行は、超えると失敗し、レベルは変わらない。`set` に 24791 を超えるレベルを書いた行は、変換レポートが「要対応」で示す（`DP_RUNTIME_COMMAND`・`CHAIN_RUNTIME_COMMAND`）。`add` などで実行時に超えるときは、警告が出ない | [実測](../findings/05-コマンドの意味の違い/550-experience.md) |
| セレクタの `dx`・`dy`・`dz`（わずかな重なり） | BE コマンドで選ぶときは、面に接するだけのエンティティを除くために箱を 0.01 ずつ縮める。そのため、箱への重なりが 0.01 未満のエンティティを BE では選ばない（警告は出ない）。例：箱の面から 0.3 離れた座標に置いたプレイヤーは、Java では計算の誤差でわずかに重なって選ばれることがある | [実測](../findings/11-コマンドの書き換え-Java-26-3-BDS-1-26-63-1/580-selector-volume-boundary.md) |
| `tp`（真下の向き） | コマンドブロックに残る `tp … 90` を受けた防具立ては、同じ tick の後のコマンドブロックからは 89 度に見える。次の tick からは Java と同じ 90 度になる（警告は出ない） | [実測](../findings/05-コマンドの意味の違い/603-stand-pitch-order.md) |
| エンティティの座標（小数） | BE はエンティティの座標を単精度で持つため、`execute align xz` などで座標をそのまま使う軸は、末尾の桁が Java と違うことがある（-59.3 が -59.29999923706055 になる）。警告は出ない | [実測](../findings/03-地形変換器-Chunker-1-21-0-Java-26-3-BE-1-26-60-形式/652-保存済み-forceload.md) |
| `execute if block`（ブロックタグ） | バニラとデータパックのタグを、変換元の Java の版で解決して使う。タグの中と外の Java ブロックが BE で同じブロックになるとき（`flower_pot` と植木鉢の植物など）は判定できず、`if` も `unless` も失敗する。変換レポートの `DP_BLOCK_TAG_AMBIGUOUS` などに出す | [実測](../findings/35-execute-if-unless-の条件-377/05-ブロックタグの条件-1275.md) |
| `fill … replace #<タグ>` | バニラとデータパックのタグを、変換元の Java の版で解決し、BE の ID ごとに `fill` を実行する。成否と変更数は Java に合う。BE で同じブロックになるタグの外のブロックも置き換わり、対応表にないブロックと、BE のコマンドで指定できないブロック（`moving_piston`、`end_gateway`、羊毛・コンクリートの重ねたハーフブロックなど）は置き換わらない。どちらも変換レポートの警告に出す。`clone … filtered #<タグ>` は未対応 | [実測](../findings/05-コマンドの意味の違い/1422-fill-block-tag.md) |
| `if\|unless block`・`fill … replace`・`clone … filtered`（床・天井のボタンとレバーの `facing`） | BE のブロックに向きが残らないため、ランタイムが座標ごとに覚えて判定する。プレイヤーが置いたものなど、向きがわからないときは失敗する。[詳細](#be-のブロックに残らない状態) | [実測](../findings/35-execute-if-unless-の条件-377/06-失われる向きの条件-1341.md) |
| `if\|unless block`・`fill … replace`・`clone … filtered`（そのほかの、BE に残らない状態） | 状態が違うブロックを見分けられず、条件は `if` も `unless` も失敗する。[対象の一覧](#be-のブロックに残らない状態) | 同上 |
| `if\|unless block`（`stone`・`sand`・`dirt` など 12 種類） | BE の条件は、昔 ID を共有していた別の種類（`stone` と花崗岩など）にも一致する。ランタイムは種類の ID も比べる。コマンドブロックに残す `if` には別の種類を除く条件を足し、`unless` を含むチェーンはランタイムで動かす | [実測](../findings/35-execute-if-unless-の条件-377/09-旧-ID-を引き継ぐ種類の条件-1500.md) |
| `clone … filtered`（同じ 12 種類） | BE の `clone` は別の種類も写す。コマンドブロックの `clone` はチェーンごとランタイムで動かし、範囲に別の種類があれば、ランタイムがブロックを選んで 1 個ずつ写す | [実測](../findings/05-コマンドの意味の違い/1547-clone-filter-shared-ids.md) |
| `if\|unless block`・`fill … replace`・`clone … filtered`（`water_cauldron`・`wall_torch`・壁の頭など） | BE では空の大釜・床の松明・床の頭と同じ ID の状態違いになる。条件は状態で区別する。コマンドブロックに残す `if` には別のブロックを除く条件を足し、`unless`・`fill`・`clone` を含むチェーンはランタイムで動かす。範囲が重なる `clone … filtered … force` は変換しない | [実測](../findings/35-execute-if-unless-の条件-377/10-同じ-ID-の別のブロックの条件-1568.md) |
| `clone … filtered`・`masked`（範囲の重なり） | `force`・`move` がなければ Java は失敗するが、BE の `clone` は写す。ランタイムが座標を調べて失敗させる。コマンドブロックの `clone` は、重なるとわかればチェーンごとランタイムで動かし、変換時にわからなければ警告を出して BE のコマンドのまま残す | [実測](../findings/05-コマンドの意味の違い/1587-clone-overlap.md) |
| `execute if block`・`blocks`（空気） | BE の空気は1種類なので、`air`・`cave_air`・`void_air` を同じ空気とみなす | [実測](../findings/35-execute-if-unless-の条件-377/04-空気の条件-1223.md) |
| `execute if biome`・`loaded` | 読み込み範囲の境界は Java と比べていない | [実測](../findings/35-execute-if-unless-の条件-377/02-ランタイムのワールド読み取り-470.md) |
| `execute on controller` | プレイヤーが乗った場合は Java と比べていない | [実測](../findings/39-execute-on-の関係参照-378/01-execute-on-の関係参照-378.md) |
| `execute store … block` | [看板](#看板の文)と[容器の `Items`](#容器の中身)だけ | [看板](../findings/04-Script-API/1141-sign-text-nbt.md)、[容器](../findings/04-Script-API/889-container-nbt.md) |
| `setblock`（本を載せた書見台） | Java 1.20.5 以降の `written_book` の題・著者・ページだけを移す。ページは装飾やクリック操作のない文字だけで、ほかのページがある本の行は失敗する。併記した `custom_name`・`custom_data` などは付かない（警告 `DP_ITEM_APPEARANCE`・`DP_ITEM_EFFECT`・`CHAIN_ITEM_APPEARANCE`・`CHAIN_ITEM_EFFECT`）。同じ状態の書見台に置き直すと、1.21.4 以前の Java は失敗して本を消すが、BE では 1.21.5 以降と同じく本が残るか替わる（#1974） | [実測](../findings/50-コマンドで置く書見台-495/749-lectern-book-versions.md) |
| `setblock`・`fill`（中身を書かない容器） | 同じ種類の容器に重ねると中身が残る（Java 1.21.5 以降と同じ）。Java 1.21.4 以前は中身が空になるが、BE では残る（#1974）。シュルカーボックスを `setblock` で別の色に替えると、Java は空になり、BE は残る（#2001） | [実測](../findings/04-Script-API/957-container-replace.md) |
| `damage` | 標準の種別の成否・量・無敵時間・難易度の補正・ノックバックは一致した。`generic`（種別の省略を含む）・`in_wall`・`cramming`・`dragon_breath`・`outside_border` は死亡メッセージが変わる（警告 `DP_DAMAGE_CAUSE`）。データパックの種別は、性質の近い BE の原因で与える。量・成否は一致し、死亡メッセージ・被弾の音は引き継がない（注意 `DP_DAMAGE_TYPE`）。定義のない種別は行が失敗する | [実測](../findings/05-コマンドの意味の違い/962-damage.md)、[データパックの種別](../findings/05-コマンドの意味の違い/1207-damage-types-of-packs.md) |
| `spectate` | 視点は、対象の目の位置と向きに毎 tick 合わせるカメラで近似する。成否・追従・解除の条件は一致した。クリーパーなどモブ固有の画面効果、プレイヤーの操作による観戦対象の切り替えは再現しない。目の高さは Java の値を使う（小さい防具立てなどを除く。[実測](../findings/05-コマンドの意味の違い/801-eye-heights.md)） | [実測](../findings/05-コマンドの意味の違い/1137-spectate.md) |
| `trigger`（プレイヤーの入力） | BE では `/je2be:trigger <名前>` と入力する（警告 `SCORE_TRIGGER_INPUT`） | [実測](../findings/04-Script-API/724-player-trigger-input.md) |
| 大量の分岐 | 1 回の実行で分岐 10,000、入れ子 128 を超えた処理と、1 tick で 4,000 ms（`load` は 5,000 ms）を超えた処理は止まる | [実測](../findings/08-性能/1242-branch-budget.md) |

## BE のブロックに残らない状態

Java のブロックの状態のうち、BE のブロックにないものは、条件で名指ししても直接は比べられない。

**対応する種類**：床・天井（`face=floor`・`ceiling`）の全種類のボタンとレバーの `facing`。壁のものは BE にも向きが残る。

- 向きは、保存された地形、`setblock`、`fill`、`clone`、`place template`、`LOAD` のストラクチャーブロックで置いたときに覚える。`clone` の移動と、構造物の回転・反転にも従い、再起動の後も残る。
- 覚えるのは、作品のコマンドが `facing` を条件に書いた種類だけ。それを置くか写すコマンドブロックは、チェーンごとランタイムで動かす。動かせなければ警告 `CMD_FACING_UNTRACKED` を出す。
- プレイヤーが置いた・壊した、爆発で壊れたときは忘れる。向きがわからないブロックの条件は `if` も `unless` も失敗し、`fill … replace` と `clone … filtered` は範囲に1つでもあれば何も書かずに失敗する。
- BE のコンソールのコマンドや、BE 側に直接書いたスクリプトで置いたものは追えない。前に覚えた向きで判定することがある。
- ブロックタグ（`#buttons[facing=…]`）、`if blocks`、マクロの引数で渡した条件だけに `facing` が出る種類は覚えない。predicate の location の条件は変換時に未対応にする。

**対応しない種類**（主なもの。変換に使う対応表で、違う状態が BE の同じブロックになるもの）：

| ブロック | 状態 |
| --- | --- |
| ドア、フェンスゲート、トラップドアなど | `powered` |
| シュルカーボックス | `facing` |
| 葉 | `distance` |
| チェスト、トラップチェスト、銅のチェスト | `type` |
| 頭 | `powered`・`rotation` |
| キノコブロックと柄の6面 | BE の模様で表せない組み合わせ |
| スカルクセンサー、調律されたスカルクセンサー、的 | `power` |
| 草ブロック、ポドゾル、菌糸 | `snowy` |
| 焚き火、魂の焚き火 | `signal_fire` |
| ピストンが運んでいるブロックの位置の `moving_piston` | `facing`・`type` |
| 竹、マングローブの芽 | `stage` |
| 銅のゴーレム像 | `copper_golem_pose` |
| 飾り壺、ジュークボックス、ツタ | `cracked`、`has_record`、`up` |
| 音符ブロック、テストブロック | `note`・`instrument`、`mode` |

**ピストンの頭の `short`**：BE の頭は、いつも `short=false` とみなす。

- Java では、ピストンの伸縮の間も `short=true` はコマンドから見えない（[実測](../findings/35-execute-if-unless-の条件-377/07-ピストンの頭の-short-1414.md)）。`short=false` を名指しする条件は、書かない条件と同じ結果になる。
- `short=true` になるのは、作品のコマンドや構造物が `short=true` の頭を置いたときだけ。BE では、その頭も `short=false` と判定するので、Java と結果が違う。
- `short=true` を名指しする `if` はいつも失敗し、`unless` は読み込み済みの位置でいつも成立する。変換レポートは下の警告を出す。`fill … replace` と `clone … filtered` の `short=true` は未対応として報告する。

書見台の `has_book` も BE の状態にはないが、ランタイムが中身から読んで判定する。

**ピストンの台の `extended`**：BE の状態にはないが、ランタイムがピストンの部品から読んで判定する（[実測](../findings/35-execute-if-unless-の条件-377/08-ピストンの台の-extended-1421.md)）。

- 対応するのは、`if|unless block` の ID（`piston[extended=true]`）とブロックタグ（`#…[extended=true]`）の条件。この条件を書いたコマンドブロックは、チェーンごとランタイムで動かす。
- 伸び始めから `extended=true` になる。縮む途中の 2 tick は `moving_piston` になるので（下）、`extended` のどちらの値の `if` も失敗し、`unless` は成立する。
- `fill … replace` と `clone … filtered` の `extended` は未対応として報告する。predicate の location の条件も、変換時に未対応にする。

**伸縮の途中のピストン**：伸びる途中の頭と、縮む途中の本体は、Java と同じく 2 tick の間 `moving_piston` とみなす（[実測](../findings/04-Script-API/1473-moving-piston-parts.md)、[シナリオ](../../scenarios/convert/piston-moving-parts.json)）。

- その間、`piston_head`・`piston`・`sticky_piston` の `if` は失敗し、`unless` は成立する。`moving_piston` の `facing`・`type` も判定できる。
- 対応するのは、`if|unless block` の ID とブロックタグ、`if|unless data block`、predicate の location の条件。ピストン・頭・`moving_piston` の ID を条件に書いたコマンドブロックは、チェーンごとランタイムで動かす。
- `fill … replace` と `clone … filtered` は BE のコマンドで選ぶので、途中の頭と本体も、頭とピストンとして選ぶ。

`if|unless block` の行には、変換レポートが状態の名前つきで警告 `DP_BLOCK_STATE_LOST`（関数）・`CHAIN_BLOCK_STATE_LOST`（コマンドブロック）・`SIGN_CLICK_BLOCK_STATE_LOST`（看板）を出す。`fill … replace` と `clone … filtered` の行は未対応として報告する。

## 保存されたブロックの予約

押された状態で保存された感圧板・ボタンなどは、Java が保存した予約（`block_ticks`）を移すので、Java と同じ tick に戻る。次の場合は BE が先に戻る（[実測](../findings/06-ブロック-座標/1778-saved-block-tick-differences.md)）。押されたまま残ることはない。

| 状況 | Java | 変換後の BE |
| --- | --- | --- |
| 予約の時刻を過ぎてから初めて読み込むチャンク | チャンクを読み込んでから、予約の残りの tick が過ぎて戻る | 読み込んだときに戻る |
| 反応した状態のトリップワイヤーフック | 糸と同じ tick に戻る | 読み込んだときに戻る。糸は Java と同じ |
| 信号を出している的 | 予約の tick まで信号を出す。予約がなければ出し続ける | 読み込んだときから信号を出さない |

流れる途中で保存された水・溶岩の予約（`fluid_ticks`）は移さない。BE では、隣のブロックが更新されるまで流れず、水源につながらない流水も残る（[実測](../findings/05-コマンドの意味の違い/1822-placed-fluids.md)）。許諾作品 3 本には、この予約が 1 件も残っていない（[実測](../findings/06-ブロック-座標/2222-saved-fluid-ticks.md)）。

変換レポートには出ない。

## スコアの評価基準

<!-- generated:score-criteria -->

対応する評価基準：`dummy`、`trigger`、`deathCount`、`playerKillCount`、`totalKillCount`、`minecraft.custom:minecraft.damage_absorbed`、`minecraft.custom:minecraft.damage_dealt`、`minecraft.custom:minecraft.damage_dealt_absorbed`、`minecraft.custom:minecraft.damage_dealt_resisted`、`minecraft.custom:minecraft.damage_resisted`、`minecraft.custom:minecraft.damage_taken`、`minecraft.custom:minecraft.deaths`、`minecraft.custom:minecraft.jump`、`minecraft.custom:minecraft.leave_game`、`minecraft.custom:minecraft.mob_kills`、`minecraft.custom:minecraft.play_time`、`minecraft.custom:minecraft.player_kills`、`minecraft.custom:minecraft.sleep_in_bed`、`minecraft.custom:minecraft.sleep_in_straw_bed`、`minecraft.custom:minecraft.sneak_time`、`minecraft.custom:minecraft.time_since_death`、`minecraft.custom:minecraft.time_since_rest`、`minecraft.custom:minecraft.total_world_time`、`health`、`food`、`level`、`armor`、`minecraft.mined:minecraft.<ブロック>`（下の表のブロックを除く）、`minecraft.used:minecraft.<アイテム>`（下の表のアイテムを除く）、`minecraft.crafted:minecraft.<アイテム>`（下に挙げるアイテムを除く）、`minecraft.killed:minecraft.<種類>`・`minecraft.killed_by:minecraft.<種類>`（下に挙げる種類を除く）

<!-- /generated -->

`air`・`xp` と、ほかの統計は未対応。

`health`・`food`・`level`・`armor` は、プレイヤーの状態を映す。

- Java と同じく、前の tick から変わった値だけを書き、次の tick 関数が最初に読む。参加と復帰の直後は全部書く。途中で作った目的変数は、次に値が変わるまで空のまま。
- Java と同じく読み取り専用で、`scoreboard players set`・`add`・`remove`・`operation` では変えられない（行が失敗する）。`reset` はできる。
- `execute store … score` と `operation … ><` の相手に使うと、値は変わらない。Java はそこで関数全体を打ち切るが、BE では次の行へ進む。
- `health` は吸収の分を含む。BE は残りの吸収量を示さないため、効果の強さと受けたダメージから数える。強さも残り時間も増えない付け直しと、ワールドを開き直す前に減った分は数えられない。
- `armor` は、`attribute_modifiers` 成分で変えた防具の値を反映しない。

| 未対応の基準 | 理由 |
| --- | --- |
| `air` | BE の `minecraft:breathable` が返すのは息の上限だけで、残りを読めない |
| `xp` | Java の累計は、レベルを直接増やしても変わらない。BE の `getTotalXp()` は今のレベルから計算した値で、別のものになる |

[実測](../findings/05-コマンドの意味の違い/2052-player-state-criteria.md)

プレイヤーを毎 tick 読んで数える統計は、Java と同じく、次の tick 関数が最初に読む。

- `play_time`・`total_world_time`・`sneak_time`・`time_since_death`・`time_since_rest` は、参加している間だけ増える。`time_since_death` は死ぬと 0 に戻り、復活するまで増えない。`time_since_rest` は死ぬか寝始めると 0 に戻り、寝ている間は増えない。
- `sleep_in_bed`・`sleep_in_straw_bed` は、寝始めたときに、ベッドの種類に合う方だけが増える。
- `jump` は、跳ぶ操作をして、水の外で地面から離れたときに増える。Java のサーバーは、水中や浮遊の効果などで地面から上へ離れたときも数えることがあり、その分は増えない（警告 `SCORE_JUMP_INPUT`）。実クライアントでは確かめていない。

[実測](../findings/05-コマンドの意味の違い/2183-tick-statistics.md)

`minecraft.mined:minecraft.<ブロック>` は、サバイバルかアドベンチャーのプレイヤーがブロックを壊した回数を数える。

- Java と同じく、そのブロックに合う道具を手に持って壊したときだけ数える。凝灰岩レンガならツルハシが要り、素手では数えない。道具の対応は Java 26.3 で全ブロックを測った表（`packages/core/src/runtime/mined-tools.ts`）による。アイテムの `tool` 成分で変えた道具の性質は反映しない。
- クリエイティブで壊した分と、`setblock`・`fill` などコマンドで壊した分は数えない。
- 次のブロックは、BE では壊した後にどの Java のブロックだったかを区別できないため、未対応にする。

| 未対応のブロック | 区別できない理由 |
| --- | --- |
| `<色>_bed`（`straw_bed` は対応する）、`<色>_banner`、`<色>_wall_banner` | 色がブロックの状態にない |
| `flower_pot`、`potted_<植物>` | 植えた植物がブロックの状態にない |
| `kelp`・`kelp_plant`、`cave_vines`・`cave_vines_plant`、`twisting_vines`・`twisting_vines_plant`、`weeping_vines`・`weeping_vines_plant` | 先端と茎が BE では同じブロックになる |

`dragon_egg` も未対応にする。叩くと別の場所へ移り、Java でも数えるかどうかが毎回変わるため。

Java 26.3 にないブロックの名前（改名前の `grass` など）も未対応にする。

倒した数の基準は、Java と同じ場合に増える（[実測](../findings/05-コマンドの意味の違い/2053-kill-criteria.md)）。

- `totalKillCount`・`playerKillCount`・`minecraft.custom` の `mob_kills`・`player_kills` は、とどめを刺したプレイヤーのほか、直近 100 tick に攻撃したプレイヤーの手柄として増える。飼っているオオカミの攻撃は飼い主の手柄になる。
- `minecraft.killed:minecraft.<種類>` は、プレイヤー本人がとどめを刺したときだけ増える。`player` と、ボートやアイテムなど生き物でない種類は、Java でも増えない。
- `minecraft.killed_by:minecraft.<種類>` は、死んだプレイヤーを直近 100 tick に攻撃した相手の種類で増える。プレイヤーの攻撃はモブの攻撃より優先する。
- 飛んでいる TNT や火の玉など、攻撃者を直接に示さない原因は、BE が攻撃者として知らせたものに従う（Java とは比べていない）。

| 未対応の基準 | 理由 |
| --- | --- |
| `killed`・`killed_by` の `giant`・`illusioner` | BE に対応するエンティティがない |
| `killed`・`killed_by` の `mannequin` | 代替エンティティは攻撃せず、通常のダメージも受けない |
| `teamkill.<色>`・`killedByTeam.<色>` | チームの色で決まるが、ランタイムが持つのは所属だけで、色を持たない。色を変える `team modify` も実行しない（#2156） |

受けたダメージ・与えたダメージの基準は、量の 10 倍を Java と同じ場合に足す（[実測](../findings/05-コマンドの意味の違い/2182-damage-criteria.md)）。

| 基準（`minecraft.custom:minecraft.…`） | 誰に足すか | 量 |
| --- | --- | --- |
| `damage_taken` | 受けたプレイヤー | 防具・耐性・衝撃吸収を引いた後の量。`kill` は数えない |
| `damage_absorbed` | 受けたプレイヤー | 衝撃吸収が引いた量 |
| `damage_resisted` | 受けたプレイヤー | 耐性が引いた量 |
| `damage_dealt` | 殴ったプレイヤー | 減らした体力。`damage` 命令・矢・飼っているオオカミの分は、Java も数えない |
| `damage_dealt_absorbed`・`damage_dealt_resisted` | モブにダメージを与えたプレイヤー | 衝撃吸収・耐性が引いた量。`damage` 命令と矢も数える。相手がプレイヤーなら、相手の `damage_absorbed`・`damage_resisted` だけが増える |

- `damage` 命令の分は、命令の次の行で読める。衝撃吸収がある相手を倒した分だけは、次の tick 関数から読める。攻撃や効果（`effect give … instant_damage` を含む）の分も、次の tick 関数から読める。
- 耐性 V 以上で 0 になった攻撃や効果のダメージは、BE が元の量を知らせないため、`damage_resisted`・`damage_dealt_resisted` に数えない。変換レポートに注意を出す（`DP_SCORE_CRITERION_PARTIAL`・`SCORE_CRITERION_PARTIAL`）。`damage` 命令の分は数える。

| 未対応の基準 | 理由 |
| --- | --- |
| `damage_blocked_by_shield` | 盾で防いだことも、防いだ量も、BE の通知と読み取りにない |

`minecraft.used:minecraft.<アイテム>` は、次の操作の回数を数える。Java で増える時点は、全アイテムで[測った結果](../findings/05-コマンドの意味の違い/2054-used-criteria.md)による。

| 操作 | Java で増える時点 | BE の手段 | 対応 |
| --- | --- | --- | --- |
| 空中で使う・投げる・防具を着る（卵、雪玉、エンダーパール、ニンジン付きの棒、釣り竿、ヤギの角、望遠鏡、本、防具など） | 使ったとき。釣り竿は投げたときだけで、巻き取りは数えない。ヤギの角は鳴ったときだけ | `itemUse` | ○ |
| 食べる・飲む | 食べ終えたとき。途中でやめると数えない | `itemCompleteUse` | ○（下の表の作物を除く） |
| 弓を射る、トライデントを投げる | 放ったとき。引いた時間が短いと数えない | `itemReleaseUse` | ○ |
| クロスボウを射る | 装填では増えず、撃ったとき | 区別できない | × |
| ブロックとして置く、ブロックに使う（クワ、火打石、骨粉、バケツ、ボート、スポーンエッグなど） | 成功したとき。スイレンの葉とカエルの卵は 26.4 から数える（26.3 までは数えない。作品の版に合わせる） | `playerInteractWithBlock` と `playerPlaceBlock` | ○ |
| アイテムを受け取るブロックに使う（ジュークボックス、書見台、植木鉢、棚、リスポーンアンカー、焚き火での調理） | 増えない | 数えない | ○ |
| 道具でブロックを壊す | サバイバルかアドベンチャーで壊したとき。ブロックに合わない道具でも数える | `playerBreakBlock` | ○ |
| 道具・武器で攻撃する | ダメージが入ったとき。クリエイティブでも数える。ハサミは数えない | `entityHitEntity` と `entityHurt` | ○（槍を除く） |
| 不死のトーテムの発動 | 発動したとき | `entityHeal` | ○ |
| 盾で防ぐ | 防いだとき | なし | × |
| エンティティに使う（名札、餌、ハサミで毛を刈る、牛乳を搾るなど） | 増えない | 数えない | ○ |

次のアイテムは未対応にし、変換レポートに理由を出す。

<!-- generated:used-losses -->

| 未対応のアイテム | 理由 |
| --- | --- |
| `*_map`、`arrow`、`<色>_banner`、`<色>_bed`、`debug_stick`、`furnace_minecart`、`hopper_minecart`、`knowledge_book`、`spectral_arrow`、`test_block`、`test_instance_block`、`tipped_arrow` | BE では、ほかの Java のアイテムと同じアイテムになり、どちらのアイテムか区別できない |
| `crossbow` | BE の通知では、クロスボウの装填と発射を区別できない |
| `shield` | 盾で防いだことを知らせる通知が BE にない |
| `copper_spear`、`diamond_spear`、`golden_spear`、`iron_spear`、`netherite_spear`、`stone_spear`、`wooden_spear` | 槍で攻撃したときに Java が数える条件を確かめていない |
| `carrot`、`glow_berries`、`potato`、`sweet_berries` | Java はブロックに向けて食べ始めたときと食べ終えたときに数えるが、BE は食べ始めにブロックへ向いていたかを知らせない |
| `straw_bed` | BE で置いたことを知らせる通知を確かめられていない |

<!-- /generated -->

改名前の名前（`grass`・`scute`・`chain`）も未対応にする。アイテムの成分（`consumable`・`tool` など）で変えた性質は反映しない。

`minecraft.crafted:minecraft.<アイテム>` は、作業台と持ち物の 2×2 で作った個数を数える（[実測](../findings/04-Script-API/2181-crafted-criteria.md)）。

- Java と同じく、回数ではなくできた個数を足す。1 回で 4 本できる棒は 4 増える。同じクラフトで達成する進捗の報酬は、足した後の値を読む。
- 数えるのは、バニラとデータパックの定形・不定形のレシピ。拾う、`give`、クラフターの出力では、Java と同じく増えない。
- かまど・溶鉱炉・燻製器からの取り出し、石切台、鍛冶台、村人との取引、染色・修理・地図の拡張などのクラフトは数えない。かまどと、クリックで取る石切台・鍛冶台は Java では増える（石切台・鍛冶台のシフトクリックは Java でも増えない）。取引などの Java での増え方は測っていない。
- 変換レポートは、アイテムごとに数えない作り方を警告 `SCORE_CRAFTED_UNCOUNTED` に出す。数えられるレシピが 1 つもないアイテムは、値が増えないため要対応の `SCORE_CRAFTED_NEVER` にする。
- ベッド、旗、`spectral_arrow`、`tipped_arrow`、`furnace_minecart` など、BE でほかのアイテムと区別できないものと、改名前の名前は未対応（理由は上の表の 1 行目と同じ。`arrow` と `hopper_minecart` は数える）。

ワールドに保存済みの目的変数も同じ基準で調べる。未対応の基準は `dummy` として値だけを移し、警告 `SCORE_CRITERION_UNSUPPORTED` を出す。ハート表示などの `RenderType` は数値で表示し、警告 `SCORE_RENDER_TYPE_UNSUPPORTED` を出す。

## ゲームルール

`gamerule` は、BE に相当するルールだけ受け付ける。

### 受け付けるルール

<!-- generated:gamerules -->

| Java 26.3 の名前 | 旧名 | BE の名前 | 範囲 |
| --- | --- | --- | --- |
| `advance_time` | `doDaylightCycle` | `doDaylightCycle` | — |
| `advance_weather` | `doWeatherCycle` | `doWeatherCycle` | — |
| `block_drops` | `doTileDrops` | `doTileDrops` | — |
| `command_block_output` | `commandBlockOutput` | `commandBlockOutput` | — |
| `command_blocks_work` | `commandBlocksEnabled` | `commandBlocksEnabled` | — |
| `drowning_damage` | `drowningDamage` | `drowningDamage` | — |
| `entity_drops` | `doEntityDrops` | `doEntityDrops` | — |
| `fall_damage` | `fallDamage` | `fallDamage` | — |
| `fire_damage` | `fireDamage` | `fireDamage` | — |
| `freeze_damage` | `freezeDamage` | `freezeDamage` | — |
| `immediate_respawn` | `doImmediateRespawn` | `doImmediateRespawn` | — |
| `keep_inventory` | `keepInventory` | `keepInventory` | — |
| `limited_crafting` | `doLimitedCrafting` | `doLimitedCrafting` | — |
| `locator_bar` | `locatorBar` | `playerWaypoints` | — |
| `mob_drops` | `doMobLoot` | `doMobLoot` | — |
| `mob_griefing` | `mobGriefing` | `mobGriefing` | — |
| `natural_health_regeneration` | `naturalRegeneration` | `naturalRegeneration` | — |
| `players_sleeping_percentage` | `playersSleepingPercentage` | `playersSleepingPercentage` | -2147483648〜2147483647 |
| `projectiles_can_break_blocks` | `projectilesCanBreakBlocks` | `projectilesCanBreakBlocks` | — |
| `pvp` | `pvp` | `pvp` | — |
| `random_tick_speed` | `randomTickSpeed` | `randomTickSpeed` | 0〜4096 |
| `respawn_radius` | `spawnRadius` | `spawnRadius` | 0〜128 |
| `send_command_feedback` | `sendCommandFeedback` | `sendCommandFeedback` | — |
| `show_death_messages` | `showDeathMessages` | `showDeathMessages` | — |
| `spawn_mobs` | `doMobSpawning` | `doMobSpawning` | — |
| `spawn_patrols` | `doPatrolSpawning` | `mobevent minecraft:pillager_patrols_event` | — |
| `spawn_phantoms` | `doInsomnia` | `doInsomnia` | — |
| `spawn_wandering_traders` | `doTraderSpawning` | `mobevent minecraft:wandering_trader_event` | — |
| `tnt_explodes` | `tntExplodes` | `tntExplodes` | — |
| `tnt_explosion_drop_decay` | `tntExplosionDropDecay` | `tntExplosionDropDecay` | — |

<!-- /generated -->

`mobevent` のルールは設定だけで、値の照会はできない（BE は今の値をコンソールにしか答えない）。

### 受け付けないルール

保存済みのワールドでは、値が Java の既定値と違うときだけ警告する（`GAME_RULE_UNSUPPORTED`）。
`fire_spread_radius_around_player` は、`0` と `128` だけを BE の `doFireTick`（`false`・`true`）に移す。
`max_block_modifications` と `allow_entering_nether_using_portals` は、変更も照会も Java と同じ結果になり、ランタイムが代わりに働く。`allow_entering_nether_using_portals = false` では、ネザーポータルでネザーに移ったプレイヤーを次の tick に元の位置へ戻す。実際のクライアントで画面が切り替わって見えるかは未確認。BE のコマンドブロックに残る `tp` でも、ポータルの中に長くいる人（クリエイティブでは中にいる人）をネザーへ送ると戻すことがある（推定）。
`max_command_sequence_length` と `max_command_forks` も、変更と照会が Java と同じ結果になり、ランタイムが Java と同じ数え方で実行を止める（[実測](../findings/05-コマンドの意味の違い/2238-command-limits.md)）。BE のコマンドブロックに残るチェーンと `execute` には効かない。大きい値にしても、1 tick の時間の上限を超えた処理は先に止まる。
次の表にない旧ルール `spawnChunkRadius`（Java 1.20.5〜1.21.8、既定値 `2`）も、常に読み込むスポーンチャンクの範囲の設定が BE にないため受け付けない。

<!-- generated:gamerules-unsupported -->

| Java 26.3 の名前 | 旧名 | Java の既定値 | 理由 |
| --- | --- | --- | --- |
| `allow_entering_nether_using_portals` | `allowEnteringNetherUsingPortals` | `true` | BE にはポータルでのネザーへの移動だけを止める設定がない。ランタイムが、ネザーに移ったプレイヤーを次の tick に元の位置へ戻すため、画面が一度切り替わることがある |
| `block_explosion_drop_decay` | `blockExplosionDropDecay` | `true` | BE で爆発のドロップの減り方を変えられるのは TNT だけで、ベッドなどブロックの爆発の設定がない |
| `elytra_movement_check` | `disableElytraMovementCheck` | `true` | エリトラの移動速度の検査（不正対策）に対応する設定が BE にない |
| `ender_pearls_vanish_on_death` | `enderPearlsVanishOnDeath` | `true` | 投げた人が死んだときにエンダーパールを残すかの設定が BE にない |
| `fire_spread_radius_around_player` | `allowFireTicksAwayFromPlayer` | `128` | Java の火の延焼距離に対応する設定が BE にない（BE が設定できるのは延焼のオン・オフで、0 をオフ、既定値の 128 をオンとして扱う） |
| `forgive_dead_players` | `forgiveDeadPlayers` | `true` | 怒った中立モブが、倒したプレイヤーへの怒りを解くかの設定が BE にない |
| `global_sound_events` | `globalSoundEvents` | `true` | ボスの出現音などを全員に聞かせるかの設定が BE にない |
| `lava_source_conversion` | `lavaSourceConversion` | `false` | 流れる溶岩を溶岩源にする設定が BE にない |
| `log_admin_commands` | `logAdminCommands` | `true` | 管理者のコマンドを Java サーバーのログに書くかの設定で、BE に対応する設定がない。遊びには影響しない |
| `max_block_modifications` | `commandModificationBlockLimit` | `32768` | BE の上限は 32768 ブロックで変えられない。ランタイムはこの値を保持し、それ以下の fill を分割して実行する。32768 を超える clone と、fill の hollow・outline は実行できない。32768 より小さい値は、BE のコマンドブロックに残る fill・clone に効かない |
| `max_command_forks` | `maxCommandForkCount` | `65536` | execute の分岐数の上限に対応する設定が BE にない。ランタイムは値を保持し、execute の 1 行が作る枝の上限にする。小さい値は、BE のコマンドブロックに残る execute に効かない |
| `max_command_sequence_length` | `maxCommandChainLength` | `65536` | ランタイムは値を保持し、1 回の実行が数えるコマンドの上限と、ランタイムで動くチェーンの長さの上限にする。BE の maxCommandChainLength は設定しない。小さい値は、BE のコマンドブロックに残るチェーンに効かない |
| `max_entity_cramming` | `maxEntityCramming` | `24` | BE にエンティティの詰め込みによるダメージがなく、上限を設定できない |
| `max_minecart_speed` | `minecartMaxSpeed` | `8` | トロッコの最高速度の設定が BE にない |
| `max_snow_accumulation_height` | `snowAccumulationHeight` | `1` | 降雪で積もる雪の高さの設定が BE にない |
| `mob_explosion_drop_decay` | `mobExplosionDropDecay` | `true` | BE で爆発のドロップの減り方を変えられるのは TNT だけで、モブの爆発の設定がない |
| `player_movement_check` | `disablePlayerMovementCheck` | `true` | プレイヤーの移動速度の検査（不正対策）に対応する設定が BE にない |
| `players_nether_portal_creative_delay` | `playersNetherPortalCreativeDelay` | `0` | クリエイティブでポータルに入ってから移動するまでの時間の設定が BE にない |
| `players_nether_portal_default_delay` | `playersNetherPortalDefaultDelay` | `80` | ポータルに入ってから移動するまでの時間の設定が BE にない |
| `raids` | `disableRaids` | `true` | 襲撃を止める設定が BE にない。不吉な予感を持つプレイヤーが村に入ると襲撃が起き得る |
| `reduced_debug_info` | `reducedDebugInfo` | `false` | Java のデバッグ画面（F3）の情報を減らす設定で、BE にはデバッグ画面がない |
| `show_advancement_messages` | `announceAdvancements` | `true` | BE では進捗の達成をチャットに知らせない |
| `spawn_monsters` | `spawnMonsters` | `true` | BE の設定はモブ全体に作用する。敵対モブだけに絞るルールが BE にない |
| `spawn_wardens` | `doWardenSpawning` | `true` | ウォーデンの発生だけを止める設定が BE にない。スカルクシュリーカーから現れ得る |
| `spawner_blocks_work` | `spawnerBlocksEnabled` | `true` | スポナーを止める設定が BE にない |
| `spectators_generate_chunks` | `spectatorsGenerateChunks` | `true` | スペクテイターがチャンクを生成するかの設定が BE にない |
| `spread_vines` | `doVinesSpread` | `true` | ツタの広がりだけを止める設定が BE にない。ランダムティックが動いていればツタが伸びる |
| `universal_anger` | `universalAnger` | `false` | 怒った中立モブが近くのプレイヤー全員を襲う設定が BE にない |
| `water_source_conversion` | `waterSourceConversion` | `true` | 流れる水を水源にしない設定が BE にない |

<!-- /generated -->

## コマンドごとの形

どの形も受け付けないコマンドは[コマンド一覧](#コマンド一覧)にだけ載せる。

<!-- generated:command-forms -->

### advancement

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `advancement (grant\|revoke) <targets> …` | ○ | ランタイム |

### attribute

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `attribute <target> <attribute> (base\|get\|modifier) …` | ○ | ランタイム |

### bossbar

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `bossbar …` | ○ | ランタイム |

### clear

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `clear` | ○ | BE コマンド |
| `clear <targets>` | ○ | BE コマンド |
| `clear <targets> <item> …` | △ | 受け付けない値の例: `#minecraft:logs`。受け付けない理由: このアイテム・条件・修飾子に未対応。`execute store result` と `return run` が読む除去数・所持数（上限 0）は Java と同じ。カーソルと 2x2 クラフト欄のアイテムは数えない |

### clone

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `clone <begin> <end> <destination>` | ○ | BE コマンド。範囲の大きさが実行時に決まり、32768 ブロックを超えると BE の clone は失敗する |
| `clone <begin> <end> <destination> filtered <filter>` | △ | 受け付けない値の例: `#minecraft:logs`。受け付けない理由: ブロックタグ #minecraft:logs は BE のコマンド1個に書けない |
| `clone <begin> <end> <destination> filtered <filter> (force\|normal)` | △ | 受け付けない値の例: `#minecraft:logs`。受け付けない理由: ブロックタグ #minecraft:logs は BE のコマンド1個に書けない |
| `clone <begin> <end> <destination> filtered <filter> move` | △ | 受け付ける値の例: `~ ~ ~`。受け付けない理由: BE の clone move はコピー元とコピー先が重なると移動しない。重なる領域の移動は変換できない |
| `clone <begin> <end> <destination> masked` | ○ | BE コマンド。Java の clone filtered・masked はコピー元とコピー先が重なると失敗するが、BE は写す。実行時に領域が重ならないことを確認する必要がある。範囲の大きさが実行時に決まり、32768 ブロックを超えると BE の clone は失敗する |
| `clone <begin> <end> <destination> masked force` | ○ | BE コマンド。範囲の大きさが実行時に決まり、32768 ブロックを超えると BE の clone は失敗する |
| `clone <begin> <end> <destination> masked move` | △ | 受け付ける値の例: `~ ~ ~`。受け付けない理由: BE の clone move はコピー元とコピー先が重なると移動しない。重なる領域の移動は変換できない |
| `clone <begin> <end> <destination> masked normal` | ○ | BE コマンド。Java の clone filtered・masked はコピー元とコピー先が重なると失敗するが、BE は写す。実行時に領域が重ならないことを確認する必要がある。範囲の大きさが実行時に決まり、32768 ブロックを超えると BE の clone は失敗する |
| `clone <begin> <end> <destination> replace` | ○ | BE コマンド。範囲の大きさが実行時に決まり、32768 ブロックを超えると BE の clone は失敗する |
| `clone <begin> <end> <destination> replace (force\|normal)` | ○ | BE コマンド。範囲の大きさが実行時に決まり、32768 ブロックを超えると BE の clone は失敗する |
| `clone <begin> <end> <destination> replace move` | △ | 受け付ける値の例: `~ ~ ~`。受け付けない理由: BE の clone move はコピー元とコピー先が重なると移動しない。重なる領域の移動は変換できない |
| `clone <begin> <end> <destination> strict …` | × | clone の strict（隣接ブロックの更新抑止）は BE にない。通常配置への置換は更新を起こすため変換できない |
| `clone <begin> <end> to <targetDimension> <destination> …` | × | clone のディメンション指定は BE にない。execute in ではコピー元とコピー先を別々のディメンションにできない |
| `clone from <sourceDimension> <begin> <end> …` | × | clone のディメンション指定は BE にない。execute in ではコピー元とコピー先を別々のディメンションにできない |

### damage

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `damage <target> <amount> …` | ○ | ランタイム |

### data

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `data get block <target>` | × | このブロック NBT に未対応 |
| `data get block <target> <path> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data get entity <target>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data get entity <target> <path> …` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data get storage <target> …` | ○ | ランタイム |
| `data merge block <target> <nbt>` | △ | 受け付けない値の例: `{Tags:["a"]}`、`{Health:1f}`。受け付けない理由: このブロック NBT に未対応 |
| `data merge entity <target> <nbt>` | △ | 受け付けない値の例: `{Items:[]}`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data merge storage <target> <nbt>` | ○ | ランタイム |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) compute …` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) from block <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) from block <source> <sourcePath>` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) from entity <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) from entity <source> <sourcePath>` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`、`Pos[0]`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) from storage <source> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) string block <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) string block <source> <sourcePath> …` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) string entity <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`、`Pos[0]`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) string storage <source> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> (append\|merge\|prepend\|set) value <value>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> compute …` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> from block <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> from block <source> <sourcePath>` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> from entity <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> from entity <source> <sourcePath>` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`、`Pos[0]`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> from storage <source> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> string block <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> string block <source> <sourcePath> …` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> string entity <source>` | × | このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `~ ~ ~`、`Items[0].count`、`Pos[0]`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> string storage <source> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify block <target> <targetPath> insert <index> value <value>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) compute …` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) from block <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) from block <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`、`~ ~ ~`、`Items[0].count`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) from entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) from entity <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) from storage <source> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) string block <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) string block <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`、`~ ~ ~`、`Items[0].count`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) string entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) string storage <source> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> (append\|merge\|prepend) value <value>` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> compute …` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> from block <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> from block <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`、`~ ~ ~`、`Items[0].count`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> from entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> from entity <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> from storage <source> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> string block <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> string block <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`、`~ ~ ~`、`Items[0].count`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> string entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> string storage <source> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> insert <index> value <value>` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set compute …` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set from block <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set from block <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`、`~ ~ ~`、`Items[0].count`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set from entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set from entity <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set from storage <source> …` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set string block <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set string block <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`、`~ ~ ~`、`Items[0].count`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set string entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set string storage <source> …` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify entity <target> <targetPath> set value <value>` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) compute …` | × | compute（数値プロバイダー）に未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) from block <source>` | × | このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) from block <source> <sourcePath>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) from entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) from entity <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) from storage <source> …` | ○ | ランタイム |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) string block <source>` | × | このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) string block <source> <sourcePath> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) string entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) string storage <source> …` | ○ | ランタイム |
| `data modify storage <target> <targetPath> (append\|merge\|prepend\|set) value <value>` | ○ | ランタイム |
| `data modify storage <target> <targetPath> insert <index> compute …` | × | compute（数値プロバイダー）に未対応 |
| `data modify storage <target> <targetPath> insert <index> from block <source>` | × | このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> insert <index> from block <source> <sourcePath>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> insert <index> from entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> insert <index> from entity <source> <sourcePath>` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> insert <index> from storage <source> …` | ○ | ランタイム |
| `data modify storage <target> <targetPath> insert <index> string block <source>` | × | このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> insert <index> string block <source> <sourcePath> …` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data modify storage <target> <targetPath> insert <index> string entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> insert <index> string entity <source> <sourcePath> …` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data modify storage <target> <targetPath> insert <index> string storage <source> …` | ○ | ランタイム |
| `data modify storage <target> <targetPath> insert <index> value <value>` | ○ | ランタイム |
| `data remove block <target> <path>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `data remove entity <target> <path>` | △ | 受け付ける値の例: `Tags`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `data remove storage <target> <path>` | ○ | ランタイム |

### difficulty

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `difficulty` | ○ | ランタイム |
| `difficulty (easy\|hard\|normal\|peaceful)` | ○ | BE コマンド |

### effect

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `effect clear` | ○ | BE コマンド |
| `effect clear <targets>` | ○ | BE コマンド |
| `effect clear <targets> <effect>` | △ | 受け付けない値の例: `minecraft:luck`。受け付けない理由: BE の effect コマンドに対応するステータス効果がない: minecraft:luck |
| `effect give <targets> <effect> …` | △ | 受け付けない値の例: `minecraft:luck`。受け付けない理由: BE の effect コマンドに対応するステータス効果がない: minecraft:luck |

### experience

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `experience …` | ○ | ランタイム |

### fill

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `fill <from> <to> <block>` | △ | 受け付けない値の例: `minecraft:chest{Items:[]}`、`minecraft:jukebox{RecordItem:{}}`。受け付けない理由: このブロック NBT に未対応 |
| `fill <from> <to> <block> (destroy\|hollow\|keep\|outline)` | △ | 受け付けない値の例: `minecraft:chest{Items:[]}`、`minecraft:jukebox{RecordItem:{}}`。受け付けない理由: このブロック NBT に未対応。`hollow` と `outline` は 32,768 ブロックまで。`destroy` と `keep` は 32,768 ブロックを超えるとランタイムが分割して実行する |
| `fill <from> <to> <block> replace` | △ | 受け付けない値の例: `minecraft:chest{Items:[]}`、`minecraft:jukebox{RecordItem:{}}`。受け付けない理由: このブロック NBT に未対応 |
| `fill <from> <to> <block> replace <filter>` | △ | 受け付けない値の例: `minecraft:chest{Items:[]}`、`minecraft:jukebox{RecordItem:{}}`。受け付けない理由: このブロック NBT に未対応／ブロックタグ #minecraft:logs は BE のコマンド1個に書けない。条件が複数の BE の ID に分かれるブロック（`light`、ハーフブロックなど）とブロックタグ（`#<タグ>`）は、ランタイムが ID ごとに `fill` を実行する。`execute store result` と `return run` が読む変更数は Java と同じ |
| `fill <from> <to> <block> replace <filter> destroy` | × | fill の replace と destroy の組み合わせは BE にない |
| `fill <from> <to> <block> replace <filter> hollow` | × | fill の replace と hollow の組み合わせは BE にない |
| `fill <from> <to> <block> replace <filter> outline` | × | fill の replace と outline の組み合わせは BE にない |
| `fill <from> <to> <block> replace <filter> strict` | × | fill の strict（隣接ブロックの更新抑止）は BE にない。通常配置への置換は更新を起こすため変換できない |
| `fill <from> <to> <block> strict` | × | fill の strict（隣接ブロックの更新抑止）は BE にない。通常配置への置換は更新を起こすため変換できない |

### forceload

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `forceload add <from> …` | ○ | ランタイム。全体で 10 領域まで。100〜256 チャンクの範囲は最大 3 領域に分ける |
| `forceload query …` | × | forceload query は tickingarea で照会できない |
| `forceload remove …` | ○ | ランタイム。コマンドで追加した領域は、追加したときと同じ範囲だけを解除できる。Java で保存済みのチャンクは、範囲が一部だけ重なっても解除できる |

### function

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `function <name>` | ○ | ランタイム |
| `function <name> <arguments>` | ○ | ランタイム |
| `function <name> with block <source>` | × | ブロックの NBT 全体はマクロの引数にできない |
| `function <name> with block <source> <path>` | △ | 受け付ける値の例: `Items[0].count`。受け付けない理由: このブロック NBT に未対応 |
| `function <name> with entity <source>` | × | エンティティの NBT のこの読み書きに未対応 |
| `function <name> with entity <source> <path>` | △ | 受け付ける値の例: `Tags`、`Pos[0]`。受け付けない理由: エンティティの NBT のこの読み書きに未対応 |
| `function <name> with storage <source> …` | ○ | ランタイム |

### gamemode

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `gamemode <gamemode> …` | ○ | BE コマンド |

### give

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `give <targets> <item> …` | △ | 受け付けない値の例: `minecraft:stone[entity_data={id:"pig"}]`。受け付けない理由: このアイテム・条件・修飾子に未対応 |

### item

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `item (fill\|override) (block\|entity) <target> <slots> …` | × | このアイテム・条件・修飾子に未対応 |
| `item modify (block\|entity) <target> <slots> <modifier>` | × | このアイテム・条件・修飾子に未対応 |
| `item replace (block\|entity) <target> <slots> from (block\|entity) <source> <sourceSlots>` | ○ | ランタイム |
| `item replace (block\|entity) <target> <slots> from (block\|entity) <source> <sourceSlots> <modifier>` | × | このアイテム・条件・修飾子に未対応 |
| `item replace (block\|entity) <target> <slots> with <item> …` | △ | 受け付けない値の例: `minecraft:stone[entity_data={id:"pig"}]`。受け付けない理由: このアイテム・条件・修飾子に未対応 |

### kill

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `kill …` | ○ | BE コマンド |

### loot

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `loot give <players> fish <loot_table> <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot give <players> kill <target>` | × | ランタイムにも BE コマンドにも実装がない |
| `loot give <players> loot <loot_table>` | ○ | ランタイム |
| `loot give <players> mine <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot (insert\|spawn) <targetPos> fish <loot_table> <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot (insert\|spawn) <targetPos> kill <target>` | × | ランタイムにも BE コマンドにも実装がない |
| `loot (insert\|spawn) <targetPos> loot <loot_table>` | ○ | ランタイム |
| `loot (insert\|spawn) <targetPos> mine <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace block <targetPos> <slot> <count> fish <loot_table> <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace block <targetPos> <slot> <count> kill <target>` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace block <targetPos> <slot> <count> loot <loot_table>` | ○ | ランタイム |
| `loot replace block <targetPos> <slot> <count> mine <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace block <targetPos> <slot> fish <loot_table> <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace block <targetPos> <slot> kill <target>` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace block <targetPos> <slot> loot <loot_table>` | ○ | ランタイム |
| `loot replace block <targetPos> <slot> mine <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace entity <entities> <slot> <count> fish <loot_table> <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace entity <entities> <slot> <count> kill <target>` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace entity <entities> <slot> <count> loot <loot_table>` | ○ | ランタイム |
| `loot replace entity <entities> <slot> <count> mine <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace entity <entities> <slot> fish <loot_table> <pos> …` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace entity <entities> <slot> kill <target>` | × | ランタイムにも BE コマンドにも実装がない |
| `loot replace entity <entities> <slot> loot <loot_table>` | ○ | ランタイム |
| `loot replace entity <entities> <slot> mine <pos> …` | × | ランタイムにも BE コマンドにも実装がない |

### particle

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `particle <name>` | △ | 受け付けない値の例: `minecraft:dust{color:[1,0,0],scale:1}`。受け付けない理由: BE に対応のないパーティクル |
| `particle <name> <pos>` | △ | 受け付けない値の例: `minecraft:dust{color:[1,0,0],scale:1}`。受け付けない理由: BE に対応のないパーティクル |
| `particle <name> <pos> <delta> <speed> <count>` | △ | 受け付けない値の例: `minecraft:dust{color:[1,0,0],scale:1}`、`1 1 1`、`1`、`5`。受け付けない理由: BE に対応のないパーティクル／BE の particle で指定できない引数：拡散・方向（delta）／BE の particle で指定できない引数：速度（speed）／BE の particle で指定できない引数：個数（count=5） |
| `particle <name> <pos> <delta> <speed> <count> force` | × | BE の particle で指定できない引数：表示範囲（force）／BE に対応のないパーティクル／BE の particle で指定できない引数：拡散・方向（delta）、表示範囲（force）／BE の particle で指定できない引数：速度（speed）、表示範囲（force）／BE の particle で指定できない引数：個数（count=5）、表示範囲（force） |
| `particle <name> <pos> <delta> <speed> <count> force <viewers>` | × | BE の particle で指定できない引数：表示範囲（force）、表示対象（viewers）／BE に対応のないパーティクル／BE の particle で指定できない引数：拡散・方向（delta）、表示範囲（force）、表示対象（viewers）／BE の particle で指定できない引数：速度（speed）、表示範囲（force）、表示対象（viewers）／BE の particle で指定できない引数：個数（count=5）、表示範囲（force）、表示対象（viewers） |
| `particle <name> <pos> <delta> <speed> <count> normal` | △ | 受け付けない値の例: `minecraft:dust{color:[1,0,0],scale:1}`、`1 1 1`、`1`、`5`。受け付けない理由: BE に対応のないパーティクル／BE の particle で指定できない引数：拡散・方向（delta）／BE の particle で指定できない引数：速度（speed）／BE の particle で指定できない引数：個数（count=5） |
| `particle <name> <pos> <delta> <speed> <count> normal <viewers>` | × | BE の particle で指定できない引数：表示対象（viewers）／BE に対応のないパーティクル／BE の particle で指定できない引数：拡散・方向（delta）、表示対象（viewers）／BE の particle で指定できない引数：速度（speed）、表示対象（viewers）／BE の particle で指定できない引数：個数（count=5）、表示対象（viewers） |

### place

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `place feature <feature> …` | × | place template 以外の place は未対応 |
| `place jigsaw <pool> <target> <max_depth> …` | × | place template 以外の place は未対応 |
| `place structure <structure> …` | × | place template 以外の place は未対応 |
| `place template <template>` | △ | 変換可能なデータパック構造物が必要。BE の structure load に委譲 |
| `place template <template> <pos>` | △ | 変換可能なデータパック構造物が必要。BE の structure load に委譲 |
| `place template <template> <pos> <rotation>` | △ | 変換可能なデータパック構造物が必要。BE の structure load に委譲 |
| `place template <template> <pos> <rotation> <mirror>` | △ | 変換可能なデータパック構造物が必要。BE の structure load に委譲 |
| `place template <template> <pos> <rotation> <mirror> <integrity>` | △ | 変換可能なデータパック構造物が必要。BE の structure load に委譲。受け付けない理由: integrity < 1.0 のランダムなブロック欠落は未対応 |
| `place template <template> <pos> <rotation> <mirror> <integrity> <seed>` | △ | 変換可能なデータパック構造物が必要。BE の structure load に委譲。受け付けない理由: integrity < 1.0 のランダムなブロック欠落は未対応 |
| `place template <template> <pos> <rotation> <mirror> <integrity> <seed> strict` | × | place template の strict は未対応／integrity < 1.0 のランダムなブロック欠落は未対応 |

### playsound

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `playsound <sound> …` | ○ | BE コマンド。BE の playsound では Java のサウンドカテゴリを指定できない。対応する音や、音量・ピッチ・距離による聞こえ方は版によって変わり得る |

### random

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `random reset *` | ○ | ランタイム。何もせず成功し、結果は常に 0（Java は消した乱数列の数） |
| `random reset * <seed> …` | × | ランタイムにも BE コマンドにも実装がない |
| `random reset <sequence> …` | × | ランタイムにも BE コマンドにも実装がない |
| `random (roll\|value) <range>` | ○ | ランタイム。値の並びは Java と違う。`roll` は英語の文を全員のチャットに出す。`value` は実行者への表示を出さない |
| `random (roll\|value) <range> <sequence>` | × | ランタイムにも BE コマンドにも実装がない |

### recipe

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `recipe give <targets> *` | ○ | BE コマンド。recipe の * は、レシピの解放状態が変わらなくても BE では成功する（Java は失敗する） |
| `recipe give <targets> <recipe>` | △ | 受け付けない値の例: `a:b`。受け付けない理由: recipe give a:b: データパックのレシピは BE に移していない。プレイヤーはレシピを覚えず、このレシピで作れない |
| `recipe take <targets> *` | ○ | BE コマンド。recipe の * は、レシピの解放状態が変わらなくても BE では成功する（Java は失敗する） |
| `recipe take <targets> <recipe>` | △ | 受け付けない値の例: `a:b`。受け付けない理由: recipe take a:b: データパックのレシピは BE に移していない。行は失敗するが、プレイヤーがレシピを覚えていない状態は同じ |

### return

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `return (fail\|<value>)` | ○ | ランタイム |

### rotate

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `rotate <target> …` | ○ | ランタイム |

### say

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `say <message>` | ○ | BE コマンド |

### schedule

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `schedule …` | ○ | ランタイム |

### scoreboard

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `scoreboard objectives add <objective> <criteria>` | △ | 受け付けない値の例: `minecraft.mined:minecraft.red_bed`、`air`。受け付けない理由: この評価基準に未対応 |
| `scoreboard objectives add <objective> <criteria> <displayName>` | △ | 受け付けない値の例: `minecraft.mined:minecraft.red_bed`、`air`、`{storage:"a:b",nbt:"c"}`。受け付けない理由: この評価基準に未対応／スコアボードの表示設定のこの形に未対応 |
| `scoreboard objectives list` | × | スコアボードの表示設定のこの形に未対応 |
| `scoreboard objectives modify <objective> displayautoupdate <value>` | ○ | ランタイム |
| `scoreboard objectives modify <objective> displayname <displayName>` | △ | 受け付けない値の例: `{storage:"a:b",nbt:"c"}`。受け付けない理由: スコアボードの表示設定のこの形に未対応 |
| `scoreboard objectives modify <objective> numberformat …` | ○ | ランタイム |
| `scoreboard objectives modify <objective> rendertype (hearts\|integer)` | ○ | ランタイム |
| `scoreboard objectives remove <objective>` | ○ | ランタイム |
| `scoreboard objectives setdisplay <slot> …` | △ | 受け付けない値の例: `sidebar.team.red`。受け付けない理由: スコアボードの表示設定のこの形に未対応 |
| `scoreboard players (add\|remove\|set) <targets> <objective> <score>` | ○ | ランタイム |
| `scoreboard players display name <targets> <objective>` | ○ | ランタイム |
| `scoreboard players display name <targets> <objective> <name>` | △ | 受け付けない値の例: `{storage:"a:b",nbt:"c"}`。受け付けない理由: スコアボードの表示設定のこの形に未対応 |
| `scoreboard players display numberformat <targets> <objective> …` | ○ | ランタイム |
| `scoreboard players enable <targets> <objective>` | ○ | ランタイム |
| `scoreboard players get <target> <objective>` | ○ | ランタイム |
| `scoreboard players list …` | × | スコアボードのこの形に未対応 |
| `scoreboard players operation <targets> <targetObjective> <operation> <source> <sourceObjective>` | ○ | ランタイム |
| `scoreboard players reset <targets> …` | ○ | ランタイム |

### setblock

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `setblock <pos> <block>` | △ | 受け付けない値の例: `minecraft:jukebox{RecordItem:{}}`。受け付けない理由: このブロック NBT に未対応。NBT 付きで置けるのは、文のある看板、本を載せた書見台、`Items` を持つ容器だけ |
| `setblock <pos> <block> (destroy\|keep\|replace)` | △ | 受け付けない値の例: `minecraft:jukebox{RecordItem:{}}`。受け付けない理由: このブロック NBT に未対応 |
| `setblock <pos> <block> strict` | × | setblock の strict（隣接ブロックの更新抑止）は BE にない。通常配置への置換は更新を起こすため変換できない |

### setworldspawn

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `setworldspawn` | ○ | BE コマンド |
| `setworldspawn <pos>` | ○ | BE コマンド |
| `setworldspawn <pos> <rotation>` | ○ | BE コマンド。BE の spawnpoint/setworldspawn はリスポーン時の向きを指定できないため、Java の向きを落とした |

### spawnpoint

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `spawnpoint` | ○ | BE コマンド |
| `spawnpoint <targets>` | ○ | BE コマンド |
| `spawnpoint <targets> <pos>` | ○ | BE コマンド |
| `spawnpoint <targets> <pos> <rotation>` | ○ | BE コマンド。BE の spawnpoint/setworldspawn はリスポーン時の向きを指定できないため、Java の向きを落とした |

### spectate

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `spectate …` | ○ | ランタイム |

### spreadplayers

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `spreadplayers <center> <spreadDistance> <maxRange> …` | △ | 受け付ける値の例: `false`。受け付けない理由: `respectTeams` の `true` は、チームごとに散らす処理がないため実行できない |

### stopsound

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `stopsound <targets>` | ○ | BE コマンド |
| `stopsound <targets> * <sound>` | ○ | BE コマンド |
| `stopsound <targets> ambient` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ ambient だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> ambient <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> block` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ block だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> block <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> hostile` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ hostile だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> hostile <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> master` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ master だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> master <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> music` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ music だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> music <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> neutral` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ neutral だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> neutral <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> player` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ player だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> player <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> record` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ record だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> record <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> ui` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ ui だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> ui <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> voice` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ voice だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> voice <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |
| `stopsound <targets> weather` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリ weather だけを止められないため、対象のプレイヤーのすべての音を止める |
| `stopsound <targets> weather <sound>` | ○ | BE コマンド。BE の stopsound では Java のサウンドカテゴリを指定できないため、ほかのカテゴリで鳴らした同じ音も止まる |

### summon

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `summon <entity> …` | △ | 受け付けない値の例: `minecraft:illusioner`。受け付けない理由: この種類を召喚できない。NBT のキーごとの扱いは[エンティティと NBT](entities.md#召喚と保存エンティティの初期状態) |

### tag

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `tag <targets> …` | ○ | BE コマンド |

### team

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `team (add\|join) <team> …` | ○ | ランタイム |
| `team (empty\|remove) <team>` | ○ | ランタイム |
| `team leave <members>` | ○ | ランタイム |
| `team list …` | × | ランタイムにも BE コマンドにも実装がない |
| `team modify <team> …` | × | ランタイムにも BE コマンドにも実装がない |

### teleport

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `teleport …` | ○ | BE コマンド |

### tellraw

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `tellraw <targets> <message>` | ○ | 値によりランタイムまたは BE コマンド |

### time

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `time add <time>` | ○ | BE コマンド |
| `time of <clock> add <time>` | ○ | BE コマンド。時計は `minecraft:overworld` だけ |
| `time of <clock> (pause\|resume)` | ○ | BE コマンド。時計は `minecraft:overworld` だけ |
| `time of <clock> query …` | ○ | ランタイム。時計は `minecraft:overworld` だけ。ジ・エンドの時計は BE にない |
| `time of <clock> rate <rate>` | × | BE の時計は進む速さを変えられない |
| `time of <clock> set <time>` | ○ | BE コマンド。時計は `minecraft:overworld` だけ |
| `time of <clock> set <timemarker>` | △ | 受け付ける値の例: `minecraft:day`。受け付けない理由: BE に直接対応する時刻の操作がない。時計は `minecraft:overworld` だけ。`day`・`noon`・`night`・`midnight` だけ |
| `time (pause\|resume)` | ○ | BE コマンド |
| `time query …` | ○ | ランタイム。timeline はバニラの 4 種だけ。ジ・エンドで実行した `time query time` は、その時計が BE にないため失敗する |
| `time rate <rate>` | × | BE の時計は進む速さを変えられない |
| `time set <time>` | ○ | BE コマンド |
| `time set <timemarker>` | △ | 受け付ける値の例: `minecraft:day`。受け付けない理由: BE に直接対応する時刻の操作がない。`day`・`noon`・`night`・`midnight` だけ |

### title

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `title <targets> (actionbar\|subtitle\|title) <title>` | ○ | 値によりランタイムまたは BE コマンド |
| `title <targets> (clear\|reset)` | ○ | BE コマンド |
| `title <targets> times <fadeIn> <stay> <fadeOut>` | ○ | BE コマンド |

### trigger

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `trigger <objective> …` | ○ | ランタイム |

### weather

| 形 | 判定 | 実行先・制限 |
| --- | --- | --- |
| `weather (clear\|rain\|thunder)` | ○ | BE コマンド。weather の継続時間の既定値は BE に従う |
| `weather (clear\|rain\|thunder) <duration>` | ○ | BE コマンド |

<!-- /generated -->
