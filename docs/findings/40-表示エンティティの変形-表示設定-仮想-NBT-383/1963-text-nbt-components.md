## text_display の text の nbt 成分（#1963）

`text_display` の `text` に書いた `nbt` 成分の読み戻しを、Java と変換後のランタイム（BDS 1.26.71.1）で比べた。文字の見え方は観測に含まない。

| 比較 | 根拠 |
| --- | --- |
| Java 26.3。`summon` と `data modify\|merge` の後の `text` を storage に写して比べる | [`datapack/display-text-nbt`](../../../scenarios/datapack/display-text-nbt.json) |
| Java 1.20.4。JSON 文字列の `text` をデータパックごと変換し、読み戻した文字列が Java の記録と違うかをスコアで比べる | [`convert/display-text-nbt-1-20-4`](../../../scenarios/convert/display-text-nbt-1-20-4.json) |

2 本とも `knownDiffs` なしで 3 回続けて一致した（2026-12-31）。26.3 のシナリオは `packages/bridge/src/display-nbt.data.test.ts` が Node だけでも照合する。

### いつ解決されるか

`summon` でも `data` でも、書いた時点の値に置き換わって保存される（両方の版）。

- 後から storage を変えても、読み戻す `text` は変わらない
- `view_range` など別のキーを書いても、解決し直さない。保存された `text` に `nbt` 成分は残っていない
- 新しい値にするには、`nbt` 成分をもう一度書く

### 保存される形

| 形 | 26.3 | 1.20.4 |
| --- | --- | --- |
| 文字列 `Plain` | `{text:"",extra:["\"",{text:"Plain",color:"green"},"\""]}`（引用符が付く） | `Plain` |
| 数値 `9` | `{text:"",extra:[{text:"9",color:"gold"}]}` | `9` |
| 複数の値 | 1 つ目の `extra` に、区切りと残りの値が続く | `separator` がなければ `, ` でつないだ 1 つの文字列。あれば 1 つ目の `extra` に続く |
| ない storage・パス・対象、データのないブロック | 空の文字。命令は成功する | 空の文字（storage だけを記録） |
| `interpret` で成分として読めない値 | 空の文字 | 記録していない |
| `plain:true` | 色だけがなくなる | 記録していない |

- 26.3 の compound とリストは、括弧・キー・区切りごとに分かれた `extra` になり、要素の前に空の文字が 1 つ入る。
- エンティティの `@s` は表示エンティティ自身を指す（26.3）。`summon` の `text` でも、召喚する個体の `Tags` を読めた（変換しない形なので、シナリオには入れていない）。
- ブロックの相対座標の起点は、`data` では表示エンティティの位置と向き、`summon` では NBT の `Pos` と `Rotation`（なければ原点）になる（26.3）。
- 読み先（`storage`・`entity`・`block`）のない `nbt` 成分は解読失敗になり、前の文字が残る（26.3）。文法が不正なパス（`v[`）では、`data modify` は前の文字を残し、`summon` は失敗して何も現れない（26.3。シナリオには入れていない）。
- `text` のある成分に `nbt` を merge すると `text` が優先され、`nbt` と `storage` のキーは捨てられる（26.3）。

### 変換しない形

次の形は、理由を付けて変換レポートに出す（`*_RUNTIME_COMMAND_DISPLAY_TEXT` か、エンティティの NBT の未対応の行）。

- 仮想 NBT で読めないエンティティ・ブロックのパス
- `summon` の `text` で、召喚する個体自身（`@s`）を読む形
- 1.21.4 以前の書き方の `text` で、後の版で名前が変わったキー（`Count`・`tag`・`HandItems`・`ArmorItems`・`Inventory`・`FallDistance`・`block_state`）をエンティティ・ブロックから読む形。コマンドのパスと違い、NBT の中の文字は変換時に書き換えない
- 文法が不正なパス

```sh
JE2BE_SCENARIO_IDS='["datapack/display-text-nbt","convert/display-text-nbt-1-20-4"]' npx vitest run --config vitest.servers.config.ts packages/bridge/src/scenario/scenarios.servers.test.ts
```
