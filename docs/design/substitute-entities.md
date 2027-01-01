# 5.8 代替エンティティ

[設計の正本](../design.md#58-代替エンティティ) の詳細。

15本すべてが使うため、最優先の部品とする。パックに同梱し、ワールド内の既存エンティティは初期化時に置き換える。

| 種類 | 難度 | 代替 |
| --- | --- | --- |
| `marker` | 低 | 不可視のカスタムエンティティ |
| `interaction` | 中 | 当たり判定だけのエンティティ＋クリックイベント |
| `text_display` | 中〜高 | カスタムエンティティでの文字表示。背景、向き、拡大縮小の再現度が課題 |
| `item_display` / `block_display` | 高 | モデルを持つカスタムエンティティ。リソースパックのモデル変換が必要 |

`marker` は [判断 #525](https://github.com/tapu18/silkport/issues/525) で専用カスタム個体＋型付き仮想 NBT を承認した。生成するビヘイビアーパックに `je2be:marker` を同梱し、保存済み個体を初期化時に復元する。`summon marker` は NBT の有無によらずランタイムで召喚し、ランタイムの型は `minecraft:marker`、BE に残すセレクタの型は `je2be:marker` とする。

`marker` と表示エンティティは `runtime_identifier` を `minecraft:snowball`、`interaction` は `minecraft:shulker_bullet` にし、`custom_hit_test` に当たり判定の箱を書く。大きさを変えた次の tick に同じ位置へ `teleport` しないと、クリックが当たらない。`getAABB` も定義の箱を返さないので、範囲の選択には NBT の大きさを使う（#1816・#1864。`llama_spit` などは約 1 ブロック外のクリックも取り、`balloon` は矢や溶岩で消える。[実測](../findings/04-Script-API/1864-interaction-hit-box.md)）。BE は mob として動く個体のあるマスにプレイヤーがブロックを置くのを拒み、大きさ 0 でも照準が当たるため（[実測](../findings/04-Script-API/1816-press-and-place.md)）。この種類はワールドの下で消えるので、ランタイムが下限の 16 ブロック下に留め、Java の座標で答える。

Java UUID は個体の `je2be:java_uuid`、タグは BE のタグに保持する。`data` は既存の型付き NBT codec（schemaVersion 1）で個体の動的プロパティへ分割保存し、`je2be:marker_nbt` の版・世代・分割数を最後に確定する。`data` の入れ子のキーは表示・当たり判定用のルートキーとは区別する。初期化の再試行は Java UUID と完了印で既存個体を照合し、二重生成を防ぐ。個体の削除とともに仮想 NBT も消える。クライアントでの描画は未確認（#484 の PoC と同じ制限）。`function … with entity` の引数は `data get entity` と同じ仮想 NBT 層から読み、パスのない読み出しと仮想 NBT 層にないパスは診断して失敗させる（#465）。

表示3種は [判断 #503](https://github.com/tapu18/silkport/issues/503) の案1に従い、`je2be:text_display`・`je2be:item_display`・`je2be:block_display` と型付き仮想 NBT を生成パックに同梱する。`summon` は NBT の有無にかかわらずランタイムで初期化し、Java の種類を使うセレクタと `data get` に公開する（#461）。個体の `je2be:java_uuid` に論理 UUID、`je2be:display_nbt` に schemaVersion 1 の型付き codec で表示フィールドを保存する。文字列上限は 32,767 UTF-8 byte。初期化中に失敗した個体は削除し、容量超過を成功扱いしない。

保存済みの Java 個体（#640）は、変換時に同じ `prepareDisplay` で正規化した仮想 NBT を初期化パックに書き、初回読み込みで召喚と同じ配置処理（`placeDisplay`）に渡す。26.2 以前の保存形式（`block_state {Name, Properties}`、JSON テキスト、型の混ざった数値リスト）は #782 の規則でそろえる。UUID の重複は変換時に除くため、復元では他の個体を走査せず、再試行の照合は個体のチャンク内だけで行う。UUID スコアは他の保存個体と同じく `selectScores` で移す。BE の表示用の個体は向きの縦成分（pitch）も保持するため、`data get`・テキストの投影は marker と同じく BE の向きから読む（#1991、[実測](../findings/04-Script-API/1991-display-pitch.md)）。乗客の個体と、テキストを静的な文字にできない個体は再配置せず、レポートに出す。

初期値は Java の読み戻し形式へ正規化する。変形は `translation`・`scale`・左右の quaternion の float リスト、表示寸法は float、duration は int、テキストのフラグと不透明度は byte とする。`start_interpolation` は保存パスに現れず、既定の空 `item` は存在しない。複合体変形と正の等方スケール＋平行移動の行列を受け、一般行列の分解は未対応として報告する。

四元数の誤差の扱い（#863）：Java は表示エンティティを読み込むたび（召喚・`data` の書き込み・保存個体の読み込み）に左右の回転を float で正規化し、読み出しと保存では値を変えない。変換・召喚・書き込みでは、`prepareDisplay` が同じ順序の float 演算で1回だけ正規化し、値は許容誤差なしで Java と一致させる。45度・30度などの回転は、正規化のたびに末尾の桁だけ違う2値の間を往復するため、Java ではチャンクの読み直しやワールドの再起動でも値が変わる。BE は個体を読み直しても正規化せず、最後に書いた値を保つ。読み直しの回数は両エディションで対応しないため合わせず、この差だけを許容する。根拠は[実測](../findings/40-表示エンティティの変形-表示設定-仮想-NBT-383/863-rotation-normalization.md)。

`data modify|merge|remove entity`・`execute store … entity`・`from entity` は、書いた値を現在の仮想 NBT に編集し、召喚と同じ `prepareDisplay` で正規化してから保存と投影を更新する（#890）。失敗した書き込みは保存も投影も変えない。`text` のスコア・セレクタ・`nbt` 成分は Java と同じく書いた時点で解決し、結果の文字を保存する（`nbt` は #1963、[実測](../findings/40-表示エンティティの変形-表示設定-仮想-NBT-383/1963-text-nbt-components.md)）。保持できない値（一般行列、`keybind`・`object` の文字、読めない値を指す `nbt` 成分）は、キー名を付けて変換レポートと実行時の診断に出す。表示の更新は、文字は同じ形状を書き換え、アイテムとブロックは生成済みのモデルの番号を選び直す。補間と、召喚後の変形の描画は対象外（#659）。旧版の `item`（`Count`・`tag`）と `block_state`（`Name`・`Properties`）は版境界の正規化で 26.3 の形にそろえる。1.20.4 以前が保存した `item` は、Java 26.3 がワールドを開いたときの値にする（[実測](../findings/40-表示エンティティの変形-表示設定-仮想-NBT-383/824-saved-legacy-items.md)、#824）。根拠は[実測](../findings/40-表示エンティティの変形-表示設定-仮想-NBT-383/890-display-nbt-writes.md)。

`text_display` は安定版 Script API の `TextPrimitive` を付け、静的テキスト・背景 ARGB・深度テスト・平行移動・個体の向き・等方スケール・描画距離を近似する。形状は再起動後と個体ロード時に再構築し、アンロード・削除時に解放する。非等方スケール、quaternion の投影、軸限定 billboard、文字の不透明度・折返し・行揃え、照明・影・描画間引き・補間、形状上限による表示欠落は変換レポートに明記する。クライアントでの見た目の一致は未確認で、層4で別途比較する。

`item_display`・`block_display` は、保存個体とコマンドブロック・データパックの静的な召喚値から使用モデルを集める（#658）。`data` で書く `item`・`block_state` は、静的な値に加え、`from storage`・`from entity`・`from block` の写し元に入り得るアイテム・ブロックを、保存済みの storage、保存個体、NBT を書く命令からたどって集める（#890・#1905）。storage のパスは先頭の静的なキーで絞り、マクロで決まる部分から先は全部を候補にする。書き込む先の個体は変換時に決まらないため、既定の位置・大きさに加え、保存個体と静的な召喚の全部の位置・大きさで作る（組の合計 4,096 まで。超えた分は既定の位置・大きさになり、警告を出す）。持ち物・容器・マクロの値のように変換時に決まらない写し元は「モデルを集められない」と変換レポートに出す。対応するモデルがある場合は、BE 標準テクスチャを参照するジオメトリと描画設定を生成し、`world_resource_packs.json` に登録する。個体はクライアント同期プロパティ `je2be:display_model` にモデルの選択番号を保存し、描画設定はその番号でジオメトリとテクスチャを選ぶ。空の表示や対象外モデルには描画を割り当てない。

生成対象は stone、cobblestone、dirt、oak_planks、oak_slab、oak_log、gold_block、emerald_block、コンクリート 16 色のブロックとそのアイテム、diamond、diamond_sword、apple、stick、iron_ingot。oak_slab の上下・2段と oak_log の木口の軸、平行移動（各軸 ±64 ブロック）と正の拡大率（各軸 64 まで）をジオメトリへ反映する。アイテムは平面またはブロック形状で近似し、`item_model` は生成対象のモデルを選択できる。見た目に影響しない `custom_data` は型付き NBT に保持する。未対応の ID、状態、成分、変形は変換レポートに出す。動的な姿勢の変更は後続の対象。クライアントでの確認項目は #658 の実測記録に記す。

ワールドに同梱された Java のリソースパックは、`item_display` が見せるアイテムのモデル（#1639）と、命令の文が使うフォント・言語ファイル（#2069）だけを使う。

- 読み込み：入れ子の `resources.zip` をデータパックと同じ ZIP の検査に通し、`overlays` はワールドの DataVersion に対応するリソースパックの形式番号で選ぶ。形式 46（JE 1.21.4）より前は `models/item/` の `overrides`、以後は `items/` の定義（`custom_model_data` と `display_context` の条件）でモデルを選ぶ。選ぶ規則は中核の `item-model.ts` に置き、変換とランタイムが同じものを使う
- 生成：`elements`・`item/generated` の絵・`display` の姿勢を、テクスチャごとに分けたジオメトリにする。モデル 1 つにテクスチャは 8 枚まで。テクスチャは PNG を検査し（一辺 4,096 まで）、中身のハッシュを名前にして写す
- 省くもの：壊れた PNG、パックにない親モデルとテクスチャ、コードで描くモデル、`composite`、ほかの条件は、警告にして飛ばす。アニメーションは先頭のコマで止める
- 実行中の切り替え：`CustomModelData` を書くと、今の選択番号のプロパティで別のモデルに切り替わる。どの個体に書くかは変換時に決まらないため、アイテムを書く命令があるワールドでは、見せているアイテムが選び得る全モデルを、そのアイテムの全部の位置・大きさで作る（要素の合計 100,000 まで。超えたら警告）
- 命令の文（`tellraw`・`title`）：フォントと言語ファイルから対応表（`packTexts`）を作り、変換とランタイムが同じ `toRawText` で使う。storage から `interpret` した文とマクロの文にも効く
  - 全言語で同じ文のキーは文字に展開する。言語で変わるキーはリソースパック `je2be_text` の `texts/<言語>.lang` に書く。BE の 29 言語とパックの言語の全部に書き、ない文は `en_us` で補う。文に位置合わせの文字が入るキーは、フォントごとに `<キー>@<フォント>` の文を別に書く
  - `space` の文字は空白か空の文字に替え、高さが 64 を超える `bitmap` の文字は落とす。幅の規則は[案の比較](../proposals/pack-text.md)にある。`rendertype_text` のシェーダーがあれば、独自フォントの部分の 16 進の色も落とす。落としたものは警告 `WORLD_RESOURCE_PACK_TEXT` と各行の警告に出す
  - 出力に入れるのは、命令と storage に名前が現れるキーとフォントだけ。名前の途中にマクロの値が入るときは、前の部分が一致するものを全部入れる
  - 看板・名前・ボスバー・`text_display` の文は対象外。`.lang` の `%s`・改行の見え方と空白の幅は未確認（#2071）
- 権利：パックの素材は作品の一部として扱い、Silkport の MIT ライセンスの対象にしない。変換した人の手元で使う出力に写すだけで、再配布には作品の条件が要る（[setup.md](../setup.md#同梱リソースパックの素材の権利)）

`interaction` は [判断 #528](https://github.com/tapu18/silkport/issues/528) の案1に従い、生成パックの `je2be:interaction` で置き換える。保存個体と `summon interaction` を同じ初期化経路へ渡し、Java の型は `minecraft:interaction`、BE のネイティブセレクタは `je2be:interaction` とする。元の Java UUID と完了印で復元の再試行を照合する。

`width`・`height` は float、`response` は byte、`interaction`・`attack` の `player` は int 配列4要素、`timestamp` は long として既存の型付き codec で `je2be:interaction_nbt` に保持する。型付き状態は個体の削除とともに消える。変換時に保存NBT・関数・チェーンから得た定数の寸法を component group に生成し、幅と高さを一緒に切り替える。生成していない動的な寸法への更新は失敗させ、古い当たり判定のまま成功を返さない。状態は1つの動的文字列に収まる範囲（32,767 UTF-8 byte）とする。

カスタム `data` は保存個体と召喚の初期化時に取り込み、`marker` と同じ型付きの分割保存で保持する（#1036）。`data get/modify/merge/remove entity` と `function … with entity @s data` と、`data` の中の値への `execute store … entity`（#1379）はこの値を使う。Java 26.3 に合わせ、`data` が空のときは読み取りでキーが見つからない。

プレイヤー以外の全種類で同じ値を使う（#1050）。mob・乗り物・落下アイテム・絵画・額縁・表示エンティティなどの保存個体と召喚は `EntityInitialState.data` で渡し、個体の動的プロパティ（`je2be:entity_data…`）に置く。落下アイテムと絵画は、置き換えで作る新しい個体へ引き継ぐ。Java は 1.21.4 以前では `marker` だけが `data` を持つので、テキストの書き方が JSON の版（1.21.4 以前。境界が同じ）のワールド・パックでは、ほかの種類への書き込みを成功として捨て、`marker` の空の `data` は読める。Chunker に渡す絵画と、再配置しない種類の `data` は変換レポートに出す。[実測](../findings/02-Java版の保存形式-26-3-DataVersion-5023/1050-entity-custom-data-types.md)

プレイヤーを伴う `playerInteractWithEntity` 通知では、`interaction` を最新の UUID・ワールド時刻で上書きした後、同じコールバックで進捗を評価する。`entityHitEntity` は独立した `attack` を上書きし、カスタム個体へのダメージはキャンセルする。BE 側で新しく参加したプレイヤーに Java UUID がなければ論理 UUID を一度割り当て、個体の動的プロパティに保存する。クリック履歴は仮想 NBT のパス読み取り・削除と型付き `nbt=` に公開する。

通常クライアントの右クリック通知・透明個体の選択と `response` の音・振りは未確認であり、保存個体と召喚の変換レポートに記録する。#409 の PM 決定どおり、GameTest で欠測する右クリックは帰属付き入力を注入して更新・進捗評価を検証し、通常入力は #421 へ渡す。実機の根拠は [#491 の記録](../findings/04-Script-API/491-interaction-runtime.md)。

`mannequin` は固定 NPC 用の `je2be:mannequin` に変換する。保存再配置と通常・マクロ召喚で初期化を共有し、ネイティブでは専用型、ランタイムでは `minecraft:mannequin` として選択する。固定スキンのリソースパックを同梱し、立位・屈みと等倍・1.2 倍のスケールを反映する。`data merge entity` で姿勢と主手を更新できる。[Java／BDS の照合](../findings/04-Script-API/1053-mannequin-conversion.md) を参照。

Animated Javaなどの機械生成アニメーションは、1行ずつ解釈実行すると性能も再現度も見込めない。生成物のパターンを認識し、BEのエンティティアニメーションへ直接変換する専用経路を別に設ける。初期は未対応としてレポートに出す。
