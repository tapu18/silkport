# パスのない写す元（`data modify … from <写す元>`、#2133）

Java 26.3、BDS 1.26.71.1 で 2027-01-02 に測った。Java 26.4.1 でも記録し直し、値は 26.3 と同じだった。

- **シナリオ**：[`datapack/nbt-whole-source`](../../../scenarios/datapack/nbt-whole-source.json) と [Java の記録](../../../scenarios/datapack/nbt-whole-source.java.json)。BE の結果は、下の「BE で拒否する写す元」を除いて 3 回とも一致した

## Java の動き

| 写す元 | 写す先 | 結果 |
| --- | --- | --- |
| `storage <ID>` | marker の `data` とその下（`set`・`merge`・`append`・`prepend`・`insert`） | 全体が 1 つの複合として入る |
| `storage <ID>` | `{}`（根への `merge`） | 複合のキーがエンティティのキーとして入る。根の条件が一致しないと失敗する |
| `storage <ID>` | 防具立ての `CustomName`、文字の表示の `text` | `{text:"…",color:"…"}` がテキストとして入る |
| `storage <ID>` | 落下アイテムの `Item`、アイテムの表示の `item` | `{id:"…",count:…}` がアイテムとして入る。`Item` への `merge` は `{count:…}` だけでもよい |
| `storage <ID>` | チェストの `Items`・`{}`・`custom_data`、看板の `front_text` | パスのある写しと同じ |
| 値のない `storage <ID>` | `data.none`（`set`） | 成功し、空の複合 `{}` が入る。`merge` は何も変わらず失敗する |
| `string storage <ID>` | `data.text` | 複合は文字列にできず失敗する |
| 同じ storage の全体 | 自分の下のキー（`w:a self set from storage w:a`） | 写す前の値が入る |
| 落下アイテム・marker の全体 | marker の `data`、チェストのアイテムの `custom_data`、storage | 成功する |
| チェストの全体 | marker の `data`、別のチェストの `{}`（`merge`）、storage | 成功する。`{}` への `merge` では中身が写る。写した複合には `id` が入る |

## BE で拒否する写す元

落下アイテム以外のエンティティの全体と、ブロックの全体は、変換レポートに理由を出し、その行は失敗する。ランタイムが読めるのは一部のキーだけで、ブロックでは `id` も返さないため、写すと欠けた複合になる。

扱いの一覧は[互換表](../../compatibility/commands.md#パスのない写す元)にある。
