# 許諾作品 3 本の粒子 227 行と発光 5 行を、BE の手段ごとに分けた数（#2161）

2027-01-01、[許諾台帳](../../world-permissions.md)に登録した 3 本の ZIP を読み取り専用で走査した静的な件数。変換と起動はしていない。母数は [#1339](1339-permitted-works-usage.md) と同じ 12,707 行。1 本目は「巻き戻しサテライト ver1.4」（Sukyakura）、2 本目は「Reversi v1.1.0」（Yurufu）、3 本目は「脱出10秒前 v1.0」（はちみつ）。

件数は実行の頻度を表さない。BE での見え方はどの行も確かめていない。

## 粒子

| 区分 | 1 本目 | 2 本目 | 3 本目 | 計 |
| --- | ---: | ---: | ---: | ---: |
| (a) 対応表に BE の ID がある | 154 | 2 | 0 | 156 |
| (b) ID はなく、近い用途の BE の粒子がある | 34 | 0 | 0 | 34 |
| (c) ID はなく、独自のパーティクルが要る | 34 | 2 | 1 | 37 |
| 計 | 222 | 4 | 1 | 227 |

(a) は Geyser の固定版の対応表（`servers/mappings/mappings.json` の `particles`）に行き先があるもの。(b) と (c) の境目は、下の「BE の粒子の定義」による分類で、見た目が近いことの確認ではない。

| 種類 | 区分 | BE の ID | 1 本目 | 2 本目 | 3 本目 |
| --- | --- | --- | ---: | ---: | ---: |
| `witch` | a | `minecraft:witchspell_emitter` | 123 | | |
| `spit` | a | `minecraft:llama_spit_smoke` | 13 | | |
| `enchant` | a | `minecraft:enchanting_table_particle` | 8 | | |
| `end_rod` | a | `minecraft:endrod` | 4 | | |
| `crit` | a | `minecraft:critical_hit_emitter` | 2 | | |
| `sneeze` | a | `minecraft:sneeze` | 2 | | |
| `electric_spark` | a | `minecraft:electric_spark_particle` | | 2 | |
| `cloud` | a | `minecraft:water_evaporation_bucket_emitter` | 1 | | |
| `wax_off` | a | `minecraft:wax_particle` | 1 | | |
| `dust`（赤） | b | なし | 28 | | |
| `effect` | b | なし | 6 | | |
| `dust`（赤以外） | c | なし | 34 | 2 | 1 |

### `dust` の色と大きさ

65 行で 5 組。大きさはすべて 1。

| 色（赤・緑・青） | 大きさ | 1 本目 | 2 本目 | 3 本目 |
| --- | ---: | ---: | ---: | ---: |
| 1, 0, 0 | 1 | 28 | | |
| 0, 1, 0 | 1 | 28 | | |
| 0, 0, 0 | 1 | 6 | 1 | |
| 100000000, 100000000, 100000000 | 1 | | 1 | |
| 1, 0.5, 0.3 | 1 | | | 1 |

- 2 本目の 1 億は、`@minecraft/server` 2.13.0-beta.1.26.71 の型定義が有効とする 0〜1 の外にある
- 3 本目の 1 行は、渡す一式では `flame` への書き直しが採用済み（[#1908](../10-変換の通し-Java-26-3-Chunker-1-21-0-BDS-1-26-63-1/1908-permitted-work-3-place-hints.md)）

### マクロとコマンドブロック

`$` で始まるマクロ行 55 行に、粒子を出す行も、コマンド全体を引数で組み立てる行（`$$(…)`、`run $(…)`）もない。227 行はすべて関数の行で、コマンドブロックの 14 行にはない。

### BE の粒子の定義

分類に使った、`Mojang/bedrock-samples` のコミット `8f675ac1018d3c170a8cc1027421275c7867ad2b` の `resource_pack/particles/` の内容。

| BE の粒子 | 定義の色 | 使った行 |
| --- | --- | --- |
| `minecraft:redstone_wire_dust_particle` | 赤の固定（緑・青は 0。明るさは粒ごとに乱数）。色の変数を持たない | `dust` の赤 |
| `minecraft:mobspell_emitter` | `variable.color.r`・`g`・`b`・`a` で変わる | `effect` |
| `minecraft:splash_spell_emitter` | 同上。1 回で 100 個 | `effect` |

赤以外の `dust` は、レッドストーンの定義では色を変えられないため (c) とした。

## 発光

`glowing` を含む行は 1 本目の 5 行だけで、5 行とも `effect give @e[type=minecraft:villager] glowing 3 255 true`（3 秒、粒子なし）。`Glowing` の NBT を書く行は 0 行。

BDS の効果の一覧に `glowing` はない（[#319](../27-地形とコマンドのブロック状態の対応差-111/07-ステータス効果の付与-解除-319.md)）。同じ型定義（`index.d.ts`）にも `outline`・`glowing` の語はない。

## 数え方

`worlds` は本体のチェックアウトの `worlds/`（git 管理外）に替える。JSONL には作品の本文が入るため、リポジトリの外に置く。`servers/mappings/` は `npm run setup:mappings` が作る。

```sh
scratch=$(mktemp -d)
python3 -I scripts/dump_commands.py "worlds/巻き戻しサテライトver1.4-7a37556d.zip" > "$scratch/1.jsonl"
python3 -I scripts/dump_commands.py "worlds/Reversi.zip" > "$scratch/2.jsonl"
python3 -I scripts/dump_commands.py "worlds/脱出10秒前-cc04e5ae.zip" > "$scratch/3.jsonl"
python3 -I count.py "$scratch"/{1,2,3}.jsonl   # 下のスクリプト
grep -hE '"cmd": "\$(\$\(|.*run \$\()' "$scratch"/*.jsonl | wc -l   # コマンド全体を組み立てるマクロ行。0
grep -h '"source": "cb"' "$scratch"/*.jsonl | grep -c particle   # コマンドブロックの粒子。0
```

```python
import collections, json, re, sys
mapped = json.load(open("servers/mappings/mappings.json"))["particles"]
rows, options, glowing, macros = collections.Counter(), collections.Counter(), collections.Counter(), 0
for work, path in enumerate(sys.argv[1:], 1):
    for line in open(path):
        command = json.loads(line)["cmd"]
        if re.search(r"(^\$?|\brun )effect give .*\bglowing\b", command): glowing[work] += 1
        elif re.search("glowing", command, re.I): glowing[f"{work} (other)"] += 1
        found = re.search(r"(?:^\$?|\brun )particle (\S+)(.*)", command)
        if not found: continue
        macros += command.startswith("$")
        name = re.match(r"[\w:]+", found[1])[0]
        name = name if ":" in name else f"minecraft:{name}"
        rows[name, mapped.get(name), work] += 1
        if name == "minecraft:dust":
            inline = re.search(r"color:\[(.*?)\],scale:([\d.]+)", found[1])
            values = inline[1].split(",") + [inline[2]] if inline else found[2].split()[:4]
            options[tuple(map(float, values)), work] += 1
for table in (rows, options, glowing): print(*table.items(), sep="\n")
print("macro lines:", macros)
```
