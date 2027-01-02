# NBT パスの `.` の後に書ける形（#1659）

2027-01-03、Java 26.4.1・1.21.4・1.20.6 で記録した（3 つの版の結果はすべて同じ）。storage は `{out:{a:7},list:[{b:1},{b:2}]}`。

| 形 | 例 | Java |
| --- | --- | --- |
| 末尾の `.` | `out.`、`out.a.`、`"out".`、`out{a:7}.`、`{out:{a:7}}.`、`list[0].`、`list[{b:1}].`、`list.[0].` | 読む。`.` がないパスと同じ |
| 末尾の `.` の後に倍率 | `out.a. 2` | 読む（14） |
| `.` の直後の `[` | `list.[0]` | 読む（#13 と同じ） |
| `.` の直後の `{` | `out.{a:7}`、`out.{a:7}.a`、`out.{a:7}.`、`list[0].{b:1}` | 拒む |
| `.` の連続、`.` だけ | `out..`、`out..a`、`.` | 拒む |

- `data get`・`if data`・`data modify … set`（書き先と写す元）・`data remove`・`execute store … storage` で同じ。
- マクロの `out.$(k)` は、`k` が空文字列なら `out.` として読み、`{a:7}` なら拒む。
- 中核は、末尾の `.` を拒み、`.` の直後の `{` を読んでいた。`readNbtPath` を直し、BDS 1.26.71.1 の照合で Java と一致した。

根拠：シナリオ `datapack/nbt-path-dots`（`scenarios/datapack/nbt-path-dots.java*.json`）、`packages/core/src/runtime/nbt-path.test.ts`。拒む形は静的な行に書くと関数ごと読み込まれないため、マクロの引数で渡して確かめた。
