# アイテムの独自データと predicate

[ランタイムの構成](../runtime-architecture.md) の一部。

## 積み重なるアイテムの独自データ（#981）

BE に置き場のない Java の成分（`custom_data`・`custom_model_data`・`item_name`・`enchantment_glint_override`、旗の `banner_patterns`・`tooltip_display`）は、アイテムごとに `serializeStorage` の JSON 1 つで持つ。積み重ならないアイテムは動的プロパティ `je2be:item_components` に入れる。BE は積み重なるアイテムに動的プロパティを許さないので、説明の `{"translate":"§r","with":["<JSON>"]}` に入れる（#980 で承認、[実測](../findings/04-Script-API/966-stackable-item-data.md)）。読み書きは `packages/core/src/features/item/lore-data.ts`。

- 変換元が Java 1.20.5〜1.21.4 のとき（[版の規則](command-ir.md#変換元の-java-の版の規則2004)の `itemListArrays`）は、`custom_data` の数だけのリストを配列に変えて持つ（#1619、`packages/runtime-host/src/item-lists.ts`、[実測](../findings/05-コマンドの意味の違い/1619-item-number-lists.md)）。
- 変換前から容器などに入っているアイテムには、変換器が同じ形で書き込む（#906、`packages/converter/src/item-restore.ts`）。形を変えるときは両方を変える。
- 説明があれば最後の行の末尾につなぎ、なければ 1 行足す。データを消すと元の説明に戻る。
- BE の上限は 1 行が JSON で 1,000 文字、全体で 100 行。BE は渡した行をもう一度 `rawtext` で包んでから数えるので、包んだ形で 1,000 文字に収める（[実測](../findings/04-Script-API/1468-frame-banners.md)）。1 行に入らない分は次の行に続け、100 行を超えたら理由を付けて失敗する。読むときは、見つけた順につなぐ。
- BE は説明の文字列が同じものだけを重ねる。compound のキーは並べ替えてから書く。
- Java がまとめない落下アイテム（`PickupDelay: 32767`・`Age: -32768`）の中身には、同じ JSON に、個体ごとに違う印 `je2be:apart` を足す（#2022、`packages/runtime-host/src/apart-items.ts`）。BE は中身が同じ個体をまとめるため。`splitLore` は印を成分に含めない。落下アイテムの中身は `droppedStack` で読む（印を消して返す）。拾われたときとホッパーに入ったときに、持ち物・容器から印を消す。
- `getLore()` はこの行も返す。説明を読み書きするコードは `itemLore`・`setItemLore`・`storeItemComponents` を使う。
- 遊んだ後のワールドにこの形が残る。形を変えるときは、この形も読めるようにする。JSON の `schemaVersion` で見分けられる。
- 実クライアントでの見え方は未確認。

## predicate（#414）

`registryTags.entity_type` は、変換元の Java 版で解決したエンティティ種別タグを、タグ ID から種別 ID の配列への対応として持つ。変換器が有効順にバニラと `data/<namespace>/tags/entity_type(s)/` を読み、`replace`、任意参照、入れ子を解決する。種別タグの表を作れなかった出力や、このフィールドがない旧出力で `type=#タグ` を評価すると失敗する。表に存在しないタグは空集合として照合する。複数の Java 種別が同じ BE ID になる場合は、その候補間でセレクタの結果が一致する場合に選択を確定する。

`damageTypes`（#1207）は、データパックが定義したか性質を変えたダメージ種別を、種別 ID から BE の原因と補正（`DamageType`）への対応として持つ。変換器の `damage-types.ts` が、バニラとパックの `damage_type`・`tags/damage_type` を有効順に重ね、中核の `packDamageType` で選ぶ。`registryTags.damage_type` には、進捗の条件が参照するタグだけを入れる。`damage` で与えた種別と量（難易度の補正後、防具の前）はホストが進捗のイベントに渡す。ゲーム自身が与えるダメージの種別は、BE の原因と攻撃者から選ぶ近似で、Java とは比べていない（未確認、#2035）。

`registryTags.block`（#1275）は、`execute if|unless block <位置> #<タグ>` が参照するブロックタグだけを、タグ ID から Java のブロック ID の配列への対応として持つ。変換器の `block-tags.ts` が、変換元の Java 版の `server.jar` と有効パックの `tags/block(s)/` から解決する。ランタイムは BE のブロックを Java の候補へ逆引きし、候補がすべてタグの中なら一致、すべて外なら不一致、分かれるなら失敗とする（`unless` でも成立しない）。逆引きの表には、参照するタグのブロックに対応する行だけを足す。このフィールドにないタグの条件は `unsupported block tag` で失敗する。Java 1.21.2 より前のワールドでは、読み込まれないタグを Java と同じく空の配列で持つ。

## 座標ごとに覚える向き（#1341）

床・天井のボタンとレバーの `facing` は BE のブロックに残らない。`remembered-blocks.ts` の登録簿が座標ごとに持ち、逆引きの候補を覚えた向きで絞る。覚えていなければ候補が残るため、条件は従来どおり曖昧として失敗する。

- **対象**：変換器の `testedFacings` が、関数・チェーン・看板・コマンドブロックの条件から `facing` を名指しする ID を集める。なければ登録簿を作らない。
- **初期値**：初期化パックの `rememberedBlocks` に、BE の ID、保存地形の座標と向き、構造物ごとの座標と向きを入れる。
- **更新**：ランタイムの `setblock`・`fill`・`clone` は、実行の前後のブロックを比べて更新する（`watchRemembered`）。向きが条件に出る `fill … replace`・`clone … filtered` は、BE のコマンドでは選べないため1ブロックずつ実行する（`writeSelected`）。範囲に向きのわからないブロックがあれば、何も書かずに失敗する。`structure load` は回転と反転を向きにも当てる（`rememberStructure`）。
- **旧 ID を引き継ぐ種類の `clone … filtered`**（#1547）：BE の `clone` は `stone` の条件で花崗岩も写す（`shared-ids.ts` の 12 種類）。範囲に別の種類があるときだけ（`mixesSharedIds`）、同じ `writeSelected` で `typeId` を比べて 1 ブロックずつ写す。なければ BE のコマンドのまま実行する。
- **範囲が重なる `clone … filtered`・`masked`**（#1587）：Java は失敗し、BE は写す。`force`・`move` がなければ、解決した座標で重なりを調べて失敗させる（`clone-area.ts` の `refusedOverlap`）。登録簿の有無によらない。
- **水没の配置**（#2223）：`waterlogged=true` を置く `setblock`・`fill` も同じ経路を通り、BE のコマンドの後で `Block.setWaterlogged` を呼ぶ（`watchWaterlogged`）。結果の数は、水の有無だけが違うブロックも含めて数える。登録簿の有無によらない。
- **水没したブロックの上への配置**（#2262）：BE のコマンドは第二層の水を残すので、空気と、水没できる乾いたブロックを置いた後に、残った水を消す（`leftover-water.ts` の `watchLeftoverWater`）。`fill … replace <条件>` は、実行の前に条件に合う水没ブロックを探しておく。文つきの看板と中身つきの容器は、それぞれの配置の中で消す。書く範囲に水があるとわかるコマンドブロックは、変換器の `water-writes.ts` がチェーンごとランタイムへ移す。移せなければ `CMD_WATER_KEPT` を警告する。
- **水没したブロックの上への `clone`**（#2285）：同じ `watchLeftoverWater` が、実行の前に写し先の水を探し、写し元が乾いていて `masked`・`filtered` が選ぶ位置だけを、実行の後に乾かす。`move` は移動元の水も消す。写し先に水がなければ（`move` は移動元にも）、ほかに何もしない。1 個ずつ写す `writeSelected` は、移動元の水をその場で消す。コマンドブロックは `water-writes.ts` が、写し先と `move` の移動元を調べて同じようにランタイムへ移す。
- **破棄**：プレイヤーの設置と破壊、爆発、ほかのブロックへの置き換えで忘れる（`written-blocks.ts` の `forgetFacing`）。ピストンや支えの喪失で消えたボタンの値は残るが、ブロックの種類が違うので使わない。同じ種類を置き直す経路は、上の更新か破棄を必ず通る。
- **BE のコマンドブロック**：対象を置くか写すチェーンはランタイムへ移す（`movesFacings`）。移せなければ `CMD_FACING_UNTRACKED` を出す。
- **保存**：変わった座標だけを動的プロパティ `je2be:facing:<次元 x y z>` に書く。変換時の値を忘れたときは `none` を書き、再起動で戻らないようにする。

`data/<namespace>/predicate(s)/` は有効パック順に読み、任意の `predicates` 辞書として既存の datapacks データに含める。同じ ID は後のパックで置き換える。定義は中核の判定木へ変換し、NBT の条件は SNBT 文字列のまま保存する。再読込時に定義を更新し、プレイヤー状態として永続化する対象には含めない。

`PredicateState` を execute の if/unless と、全ランタイムのエンティティ選択で共有する。selector の predicate は候補エンティティを実行者・原点にして sort/limit の前に評価する。execute は現在の実行コンテキストを使う。ホストは entity flag と乱数、既存のブロック照合を提供する。定義を参照するコマンドブロックのチェーンは、参照先に隠れた読み取りが委譲した書き込みを観測できるよう、全体を書き込み可能な段階に移す。

対象は entity_properties（this の種類・距離・位置・主要フラグ・Tags/OnGround/Item の NBT 部分集合・equipment・effects）、entity_scores（範囲と、固定名・this のスコア参照の上下限）、location_check（座標範囲・dimension・ブロック ID/文字列状態・整数offset）、random_chance（固定値）、all_of・any_of・inverted・reference。旧 condition/配列/reference と、新 type/名前空間付き entity 条件/参照文字列を同じ判定木にする。ブロック条件は Geyser の既存 blockPredicate 対応表で変換する。

未対応の種類・項目・タグ参照・動的な数値プロバイダー・欠けた参照・循環参照は変換レポートに記録する。判定不能は真偽値と区別し、unless・inverted・any_of でも成功へ変えない。biome・light・fluid・構造物などは対象外。確率の分布や Java と同じ乱数列は保証せず、実機照合は確率0/1を対象とする。

equipment（#582）は手・防具の6スロットについて、アイテム ID・個数、`custom_data`（完全一致と部分一致）、`custom_model_data`（完全一致）、`damage` の範囲を見る。空のスロットは個数 0 のスタックとして扱う。ホストは `readEntityEquipment` で1スロットを Java 形式で返し、読めなかった項目は省く。中核は、判定に必要な項目がなければ不一致ではなくエラーにする。BE で `minecraft:equippable` を持たない Mob は、変換とコマンドが持たせたアイテムならエンティティに残した記録から成分まで読む（#1166、`packages/runtime-host/src/worn-items.ts`）。自然に持っていた・拾ったアイテムは、条件に書かれた ID を `hasitem` で問い合わせるだけで、成分の条件は判定できない。Java 1.20.4 以前の定義のアイテム `nbt` は、変換後のスタックが持つ成分（`custom_data`・`custom_model_data`）の条件に置き換える。effects は `readEntityEffect` の増幅度と残り tick（無期限は -1）を見る。BE にない効果（`glowing`・`luck` など）は、常に不一致とせず変換レポートに出す。

predicate が読むタグ・スコア・アイテムは参照先まで走査し、既存のチェーン間の共有状態の検出にも渡す（`PredicateState.stateReads`）。
