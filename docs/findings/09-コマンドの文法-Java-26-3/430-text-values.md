# Java が受け付けないテキストの値（#430）

2026-12-30、公式サーバー 1.20.3〜26.3 の安定版 19 版に、`tellraw @a <テキスト>` と `scoreboard players display numberformat … styled <書式>` を 1 行ずつ関数にして読み込ませ、拒否された行を調べた。
テキストの中身は `commands.json` の文法に現れないが、Java は読み込み時に確かめ、拒否する行が 1 つでもあると関数ごと読み込まない。1.20.2 以前は読み方が違う（[#1667](../23-Java-版別シナリオの記録-216/1667-lenient-text.md)）。

- 根拠: [`text-values.servers.test.ts`](../../../packages/bridge/src/text-values.servers.test.ts)、入力 [`cases.ts`](../../../packages/bridge/src/text-values/cases.ts)、版ごとの拒否の記録 [`java.json`](../../../packages/bridge/src/text-values/java.json)
- 表の「○」は受理、「×」は拒否。JSON の形で書けないもの（`1b` など）は、SNBT で書く 1.21.5 以降だけを調べた

## どの版でも同じもの

| 値 | Java |
| --- | --- |
| 数・真偽値だけのテキスト（`12`、`true`）、リストと `extra` の要素の数・真偽値 | × |
| `text`・`translate`・`keybind`・`selector`・`nbt`・`insertion` の値が数 | × |
| 空のリスト、空の `extra`、リストでない `extra`・`with`、中身のない `{}`・`{"color":"red"}` | × |
| `with` の要素の数・真偽値 | ○ |
| 色の名前 16 色、`#` と 16 進で 0〜FFFFFF（`#fff` は `#000FFF` と読む） | ○ |
| 色が `reset`・`RED`・`bold`・知らない名前・空・`#1000000`、文字列でない | × |
| `bold` などが文字列（`"true"`） | × |
| `score` の `name`・`objective` が欠けるか文字列でない | × |
| ID に使えない文字のある `font`・`storage` | × |
| 知らないキー、`text` があるときの `"translate":5` のような使わない中身 | ○ |
| `type` が知らない名前か、その種類の中身がない | × |
| 読める中身が 1 つもない | × |
| 読める中身が後ろにある（`{"text":5,"translate":"a"}`） | ○ |

最後の行は、拒否されないことだけを確かめ、どちらの中身を表示するかは確かめていない。

## 版で違うもの

| 値 | 1.20.3・1.20.4 | 1.20.5〜1.21.1 | 1.21.2・1.21.3 | 1.21.4 | 1.21.5〜1.21.11 | 26.1〜26.3 |
| --- | --- | --- | --- | --- | --- | --- |
| `"bold":1`（数） | ○ | × | × | × | ○ | ○ |
| 書式の値が `null` | ○（指定なし） | ○ | ○ | ○ | ×（文字列 `null`） | × |
| `{"text":null}`、`null` だけ | × | × | × | × | ○（文字列 `null`） | ○ |
| 読めない `selector`（`@z`、空、`#a`、16 文字を超える名前） | ○ | ○ | × | × | × | × |
| セレクタの後ろに余分な文字（`@s `） | ○ | ○ | ○ | ○ | ○ | × |
| `nbt` のパスの後ろに余分な文字、読めない `block`・`entity`、`interpret` と `plain` の併用 | ○ | ○ | ○ | ○ | ○ | × |
| 数か 4 つの数でない `shadow_color`（`"red"`） | ○（見ない） | ○ | ○ | × | × | × |
| 不正な `clickEvent`・`hoverEvent` | × | × | × | × | ○（見ない） | ○ |
| 不正な `click_event`・`hover_event` | ○（見ない） | ○ | ○ | ○ | × | × |
| `object`・`sprite`・`player` のテキスト | × | × | × | × | 1.21.9 から ○ | ○ |
| `click_event` の `custom`・`show_dialog` | — | — | — | — | 1.21.6 から ○ | ○ |
| `hover_event` のアイテムの `count` が 1〜99 でない | — | — | — | — | ○ | × |

`click_event`（1.21.5 以降）は、`run_command`・`suggest_command` に `command`（`§` と制御文字は ×）、`open_url` に http か https の `url`、`change_page` に 1 以上の `page`、`copy_to_clipboard` に `value` が必要。旧形式の `value` だけでは ×。

## 変換での扱い

- 変換器は、拒否される値を持つ行を構文の誤り（`invalid`）として報告する。Java がその行を動かさないため、警告を付けて変換はしない。版はワールドの文法の版で決める（`packages/core/src/command/text-values.ts`）
- マクロ行は、穴の値で中身が決まるため、変換時には確かめない。実行時に展開した値で確かめ、拒否する値なら関数を失敗にする。穴のない引数だけは変換時に確かめる（#1656、[実測](../05-コマンドの意味の違い/1656-range-bounds.md)）
- 変換器の読み方と 19 版の記録の照合は [`text-values.data.test.ts`](../../../packages/bridge/src/text-values.data.test.ts)。残した差はテストの `TAKEN` にある（ホバーのアイテム・エンティティ、ダイアログ、`type=` の ID など、レジストリが要るもの）
- 調べたのはコマンドのテキストと書式の引数だけ。アイテムのコンポーネント（`custom_name` など）と NBT の中のテキストは対象に入れていない

## 許諾作品での行数

許諾作品 3 本のコマンド 12,707 行のうち、マクロでない行でテキストの引数を読めたのは 424 行。Java が拒否する値を持つ行は 0 行・0 作品だった（`tools/text-components.ts` と同じ文法での読み取り）。テキストの書式の引数（`numberformat … styled`）は 0 行。
`tellraw`・`title` を含むマクロの 6 行は、穴の値で決まるため数えていない。
