# `interaction` の当たり判定の広がりと、2 本目の開始の画面（#1864）

2026-12-29、BDS 1.26.71.1、Java 1.20.4・26.3。対象の作品は「リバーシ（Reversi v1.1.0）」（作者 Yurufu、MIT、JE 1.20.4、[許諾台帳](../../world-permissions.md)）。所有者の報告「開始の設定のインターフェースが使えない」（#48）の原因を調べた。

**擬似プレイヤーで報告を再現し、原因を特定して直した。** 視線を通す入力（`interact()`、頭からの光線）では、渡した一式の開始の画面のボタンは 1 つも押せない。操作の手順の `right_click` は光線を使わないので、これを見つけられなかった。

実クライアントでは測っていない。

## 開始の画面の作り

壁の 0.001 手前に、ボタンごとに `text_display`（文字）と `interaction`（当たり判定）を置く。どちらも前面が同じ位置にそろう。ボタンは「黒で参加」「白で参加」「開始」の 3 つで、互いに 1 ブロック以内に並ぶ。視線の先のボタンの文字に下線を付ける。

## 操作ごとの差

同じ位置に立ち、同じ点を見て右クリックした。Java は 1.20.4 + Carpet、BE は GameTest の擬似プレイヤー。1 回ずつ。

| 操作 | Java 1.20.4 | 渡した一式（`1187953d`） | #1816 の後の main（`e7db9062`） | この修正の後 |
| --- | --- | --- | --- | --- |
| 黒で参加を押す | 参加する | **何も起きない** | **「開始」に当たり、参加者なしで CPU どうしの対局が始まる** | 参加する |
| 白で参加を押す、もう一度押す | 参加する、取り消す | **何も起きない** | 黒の操作で対局が始まり、ボタンがない | 参加する、取り消す |
| 開始を押す | 対局が始まる | **何も起きない** | 同上 | 対局が始まる |
| 見たボタンの文字に下線 | 3 つとも付く | **「参加」には付かない**（原因 3） | **「参加」には付かない**（原因 3） | 3 つとも付く |

### 見えるものの差（修正の後も残る）

| もの | Java 1.20.4 | BE | 受け持ち |
| --- | --- | --- | --- |
| 参加した人の頭 | 「CPU」の文字が消え、頭が出る | 「CPU」の文字が消え、何も出ない | #1759 |
| 画面の背景の板、石の見本 | 壁に沿って立つ | モデルに回転が入らず、水平に寝る（生成したモデルの形から） | #874 |
| 文字の言語 | 日本語のクライアントの 1 人用では日本語になる見込み（推定。サーバーでは英語） | 英語（`Entry`・`Start Game`） | なし（作品はアイテムの既定の名前で言語を見分ける） |
| 入ったときの案内 | 同梱の言語ファイルの文か、`fallback` の文 | 翻訳キーがそのまま渡る | #1760 |

`text_display` の個体・位置・文字は、どの版の BE でも Java と同じだけあった。実クライアントの画面に出るかは確かめていない。

## 原因 1：渡した一式では、文字の個体がクリックを受け止める

#1816 の前の `text_display` は、大きさ 0 でも光線に当たる。前面が `interaction` とそろうので、先に当たる。

| 変えたもの（渡した一式の写し） | 「黒で参加」を狙った `interact()` |
| --- | --- |
| そのまま。壁をなくす、ガラスにする | false。`interaction` に届かない |
| `interaction` を 0.0005〜0.002 手前へ | 届かない |
| `interaction` を 0.005 以上手前へ | 届く |

壁は関係しない。#1816 が表示エンティティを `snowball` として動かすようにしたので、今の main では起きない。

## 原因 2：#1816 の後は、`interaction` の当たり判定が約 1 ブロック広い

`interaction` を `llama_spit` として動かすと、`interact()` の光線は箱の外 1 ブロック近くでも当たる。隣のボタンの判定が、狙ったボタンの判定に重なる。

幅 0.8、高さ 0.3 の箱を 2.6 ブロック先に置き、縁から離れた所を狙った。「残る」は、溶岩に 40 tick 入れ、矢を真上から当てた後。

| `runtime_identifier` | 横に外れ始める | 上に外れ始める | 下に外れ始める | 同じマスにブロックを置ける | 溶岩と矢で残る |
| --- | --- | --- | --- | --- | --- |
| なし | 0.11〜0.13 | 0.25〜0.30 | 0.20〜0.25 | 置けない | 残る |
| `llama_spit` | 1.1 でも当たる | 1.05 でも当たる | 0.65〜1.05 | 置ける | 残る |
| `balloon` | 0.11〜0.13 | 0.25〜0.30 | 0.20〜0.25 | 置ける | **消える** |
| `shulker_bullet` と、箱と同じ大きさの `custom_hit_test` | 0.05〜0.20 | 0.20〜0.35 | 0.20〜0.35 | 置ける | 残る |

- `fireball`・`wither_skull`・`wither_skull_dangerous`・`wind_charge_projectile`・`breeze_wind_charge_projectile` は、`llama_spit` と同じく 0.9 ブロック手前から当たる
- `llama_spit` の `custom_hit_test` を小さく（大きさ 0 や負に）しても、横に 0.7 ブロック外まで当たる
- `shulker_bullet` は、`custom_hit_test` がないと定義の箱の大きさを使わない
- `balloon` は、`beforeEvents.entityHurt` を取り消しても割れる。火、雪玉、ウィンドチャージ、釣り竿でも消えた
- `small_fireball`・`dragon_fireball`・`ice_bomb`・`thrown_trident`・`ender_pearl` はクリックを受けない。`tnt_minecart`・`ender_crystal` は同じマスに置けない
- なしと `shulker_bullet` にも残る 0.1〜0.3 ブロックの広がりは Java にない。上下 0.3 ブロックあけて並べた箱の間を狙うと、Java は何にも当たらず、BE は下の箱に当たる

このため `interaction` は `shulker_bullet` として動かし、大きさごとの `custom_hit_test` を付ける。

### 大きさを後から変えると、クリックがまったく当たらなくなる

`custom_hit_test` を持つ `component_groups` をイベントで足すと、`shulker_bullet` の個体はどこを狙っても当たらなくなる（`runtime_identifier` なしなら当たる）。戻す方法を比べた。

| したこと | 当たるか |
| --- | --- |
| 何もしない、`setRotation`、タグ・名前・効果を付ける | 当たらない |
| 同じ tick に、同じ位置へ `teleport` | 当たらない |
| 次の tick 以降に、同じ位置へ `teleport` | 新しい大きさで当たる |
| 召喚時に `spawnEntity` の `spawnEvent` で足す | 新しい大きさで当たる |
| サーバーを再起動する | 新しい大きさで当たる |

- `spawnEvent` に定義のないイベントを渡しても、失敗せずに召喚される。`triggerEvent` は失敗する。生成していない大きさを黙って通さないよう、ランタイムは `triggerEvent` の次の tick に `teleport` する
- `system.run` は、初期化の復元の中から呼ぶと同じ tick に実行された（呼んだ tick も実行の tick も 4）。次の tick にするには `system.runTimeout(…, 1)` を使う

### `getAABB` と BE の `dx` は、定義の箱を見ない

幅 2、高さ 2 の箱で、中心から横に離れた所を調べた。

| `runtime_identifier` | `getAABB().extent` | `getEntitiesFromRay` が当たる | BE の `testfor @e[…,dx=…]` が選ぶ |
| --- | --- | --- | --- |
| なし、`llama_spit` | 1 | 0.95 まで | 0.95 まで |
| `shulker_bullet` と `custom_hit_test` | **0.156** | 0.95 まで | 中心でも選ばない（高さ 1.2〜） |

`shulker_bullet` の AABB は、定義に関わらず 0.3125 ブロックの立方体になる。作品は視線の先を `dx=0` で探して下線を付けるので、クリックは当たっても下線が付かなくなった。ランタイムは `interaction` の箱を NBT の大きさから求める（範囲セレクタ、感圧板の上への退避、リーチの判定）。BE のコマンドのまま動く `dx` のセレクタだけは、小さい箱で選ぶ。

### `llama_spit` は、斜めの `getEntitiesFromRay` でも箱の外に当たる

幅 1、高さ 1 の箱の 1.48 下、手前 1.2 から見上げた光線が当たるまでの距離。箱の下の縁を通る角度は約 36°。

| `runtime_identifier` | 25° | 35° | 40° | 55° |
| --- | ---: | ---: | ---: | ---: |
| なし、`balloon`、`shulker_bullet` と `custom_hit_test` | 当たらない | 当たらない | 2.15 | 1.68 |
| `llama_spit` | 1.14 | 0.84 | 0.75 | 0.59 |

`looking_at` もこの光線を使うので、`llama_spit` の間は見ていない `interaction` でも成立した。`shulker_bullet` に替えて直った。

### 擬似プレイヤーの縦の向きは、`tp` の後に毎 tick 10° ずつ 0 へ戻る

`tp` で -55° にすると、同じ tick は -55°、1 tick 後は -45°、2 tick 後は -35°、10 tick 後は 0° になった。`getViewDirection`・`getRotation`・`headRotation` は同じ値で、±30〜80° でも同じ速さで戻る。

`datapack/looking-at-touching-eyes` は見上げる判定を 2 tick 後に行っていたので、BE だけ -35° で見ていた。`llama_spit` の広い判定で偶然通り、直した後に落ちた。`tp` と同じ tick に見るように直した（Java の正解は変わらない）。

## 原因 3：引用符のない語を含む JSON の文を拒んでいた

作品は、表示中の文字を切り出し、マクロで `{"text":Entry,"underlined":true}` の形に戻して下線を付ける。Java 1.20.4 はこれを読む。ランタイムは `text: expected a JSON text component` で失敗していた。

Java 1.21.4 までの文は、標準の JSON として読めないときに、`interpret` と同じ緩い読み方（引用符のない語、単一引用符、`=`）で読むようにした。1.20.4 が拒む末尾のコンマと余分な文字は、これまでどおり拒む（[1.20.4 の記録](../../../packages/bridge/src/lenient-text-1-20/java.json)）。

## 根拠

- [`interaction-aim.servers.test.ts`](../../../packages/runtime-host/src/interaction-aim.servers.test.ts)：並べた 3 つの `interaction` に文字を重ね、12 か所を狙い、1 つの高さを `data modify` で変えて 3 か所を狙う。Java 26.3 の記録と BDS で、当たった個体が 14 か所で一致する。残る 1 か所は上の広がりの差
- [`convert/interaction-volume`](../../../scenarios/convert/interaction-volume.json)：中心から離れた範囲で `interaction` を選ぶ、タグを付ける、動かす、消す。関数とコマンドブロックの両方と、大きさを変えた後
- [`convert/lenient-display-text-1-20-4`](../../../scenarios/convert/lenient-display-text-1-20-4.json)：緩い JSON の 7 とおりと、下線の付け外し
- 作品での測定と、`runtime_identifier` の比較は使い捨て。このホストの `~/.local/share/silkport/h1864/`（`tools/`、`java2.json`、`be2-*.json`、`ray*.json`、`pad*.json`）だけに置く
