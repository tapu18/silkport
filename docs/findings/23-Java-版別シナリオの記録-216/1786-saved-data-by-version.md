# 1.20〜26.3 の Java が保存したデータの形と、今の読み取りが外す所（#1786）

2026-12-28、対象の 21 版（1.20〜26.2）と固定版 26.3 の公式サーバーで、同じ命令の列を実行してワールドを保存し、変換器が読むファイルを版の間で比べた。

- 記録: [`packages/bridge/src/saved-data/java/`](../../../packages/bridge/src/saved-data/java/) の `<版>.zip`（Java が書いたファイルのまま。地形は命令を実行した 2 チャンクだけ）と `record.json`（その版にない命令と、書き方を変えた命令）。命令の列は [`commands.ts`](../../../packages/bridge/src/saved-data/commands.ts)
- 読み取りの確認: [`saved-data.data.test.ts`](../../../packages/bridge/src/saved-data.data.test.ts)（CI で流す。サーバーは起動しない）
- 記録し直す: `node tools/record-saved-data.ts [版…]`（1 版 30 秒弱）。比べる: `node tools/compare-saved-data.ts shapes|readings|reports`

## 今の読み取りが外す所

26.3 のワールドを読んだ結果と違った所は、次の 4 件。どれも古い版だけで起きる。

| 差 | 版 | 結果 | 扱い |
| --- | --- | --- | --- |
| `scoreboard.dat` の `DisplaySlots` のキーが番号 | 1.20・1.20.1 | サイドバーなどの表示を落とす（警告あり） | #1783 |
| 装備の耐久値が `tag.Damage` | 1.20〜1.20.4 | 耐久値を落とす。減っていない装備にも警告を出す | #1827 |
| 馬の鞍と馬鎧が `SaddleItem`・`ArmorItem`・`body_armor_item` | 1.20〜1.21.4 | **報告なし**で落とす。1.20.4 以前の馬鎧は `Chest` の装備として読む | #1828 |
| コマンドブロック付きトロッコの既定の名前 `@` を保存する | 1.20〜1.20.4 | 名前が `@` のエンティティになる | #1829 |

どの版でも読んでいない保存データは 2 つ見つかった。ボスバー（#657 で読むようにした。[実測](../05-コマンドの意味の違い/657-saved-bossbars.md)）と、`schedule` の予約（#1830 で読むようにした。[実測](../21-schedule-の保存-再起動-123/1830-saved-schedules.md)）。

例外で読めなくなるファイルは、どの版にもなかった。

次は、26.3 と同じ値に読めた。

- 次元の一覧、目的変数・スコア・判定基準・描画の種類、チーム、storage（全部の型）、forceload（3 つの次元）、有効なデータパック
- ゲームルール（設定した 14 件）、時刻、天候、ワールドボーダーの中心と変化先、床の中の初期スポーン
- コマンドブロック 3 種（向き・条件・`auto`・`TrackOutput`・命令）、看板のクリック命令、`LOAD` のストラクチャーブロック、書見台のページ、樽のルートテーブル、押された感圧板とレールの予約
- エンティティの種類・位置・タグ・装備の ID、額縁の中身、絵画、marker の `data`、表示エンティティ、乗客

変換レポートの警告（`compare-saved-data.ts reports`）にも、上の表のほかに、読み落としによる差はなかった。残りの差は、項目の名前の違い、その版にない機能、1.21.1 以前の `Lock`（未対応と報告する）による。

## 版の境目

形が変わったのは 21 の境目のうち 13。1.20 → 1.20.1、1.20.3 → 1.20.4、1.20.5 → 1.20.6、1.21 → 1.21.1、1.21.2 → 1.21.3、1.21.6 → 1.21.7 → 1.21.8、1.21.9 → 1.21.10 では、比べたキーと型が同じだった。

### ファイルの場所

| データ | 1.20〜1.21.8 | 1.21.9〜1.21.11 | 26.1 以降 |
| --- | --- | --- | --- |
| スコアとチーム | `data/scoreboard.dat` | 同じ | `data/minecraft/scoreboard.dat` |
| storage | `data/command_storage_<名前空間>.dat` | 同じ | `data/<名前空間>/command_storage.dat` |
| forceload | 次元ごとの `data/chunks.dat` | 同じ | 次元ごとの `data/minecraft/chunk_tickets.dat` |
| ワールドボーダー | `level.dat` の `Border*` | 次元ごとの `data/world_border.dat` | 次元ごとの `data/minecraft/world_border.dat` |
| 初期スポーン | `level.dat` の `SpawnX`・`SpawnY`・`SpawnZ` | `level.dat` の `spawn {pos, dimension, yaw, pitch}` | 同じ |
| ゲームルール | `level.dat` の `GameRules` | 同じ（1.21.11 だけ `game_rules`） | `data/minecraft/game_rules.dat` |
| 時刻 | `level.dat` の `DayTime` | 同じ | `data/minecraft/world_clocks.dat` |
| 天候 | `level.dat` の `raining`・`rainTime` など | 同じ | `data/minecraft/weather.dat` |
| 難易度 | `level.dat` の `Difficulty`・`DifficultyLocked` | 同じ | `level.dat` の `difficulty_settings` |
| ボスバー | `level.dat` の `CustomBossEvents` | 同じ | `data/minecraft/custom_boss_events.dat` |
| `schedule` の予約 | `level.dat` の `ScheduledEvents` | 同じ | `data/minecraft/scheduled_events.dat` |
| 次元のフォルダ | `./`・`DIM-1`・`DIM1` | 同じ | `dimensions/minecraft/<名前>` |

### キーと値

| 境目 | 変わったもの |
| --- | --- |
| 1.20.1 → 1.20.2 | `DisplaySlots` のキー（下の表）。エフェクトの `ActiveEffects {Id, …}` → `active_effects {id, …}`、ポーションの `CustomPotionEffects` → `custom_potion_effects` |
| 1.20.2 → 1.20.3 | スコアに `display`・`format`、目的変数に `format`・`display_auto_update` が増える。飾り壺が中身を持つ。文だけの名前の JSON が `{"text":"CB"}` から `"CB"` になる |
| 1.20.4 → 1.20.5 | アイテムの `Count`（byte）・`tag` → `count`（int）・`components`。旗の `Patterns` → `patterns`、頭の `SkullOwner` → `profile`、リードの `Leash {X, Y, Z}` → `leash`（int の配列）、馬の `ArmorItem` → `body_armor_item`。コマンドブロックとトロッコの既定の名前 `@` を保存しなくなる。オオカミに `variant` が増える |
| 1.20.6 → 1.21 | 属性の `Attributes {Name, Base, Modifiers}` → `attributes {id, base, modifiers}` |
| 1.21.1 → 1.21.2 | 容器の `Lock`（文字列）→ `lock`（アイテムの条件）。ボートが木の種類ごとの ID になる。サケに `type` が増える |
| 1.21.3 → 1.21.4 | `custom_model_data` が整数から `{floats}` になる。かまどの `BurnTime`・`CookTime` → `lit_time_remaining`・`cooking_time_spent` など |
| 1.21.4 → 1.21.5 | 名前・文・看板の行・目的変数とチームの表示名が、JSON の文字列から NBT になる。`HandItems`・`ArmorItems`・`SaddleItem`・`body_armor_item`・豚の `Saddle` → `equipment`。`FallDistance`（float）→ `fall_distance`（double）、額縁と絵画の `TileX`・`TileY`・`TileZ` → `block_pos`、ファントムの `Size` → `size`。`chunks.dat` の `Forced`（long の配列）→ `tickets[]`。エンチャントの `levels`、`can_break` の `predicates`、`dyed_color` の `rgb` の包みがなくなる。チームとボスバーが既定値の項目を保存しなくなる |
| 1.21.5 → 1.21.6 | リードでつないだ動物に `home_pos`・`home_radius`、ブロックエンティティに空の `components` が増える |
| 1.21.8 → 1.21.9 | ワールドボーダーと初期スポーンの場所（上の表） |
| 1.21.10 → 1.21.11 | ゲームルールの名前と型：`keepInventory: "true"`（文字列）→ `minecraft:keep_inventory: 1b`（真偽は byte、数は int）。ワールドボーダーの `lerp_time` と `warning_time` の単位が、ミリ秒と秒から tick になる |
| 1.21.11 → 26.1 | ファイルの場所（上の表）。ほかは項目が増えただけ |
| 26.1 → 26.2 | `HurtByTimestamp` と、カエル・オウムの `Age`・`ForcedAge`・`AgeLocked` を保存しなくなる |
| 26.2 → 26.3 | チャンクのパレットと、表示エンティティ・落下ブロックの状態：`{Name, Properties}` → `{id, properties}`。状態がすべて既定値のブロックは文字列になる。飾り壺の `sherds` がリストから面ごとの compound になる。かまどと醸造台の時間が short から int になる |

`lerp_time` の単位は、変換器の結果に影響しない。0 より大きいかどうか（変化の途中か）だけを見ている。

`DisplaySlots` のキーの対応。番号は 1.20・1.20.1、名前は 1.20.2 以降。

| 番号 | 名前 |
| --- | --- |
| `slot_0` | `list` |
| `slot_1` | `sidebar` |
| `slot_2` | `below_name`（1.20・1.20.1 のコマンドでは `belowName`） |
| `slot_3`〜`slot_18` | `sidebar.team.<色>`。順に black、dark_blue、dark_green、dark_aqua、dark_red、dark_purple、gold、gray、dark_gray、blue、green、aqua、red、light_purple、yellow、white |

## 比べた範囲

- ファイル: `level.dat`、上の表のファイル、チャンクの `block_entities`・`block_ticks`・パレット、`entities/` の NBT
- 目的変数 24 個（全 19 スロットを含む）、チーム 2 個、storage 3 個、ゲームルール 14 件、ブロック約 40 種、アイテム約 20 種、エンティティ約 40 種
- その版にないため省いた命令は `record.json` の `omitted` にある。1.20〜1.20.2 はスコアの表示名と数値の書式、飾り壺の中身など、1.21.8 以前は銅のゴーレム・マネキン・棚など

## 測っていないこと

- `generated/` の構造物。レッドストーンで動かした `SAVE` のストラクチャーブロックは、ファイルを書かなかった
- 難易度のロック。サーバーのコマンドでは設定できない
- 地形のブロックの対応（Chunker の担当）と、変換した後の BE での結果。読み取った値だけを比べた
- プレイヤーのデータ、`raids.dat`・`random_sequences.dat` など、変換器が読まないファイルの意味
- 載せていない種類のエンティティとブロックエンティティ。差がないことは、記録にある形についてだけ言える

## 記録の道具の注意

- 試し取りの 1.20 は、強制読み込み済みのチャンクだけに `forceload add` をもう一度実行すると、まだ保存していない最初の設定を `chunks.dat` に書かなかった。命令の列では、同じチャンクを 1 回だけ指定する
- 頭のブロックにプレイヤー名だけを書くと、Java が Mojang に問い合わせて、実在の人の UUID と署名を保存する版がある。記録では、自作の `Id` と `Properties` を使う
