# アイテム・テキスト・ID の非対応と既知の誤差

[記号と確度の読み方](README.md#読み方)を先に見る。表の部分は [`npm run docs:compatibility`](README.md#再生成) が作る。

## アイテムのコンポーネント

<!-- generated:item-components -->

| コンポーネント | `give`・`item replace` | 条件（`clear`・`if items`） | 制限 |
| --- | --- | --- | --- |
| `attribute_modifiers` | △ | × | アイテムは渡すが、この働きは再現しない（警告は要対応） |
| `can_break` | ○ | × | ブロック ID の列挙だけ。タグ・状態・NBT の条件とマクロ行では失敗する。BE で同じ ID になるブロック（色違いのベッドなど）と、昔 ID を共有していたブロック（`stone` と花崗岩など）は区別しない |
| `can_place_on` | ○ | × | ブロック ID の列挙だけ。タグ・状態・NBT の条件とマクロ行では失敗する。BE で同じ ID になるブロック（色違いのベッドなど）と、昔 ID を共有していたブロック（`stone` と花崗岩など）は区別しない |
| `consumable` | △ | × | アイテムは渡すが、この働きは再現しない（警告は要対応） |
| `custom_data` | ○ | ○ | 型を保つ。積み重なるアイテムでは説明の見えない部分に入れ、説明がなければ1行増える（[方式](../runtime/items-and-predicates.md#積み重なるアイテムの独自データ981)） |
| `custom_model_data` | △ | ○ | 見た目は変わらない。条件で比べる値は残る。条件は有無と完全一致（`=`）だけ |
| `custom_name` | ○ | × | 書式つきの固定の文字だけ。255 バイトで切る。16 進の色は 16 色のうち近い色にし、取り消し線・下線は落とす（警告あり） |
| `damage` | ○ | × | BE の耐久値に収まる値だけ。それ以外は実行時に失敗する |
| `dyed_color` | △ | × | アイテムは渡すが、この見た目は再現しない（警告は注意） |
| `enchantment_glint_override` | △ | ○ | 光沢は変わらない。条件で比べる値は残る。条件は有無と完全一致（`=`）だけ |
| `enchantments` | ○ | × | BE で付かない種類・組み合わせは省き、上限を超えるレベルは下げる（警告あり） |
| `food` | △ | × | アイテムは渡すが、この働きは再現しない（警告は要対応） |
| `item_model` | △ | × | アイテムは渡すが、この見た目は再現しない（警告は注意） |
| `item_name` | ○ | × | `custom_name` がなければ BE の名前として付ける。容器・エンティティの NBT 読み出し、`nbt=`、進捗の条件に使う値も残る |
| `lore` | ○ | × | 固定の文字だけ。書式は `custom_name` と同じ。20 行・1 行 50 文字を超えると、BE での表示は未確認（警告あり） |
| `max_damage` | △ | × | アイテムは渡すが、この働きは再現しない（警告は要対応） |
| `max_stack_size` | △ | × | アイテムは渡すが、この働きは再現しない（警告は要対応） |
| `potion_contents` | ○ | × | 飲む・投げる・残留するポーションだけ。効果の矢では失敗する。色と名前、BE にない効果は省く（警告あり）。[効果の範囲と残る違い](#独自の効果を付けたポーション) |
| `rarity` | △ | × | アイテムは渡すが、この見た目は再現しない（警告は注意） |
| `stored_enchantments` | ○ | × | エンチャント済みの本だけ。BE の組み合わせとレベルの制限は enchantments と同じ |
| `tooltip_display` | △ | × | アイテムは渡すが、この見た目は再現しない（警告は注意） |
| `tooltip_style` | △ | × | アイテムは渡すが、この見た目は再現しない（警告は注意） |
| `trim` | △ | × | アイテムは渡すが、この見た目は再現しない（警告は注意） |
| `unbreakable` | ○ | × | 耐久値のないアイテムでは何もしない |
| `use_cooldown` | △ | × | アイテムは渡すが、この働きは再現しない（警告は要対応） |
| `written_book_content` | ○ | × | 署名済みの本の初版だけ。256 バイトを超えるページは分割し、全体で 50 ページまで。題は 16 バイトまで。ページのクリック操作は落とす（警告あり） |
| `count` | × | ○ | 個数の完全一致と範囲（`count~{min:1}`） |

<!-- /generated -->

コマンドでどちらにも使えないコンポーネント（指定した行は失敗する）：

<!-- generated:item-components-unsupported -->

`additional_trade_cost`、`attack_animation`、`attack_range`、`axolotl/variant`、`banner_patterns`、`base_color`、`bees`、`block_entity_data`、`block_state`、`block_transformer`、`blocks_attacks`、`break_sound`、`brewing_fuel`、`bucket_entity_data`、`bundle_contents`、`cat/collar`、`cat/sound_variant`、`cat/variant`、`charged_projectiles`、`chicken/sound_variant`、`chicken/variant`、`compostable`、`container`、`container_loot`、`cooking_fuel`、`cow/sound_variant`、`cow/variant`、`creative_slot_lock`、`cushion/color`、`damage_resistant`、`damage_type`、`death_protection`、`debug_stick_state`、`dispense_behavior`、`dye`、`enchantable`、`entity_data`、`equippable`、`firework_explosion`、`fireworks`、`fox/variant`、`frog/variant`、`glider`、`horse/variant`、`instrument`、`intangible_projectile`、`interact_animation`、`jukebox_playable`、`kinetic_weapon`、`llama/variant`、`lock`、`lodestone_tracker`、`map_decorations`、`map_id`、`map_post_processing`、`minimum_attack_charge`、`mob_visibility`、`mooshroom/variant`、`note_block_sound`、`ominous_bottle_amplifier`、`painting/variant`、`parrot/variant`、`piercing_weapon`、`pig/sound_variant`、`pig/variant`、`pot_decorations`、`potion_duration_scale`、`profile`、`provides_banner_patterns`、`provides_pottery_pattern`、`provides_trim_material`、`rabbit/variant`、`recipes`、`repair_cost`、`repairable`、`salmon/size`、`sheep/color`、`shulker/color`、`sign_text_back`、`sign_text_front`、`sulfur_cube_content`、`suspicious_stew_effects`、`tool`、`tropical_fish/base_color`、`tropical_fish/pattern`、`tropical_fish/pattern_color`、`use_effects`、`use_remainder`、`villager/variant`、`villager_food`、`waxed`、`weapon`、`wolf/collar`、`wolf/sound_variant`、`wolf/variant`、`writable_book_content`、`zombie_nautilus/variant`

<!-- /generated -->

- △ のコンポーネントは、付けてもアイテムは渡る。見た目の差は警告 `DP_ITEM_APPEARANCE`・`CMD_ITEM_APPEARANCE`（注意）、働きの差は `DP_ITEM_EFFECT`・`CMD_ITEM_EFFECT`（要対応）で出す。
- `filled_map` の `map_id`（1.20.4 以前は `map`）は、額縁に入れた地図だけに効く。持ち物・容器・落下アイテムでは、番号も絵もない地図になる（警告あり。[額縁](entities.md#額縁の中身)）。
- `banner_patterns` は、`data` で書く落下アイテム・容器・額縁の旗と、`summon` の旗に限って使える。柄が見えるのは額縁の中だけ（[額縁](entities.md#額縁の中身)）。
- アイテムのタグ（`#…`）、コンポーネントを除く指定（`!…`）、`item modify`、旧形式の述語は使えない。
- `execute if items`・`item replace` のスロットは、`container`・`hotbar`・`inventory`・`weapon`・`armor` と、落下アイテムと額縁（召喚したものと保存済みのもの）の `contents` だけ。どちらも読み書きできる（[落下アイテム](entities.md#落下アイテムの中身)、[額縁](entities.md#額縁の中身)）。額縁は `container.0` でも同じ中身を指す。ブロックは `container` だけ。
- `item replace` と `loot replace` でモブの装備を変えられるのは、防具立て・ゾンビ・スケルトン・ピグリン・村人・銅ゴーレムだけ。書けるのは ID・個数・損傷値で、ほかの成分（名前、エンチャント、`custom_data` など）が付いたアイテムではその行が失敗する。モブの装備は `item replace … from` の取得元と `execute if items` には使えない（[実測](../findings/05-コマンドの意味の違い/1014-item-slots.md)）。
- BE で 1 対 1 に決まらない ID は失敗する。
- Java と比べたのは代表的な値だけ（[名前・エンチャント・本・`custom_data`](../findings/04-Script-API/417-item-commands.md)、[損傷・`can_break`・`custom_model_data` など](../findings/04-Script-API/895-item-components.md)）。`predicate` と進捗で使える条件は[別の表](datapacks.md#アイテムの条件)。
- ルートテーブルの `enchant_randomly`・`enchant_with_levels` は、Java と同じ候補・割合・レベルで抽選する。BE で付かない種類（範囲ダメージ増加など）が選ばれたら、それだけを省いて渡す（警告あり）。データパックで定義したエンチャントは候補から除く（[実測](../findings/05-コマンドの意味の違い/1040-random-enchantments.md)）
- `can_place_on`・`can_break` は、ルートテーブルの `set_components` から `loot give` で配っても働く。ろうそくとシーピクルスは、BE が 1 つ置くたびに残りのスタックから両方を消すので、ランタイムが戻す（[実測](../findings/04-Script-API/1865-placed-candle-rest.md)）
- 変換前から容器・書見台・飾り壺・額縁などに入っているアイテムは、地形変換器が落とすデータのうち `custom_data`・`custom_model_data`・`enchantment_glint_override`・`item_name`・`custom_name`・`lore`・`unbreakable`・`can_break`・`can_place_on` と、[ポーションの独自の効果](#独自の効果を付けたポーション)を、`give` と同じ形で変換器が補う。旧 `tag` の同じデータとアイテムの中の中身も同じ（[実測](../findings/03-地形変換器-Chunker-1-21-0-Java-26-3-BE-1-26-60-形式/906-容器のアイテムの補完.md)）。残りは `ITEM_*` の警告に出る。

### 独自の効果を付けたポーション

`custom_effects`（1.20.4 以前は `custom_potion_effects`、1.20.1 以前は `CustomPotionEffects`）を付けたポーションは、飲む・投げる・残留するのどれも、ランタイムが Java の計算で効果を付ける（[実測](../findings/04-Script-API/1790-custom-potions.md)）。範囲、距離による弱まり、即時ダメージ・回復の量はワールドの Java の版に合わせる。元のポーションの効果（`potion`）は BE が付ける。

| 形 | 扱い |
| --- | --- |
| `give`・`item replace`・ルートテーブル・変換前から容器に入っているもの | 使える |
| BE にない効果（`glowing`・`luck` など） | その効果だけ省く（要対応。`DP_ITEM_EFFECT`・`CMD_ITEM_EFFECT`、置かれたものは `ITEM_DATA_DROPPED`） |
| `custom_color`・`custom_name` | 色と名前は変わらない（警告あり） |
| 効果の矢 | 独自の効果は付かない。`give` などの行は失敗し、置かれたものは `ITEM_DATA_DROPPED` に出る |
| 発射装置が撃つ、投げる・残留するポーション | 使える。変換前から入っているもの、プレイヤー・コマンド・ホッパーが後から入れたもの、コマンドで置いた発射装置のどれも同じ（[実測](../findings/04-Script-API/1805-dispensed-potions.md)） |

- 同じ効果の弱くて長いものは、Java では強いものが切れた後に現れるが、BE では現れない。
- 投げたポーションが飛んでいる間にワールドを閉じると、独自の効果は付かない。
- 発射装置が撃つポーションは、BE のほうが遅く、近くに落ちる（[届く距離](entities.md#発射装置が撃つ投射物)）。
- 発射装置の口に重なって立つ相手は、BE では直撃する。Java ではポーションが通り抜け、奥で割れる。
- 違う効果のポーションが入った発射装置に、撃った tick のうちにホッパーが同じポーションを同じスロットへ足すと、どれを撃ったかがわからず、独自の効果は付かない。
- プレイヤーが触れていない、BE が新しく作った地形の発射装置では、独自の効果は付かない。

### コマンドに書くアイテムの旧形式の `tag`

1.20.4 以前のワールド・パックで、アイテムに直接書く `tag` は、Java 1.20.5 と同じ形のコンポーネントに直す（[実測](../findings/09-コマンドの文法-Java-26-3/1643-written-item-tags.md)）。キーごとの対応は[召喚するアイテムの表](entities.md#召喚するアイテムの旧形式の-tag)と同じ。

| 書く場所 | 直せるキー | 直せないキーか値があるとき |
| --- | --- | --- |
| `give`・`item replace … with` | 表のキー | その行が失敗する。警告 `CMD_VERSION_UPGRADE`（要対応）にキーの名前を出す |
| `setblock` の容器の `Items` | 表のキー | その行が失敗する（要対応）。理由にキーの名前を出す |
| `data modify … set\|append\|prepend\|insert value` と、`data merge` のリスト（`Items` など） | 表のキー | 同上 |
| 今あるアイテムに混ぜる `data merge entity … {Item:{…}}` と `data modify … merge value` | 表のキー。ただし `Enchantments`・`StoredEnchantments`、ポーションのキー、`title`・`author`・`pages` のそろわない本、`Unbreakable:0b` と空の `CanDestroy`・`CanPlaceOn` は直せない | 同上 |
| `clear`、`nbt=`、`if data` のフィルタ（条件） | [下の表](#条件とパスに書く旧アイテム-tag) | その行が失敗する（要対応） |

- 混ぜる書き込みで直せないキーがあるのは、Java 1.20.4 ではリストごと置き換わるか効果が消えるのに、コンポーネントでは前のものが残るため。
- 直した後にそのコンポーネントを使えるかは[上の表](#アイテムのコンポーネント)に従う。ブロックタグや状態を書いた `CanDestroy`・`CanPlaceOn` は、直した後の行が失敗する。
- `merge value {tag:{Damage:0}}` は、損傷がもう 0 でも、BE では「変更あり」になる。

### 条件とパスに書く旧アイテム `tag`

1.20.4 以前のワールド・パックで、アイテムを `tag` で選ぶ条件と、`tag` の中を読むパスは、次のとおり直す（[Java 1.20.4 との照合](../findings/09-コマンドの文法-Java-26-3/1427-item-tag-filters.md)）。

| 書き方 | 直した後 | 範囲 |
| --- | --- | --- |
| 独自のキーのフィルタ `{tag:{key:1b}}` | `components."minecraft:custom_data"` の部分一致 | エンティティの根のフィルタ `{Item:{…}}`・`{SelectedItem:{…}}`・`{Inventory:[…]}`、容器の `{Items:[…]}`、飾り壺の `{item:{…}}`、パスの途中のフィルタ `Items[{…}]`・`Inventory[{…}]`・`SelectedItem{…}`、`nbt=`、`clear` |
| バンドルの中身のフィルタ `{id:"minecraft:bundle",tag:{Items:[…]}}` | `components."minecraft:bundle_contents"` の部分一致。入れ子も同じ | 同上（`clear` を除く）。`id` を書かないフィルタの `Items` もバンドルの中身として読む |
| パスの `tag.Items`・`tag.Items[…]`、その先の `Count`・`tag.…` | `components."minecraft:bundle_contents"` の下 | 読み取りと条件だけ。選んだアイテムを storage に写すと[旧い形](#旧形式のアイテムを-storage-に写す)になる |
| `SelectedItem.tag{key:1b}` | `components."minecraft:custom_data"{key:1b}` | `if\|unless data` と、後ろに独自のキーが続くパス |
| `CustomModelData` のフィルタ | `custom_model_data` | `clear` と、表示エンティティの根のフィルタ `{item:{…}}` だけ |

次の形は直さず、警告 `CMD_VERSION_UPGRADE`（要対応）を出す。`nbt=` では、読めない条件としてその行が失敗する。

- `Damage`・`display`・`Enchantments` など、バニラが意味を持つほかのキー
- 空の `tag:{}` と空の `Items:[]`
- `tag` と一緒に書いた、byte でない `Count`
- `if data`・`nbt=` のアイテムの `CustomModelData`（表示エンティティを除く。[#1891](https://github.com/tapu18/silkport/issues/1891)）
- 表示エンティティの `item` の中のバンドル
- JSON テキストの `nbt` に書いた `tag`

### 旧アイテム `tag` への書き込み

1.20.4 以前のワールドで、`data modify|remove` と `execute store` がアイテムの `tag` の中のパス（`Item.tag.…`、`Items[…].tag.…`、`HandItems[…].tag.…` など）に書く行は、次のとおり新しいパスに直す（[Java 1.20.4 との照合](../findings/09-コマンドの文法-Java-26-3/1418-item-tag-writes.md)）。直した後に書けるかどうかは、対象ごとの範囲（[エンティティ](entities.md)、[容器](commands.md)）に従う。

| 書き込み先 | 直した後 | 範囲 |
| --- | --- | --- |
| 作品が独自に決めたキー（`tag.UUID`・`tag.data.x` など） | `components."minecraft:custom_data"` の下 | `set`・`merge`・`append`・`prepend`・`insert`・`remove`・`execute store` |
| `tag.display.Name` | `components."minecraft:custom_name"` | `set`・`remove` |
| `tag.display.Lore` と、その行（`Lore[0]`・`Lore[]`） | `components."minecraft:lore"` | 全体は `set`・`append`・`prepend`・`insert`・`remove`、行は `set`・`remove` |
| `tag.CustomModelData`・`tag.Enchantments`・`tag.display.color` など、バニラが意味を持つほかのキー | 直さない | 警告 `CMD_VERSION_UPGRADE`（要対応） |
| `tag` 全体、`tag.display` 全体 | 直さない | 同上 |

- 名前と説明に直接書いた値が JSON テキストの文字列でない行は直さず、同じ警告を出す。Java 1.20.4 はその値を `tag` に残すが、新しい版では残せない。
- ほかの場所から写す値（`set from`）は変換時に分からない。ランタイムが JSON テキストとして読み、読めなければその行を失敗させる。看板の文（`front_text.messages`）からも写せる（[看板の文](commands.md#看板の文)）。

### 旧形式のアイテムを storage に写す

1.20.4 以前のワールド・パックで、容器・エンティティのアイテムを丸ごと storage や `marker` の `data` に写すと、値は Java 1.20.4 と同じ形（`Count`・`tag`）になる（[実測](../findings/09-コマンドの文法-Java-26-3/1762-bundle-contents-and-storage-stacks.md)）。storage のパスとフィルタは書かれたまま読むので、`one.tag.Items[0]`・`one.Count`・`one.tag.独自のキー` が使える。作者が storage に作った `tag`・`Items`・`Count` は変えない。

| 項目 | 範囲 |
| --- | --- |
| 写す元 | 容器の `Items` とその要素、飾り壺の `item`、エンティティの `Item`・`SelectedItem`・`Inventory`・`EnderItems`・`HandItems`・`ArmorItems`・表示エンティティの `item`、落下アイテムの NBT 全体。読める範囲は[容器](commands.md#容器の中身)と[エンティティ](entities.md)に従う |
| 旧い形にするもの | 個数、独自のキー、`Damage`・`CustomModelData`・バンドルの `Items`。落下アイテムの NBT 全体では名前・説明・エンチャント・`Unbreakable` も |
| 書き戻し | storage や `marker` の `data` から容器・エンティティへ写すとき、直接書いた値と同じ規則で新しい形に直す。`Count` がないか 0 以下ならアイテムはなくなる。直せないキーがあれば、その行が実行時に失敗する |
| `function … with block\|entity` | アイテムを選ぶパスでは、引数の名前も `Count`・`tag` になる |

- 損傷 0 の道具から写した値には `tag.Damage` が付かない。
- `id` は、名前が変わったアイテムでは今の名前になる。
- storage を通さず、容器やエンティティのパス・フィルタに `tag.Items` を書く行の範囲は[別の表](#条件とパスに書く旧アイテム-tag)。

### 頭の持ち主

ルートテーブルの `fill_player_head`（`entity` が `this`）は、`loot` を実行したプレイヤーの名前と UUID を、`player_head` のデータに書く（[実測](../findings/05-コマンドの意味の違い/2135-loot-player-head.md)）。Java と同じく、実行者がプレイヤーでないとき・いないとき・`entity` が `this` でないとき・頭でないアイテムには書かない。

| 項目 | 範囲 |
| --- | --- |
| 読めるパス | 1.20.5 以降は `components."minecraft:profile"` とその `name`・`id`。1.20.4 以前は `tag.SkullOwner.Name`・`tag.SkullOwner.Id` と、`if data` での `tag.SkullOwner`。プレイヤーの持ち物、容器、落下アイテム、額縁と、`nbt` 成分（看板の文を含む）で使える |
| storage への写し | アイテムを丸ごと写すと、1.20.4 以前では `tag.SkullOwner` の `{Name, Id}` になる。書き戻せる |
| 直さないもの | 1.20.4 以前の `tag.SkullOwner` 全体の読み取りと、`SkullOwner` を条件にしたフィルタ（警告 `CMD_VERSION_UPGRADE`） |
| 書き込み | `name` と `id` の両方を持つ値の丸ごとだけ。名前だけの値（`profile="名前"`・`SkullOwner:"名前"`）とスキンのデータを持つ値は受け付けない |
| 見た目 | 頭は持ち主のスキンにならない（警告は見た目の差）。スキンのデータ（`properties`・`Properties`）は持たず、読んでも値がない |

`item modify` の `fill_player_head` は使えない（#1759）。

### 数だけのリスト

変換元が Java 1.20.5〜1.21.4 のときは、Java と同じく、アイテムの `custom_data` の byte・int・long だけのリストを配列として持つ。`if data` やセレクタの `nbt=` にリストで書いた条件は一致せず、`append` などは数の型を配列に合わせて変える。ほかの版ではリストのまま持つ（[実測](../findings/05-コマンドの意味の違い/1619-item-number-lists.md)）。

## テキスト

<!-- generated:text-parts -->

| 成分・書式 | `tellraw`・`title` | `setblock` で置く看板 | 差・制限 |
| --- | --- | --- | --- |
| `text` | ○ | ○ |  |
| `translate`・`with` | △ | × | 翻訳キーが BE で同じ文になるとは限らない。ワールドに同梱されたリソースパックのキーは、`tellraw`・`title` ではそのパックの文になる。`fallback` は警告なしで落とす |
| `score` | ○ | × |  |
| `selector` | ○ | × | `separator` は落とす |
| `nbt`（storage・entity・block） | ○ | × | 行ごと失敗する |
| `keybind` | × | × | 行ごと失敗する |
| `object` | × | × | 行ごと失敗する |
| 色の名前・太字などの書式 | ○ | ○ | 見た目の一致は未確認 |
| 16 進の色 | △ | △ | 16 色のうち近い色にする。同梱パックが文字のシェーダーを置き換えているとき、`tellraw`・`title` の独自フォントの文では落とす |
| `hover_event` | △ | △ | 文字は出るが、説明は落とす |
| `font`・`insertion`・`shadow_color` | △ | △ | 落とす。`tellraw`・`title` の同梱パックのフォントでは、位置合わせの文字（`space`）を空白か空の文字に替え、高さが 64 を超える `bitmap` の文字を落とす。ほかの字形は移さず、文字のまま出す |

<!-- /generated -->

アイテムの名前・説明文は、ルートテーブルの `set_name`・`set_lore` で `entity` が `this` のときだけ、`nbt`・`score`・`selector` を使える。Java と同じく、アイテムを渡すたびに、その時の値を、`loot` を実行したエンティティ自身の位置を基準に読んで文字にする（[実測](../findings/05-コマンドの意味の違い/1846-loot-text.md)）。次のものは名前・説明文を付けずに渡す。

- `entity` がないか `this` でないもの、BE で読めない値（`DP_LOOT_TABLE` で警告する）。前者は Java でも値にならない
- 実行者がいない `loot`、2 体以上に当たる `score`、名前のない Mob の `selector`（警告しない）
- `give` などのコマンドと `set_components` に書いたもの。コマンドは行ごと失敗する

成分ごとの理由と配布マップでの頻度は[テキスト成分](../text-components.md)にある。看板のうち、`setblock` 以外で中身つきの看板を置く形（`fill` など）は使えない。

## クリック

<!-- generated:click-actions -->

| クリックの操作 | `tellraw`（フォーム） | 看板 |
| --- | --- | --- |
| `run_command`：`trigger` | ○ | ○ |
| `run_command`：`function` | ○ | ○ |
| `run_command`：`setblock` | ○ | ○ |
| `run_command`：`execute` | ○ | ○ |
| `run_command`：`tp` などほかの命令 | × | ○ |
| `suggest_command` | × | × |
| `open_url` | × | × |
| `copy_to_clipboard` | × | × |
| `change_page` | × | × |
| `show_dialog` | × | × |
| `custom` | × | × |

<!-- /generated -->

- BE のチャットの文字は押せないため、`tellraw` は文を出したうえで、選択肢のフォームを開く。実クライアントでの見た目と操作は未確認（[実測](../findings/04-Script-API/416-tellraw-click-runtime.md)）。
- 使える命令でも、中の命令を[受け付けない](commands.md)場合は動かない。翻訳・スコアなど、固定でない文字に付けたクリックも動かない。
- マクロの行は、値が文の外（`execute` の条件など）だけに入るなら、上の表のとおりに使える。値が文の中に入る行は、選択肢を表示のときに作る。値が入る命令は `function`（引数は compound を直接書いた形）と `trigger` だけが使え、ほかは警告する（[実測](../findings/58-tellraw-のクリック命令と-BE-の代替入力-415/1116-実行時に決まる選択肢.md)）。
- storage に保存した文を `nbt` 成分の `interpret` やマクロで表示する行も、`function` と `trigger` の命令だけが選択肢になる。ほかの命令や操作は、保存する行で警告する。
- `open_url` などの操作は、行き先の文字列をチャットに添える。
- `title` の文字に付いたクリックは落とす。
- 看板は、押した人の権限に関係なく Java と同じ権限（レベル 2）で実行する。それを超える命令は Java でも失敗するため登録しない（[実測](../findings/58-tellraw-のクリック命令と-BE-の代替入力-415/03-看板のクリック命令の実行文脈とBEの対応-589.md)）。

## 対応する ID がないもの

### 効果

<!-- generated:missing-effects -->

`dolphins_grace`、`freezing`、`glowing`、`luck`、`unluck`

<!-- /generated -->

`effect` に指定すると失敗する（[実測](../findings/27-地形とコマンドのブロック状態の対応差-111/07-ステータス効果の付与-解除-319.md)）。

### 粒子

<!-- generated:missing-particles -->

`ash`、`block`、`block_marker`、`crimson_spore`、`damage_indicator`、`dust`、`dust_color_transition`、`effect`、`elder_guardian`、`enchanted_hit`、`entity_effect`、`falling_dust`、`flash`、`geyser`、`geyser_base`、`geyser_plume`、`geyser_poof`、`instant_effect`、`item`、`item_cobweb`、`item_slime`、`landing_honey`、`landing_lava`、`landing_obsidian_tear`、`nautilus`、`noxious_gas_cloud`、`sculk_charge`、`sculk_charge_pop`、`sweep_attack`、`tinted_leaves`、`trail`、`underwater`、`vibration`、`warped_spore`、`white_ash`

<!-- /generated -->

ほかの粒子も、近い見た目への置き換えになる。受け付けるのは 1 個をその場に出す形だけで、拡散・速度・個数・表示対象を指定した行は失敗する（[形の一覧](commands.md#particle)）。

### 音

<!-- generated:missing-sounds -->

`block.fungus.fall`、`block.fungus.hit`、`block.lily_pad.place`、`entity.boat.paddle_land`、`entity.cod.ambient`、`entity.fishing_bobber.retrieve`、`entity.illusioner.mirror_move`、`entity.illusioner.prepare_blindness`、`entity.illusioner.prepare_mirror`、`entity.player.attack.knockback`、`entity.player.attack.sweep`、`entity.player.breath`、`entity.puffer_fish.blow_out`、`entity.puffer_fish.blow_up`、`entity.puffer_fish.sting`、`entity.salmon.ambient`、`entity.snow_golem.ambient`、`entity.tropical_fish.ambient`、`entity.zombie.infect`、`event.mob_effect.freezing`、`music.nether.warped_forest`

<!-- /generated -->

ほかの音も対応表による置き換えで、聞こえ方は未確認。音のカテゴリは落とす。上の音や独自の音を `stopsound` で指定した行は、成功するが何も止まらない（警告あり）。データパックやリソースパックの独自の音は使えない。出典は [ID 対応表の出典](../id-mapping-sources.md)。
