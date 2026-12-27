# バンドルの中身と、storage に写した旧形式のアイテム（#1762）

2026-12-27 に Java 1.20.4・26.3 と BDS 1.26.71.1 で測った。根拠はシナリオ [`convert/legacy-bundle-storage`](../../../scenarios/convert/legacy-bundle-storage.json)（1.20.4、バンドルの組み込みパックを有効にした）と [`convert/bundle-contents`](../../../scenarios/convert/bundle-contents.json)（26.3）。

## Java 1.20.4

チェストの `Items[{Slot:0b}]` を丸ごと storage の `one` に写したとき：

| 中身 | `one.tag.Items` | `one.tag` |
| --- | --- | --- |
| エメラルド 1 個 | 長さ 1。`Items[0]` がある | ある |
| 空 | ない | ない |
| 3 種類 | 長さ 3。書いた順に並び、`Items[{id:…,Count:2b}]` に一致する | ある |
| バンドルの中にエメラルド 4 個のバンドル | `one.tag.Items[0].tag.Items[0].Count` は 4 | ある |

- 写した値に `count` と `components` はない。`Count` は byte で、`{Count:7b}` に一致し `{Count:7}` に一致しない。
- 作者が storage と `marker` の `data` に作った `tag.Items` は、どの形の値でもそのまま残る。
- storage の値を容器・落下アイテムへ写すと、`Count` と `tag` が効く。`{Count:5b,tag:{other:8s}}` を `merge` すると、個数が 5 になり、前からある独自のキーは残る。`Count:0b` の値を `set` すると、そのアイテムはなくなる。
- `function … with block … Items[…]` の引数の名前は `Count`。

## Java の版によるバンドルの中の個数

`components."minecraft:bundle_contents"[0].count` は、個数 1 のとき版で違う。根拠は [bundle-count.servers.test.ts](../../../packages/bridge/src/bundle-count.servers.test.ts)。

| 版 | 個数 1 の `count` |
| --- | --- |
| 1.20.5・1.21.4・1.21.11 | ある |
| 26.1・26.3 | ない |

- 個数 3 のときと、容器の `Items[0].count` は、どの版にもある。
- 空のリストを書いたバンドルには、どの版でも `components` がない。

## BE

- `ItemStack` の `minecraft:inventory` の容器から、容器の中のバンドルの中身を読める。入れ子のバンドルも同じ。スロットは、Chunker で変換したバンドルでは Java のリストの順になる。
- 新しく作ったバンドルの `ItemStack` の容器に書いてから、チェストに入れたり落としたりしても、中身が残る。
- プレイヤーが画面で入れた物の順は測っていない（[#1762](https://github.com/tapu18/silkport/issues/1762)）。

## 直した不具合

- 変換器は 1.20.4 以前のバンドルの中のアイテムの独自データを補っていなかった。`minecraft:bundle` を名前空間なしの ID として比べていたため。26.3 の形（`bundle_contents`）では補えていた。
