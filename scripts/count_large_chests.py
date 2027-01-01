#!/usr/bin/env python3
"""つながった大きいチェストを対象にする行を数える（#956）。

Read-only ZIP survey. マップ番号と件数だけを出す。コマンドの文面や座標は出さない。
Usage: python3 -I scripts/count_large_chests.py /path/to/worlds

- half：保存地形のチェストのうち、type が left・right のもの（大きいチェストの半分）。half.items・half.loot は中身・LootTable を持つもの
- beside：type が single で、同じ種類・同じ向きの single のチェストが左右に隣り合うもの（BE ではつながり得る）
- line.data・line.ifData・line.ifBlock・line.item・line.loot・line.store：ブロックの中身を読み書きする行（コマンドブロックと関数）。
  それぞれ data … block、if|unless data block、if|unless block …{…}、item … block、loot insert|replace block、store … block
- *.hit・*.beside・*.miss：絶対座標か、位置を変えないコマンドブロックの相対座標が、half・beside・それ以外に当たるもの
- *.unresolved：関数の相対座標、マクロ、at・positioned などの後の相対座標
"""
import collections, re, sys, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import extract_command_blocks as ex
from count_block_read_dependencies import packs
from count_door_replacements import state, worlds
from count_pot_replacements import MOVES, dimension, qualified
from scan_command_blocks import NBT

AT = r"(\S+ \S+ \S+)"
TARGETS = {
    "ifData": re.compile(rf"\b(?:if|unless) data block {AT}"),
    "ifBlock": re.compile(rf"\b(?:if|unless) block {AT} [^\s{{]*\{{"),
    "store": re.compile(rf"\bstore (?:result|success) block {AT}"),
    "data": re.compile(rf"(?:^|\srun )data (?:get|merge|modify|remove) block {AT}"),
    "dataFrom": re.compile(rf"(?:^|\srun )data modify .*\b(?:from|string) block {AT}"),
    "item": re.compile(rf"(?:^|\srun )item (?:replace|modify) block {AT}"),
    "itemFrom": re.compile(rf"(?:^|\srun )item replace .*\bfrom block {AT}"),
    "loot": re.compile(rf"(?:^|\srun )loot (?:insert|replace block) {AT}"),
}
SIDES = {"north": (1, 0), "south": (1, 0), "east": (0, 1), "west": (0, 1)}


def chests(z, base):
    """(次元, 座標) ごとの (ID, 向き, type, ブロックエンティティ)。"""
    found = {}
    for name in z.namelist():
        if not name.startswith(base) or not name.endswith(".mca") or "region/" not in name[len(base):]:
            continue
        dim = dimension(name[len(base):])
        for raw in ex.iter_chunks(z.read(name)):
            if b"chest" not in raw:
                continue
            root = NBT(raw).root()
            root = root.get("Level", root)
            sections = {s.get("Y"): s for s in root.get("sections", root.get("Sections", []))}
            for e in root.get("block_entities", root.get("TileEntities", [])):
                if e.get("id") not in ("minecraft:chest", "minecraft:trapped_chest"):
                    continue
                x, y, zz = e["x"], e["y"], e["z"]
                section = sections.get(y >> 4)
                id, props = state(ex.block_at(section, x & 15, y & 15, zz & 15)) if section else (None, {})
                found[dim, (x, y, zz)] = id, props.get("facing"), props.get("type"), e
    return found


def position(text, pos):
    values = []
    for i, token in enumerate(text.split()):
        t = re.fullmatch(r"(~?)(-?\d*\.?\d*)", token)
        if not t or not token or t[1] and pos is None:
            return None
        values.append(int((pos[i] if t[1] else 0) + float(t[2] or 0) // 1))
    return tuple(values)


def survey(z, base, is_world):
    count = collections.Counter()
    functions = {}
    packs(z, base + "datapacks/" if is_world else "", functions, {})
    lines = [(line.lstrip("$").strip(), None, "minecraft:overworld") for body in functions.values() for line in body]
    found = {}
    if is_world:
        found = chests(z, base)
        for block in ex.command_blocks(z, base):
            lines.append((re.sub("^/", "", block["cmd"].strip()), block["pos"], dimension("region/" if block["dim"] == "overworld" else block["dim"] + "/region/")))
    half, beside = set(), set()
    for (dim, at), (id, facing, kind, e) in found.items():
        count["chest"] += 1
        if kind in ("left", "right"):
            half.add((dim, at))
            count["half"] += 1
            count["half.items"] += bool(e.get("Items"))
            count["half.loot"] += "LootTable" in e
        elif facing in SIDES:
            dx, dz = SIDES[facing]
            if any(found.get((dim, (at[0] + s * dx, at[1], at[2] + s * dz)), ())[:3] == (id, facing, kind) for s in (1, -1)):
                beside.add((dim, at))
                count["beside"] += 1
    for line, pos, home in lines:
        for name, pattern in TARGETS.items():
            for m in pattern.finditer(line):
                before = line[:m.start(1)]
                moved = re.findall(r"\bin (\S+) ", before)
                relative = any(c in m[1] for c in "~^")
                at = None if relative and (MOVES.search(before) or moved) else position(m[1], pos)
                key = (qualified(moved[-1]) if moved else home, at)
                count["line." + name] += 1
                count[f"line.{name}." + ("unresolved" if at is None else "hit" if key in half else "beside" if key in beside else "miss")] += 1
    return count


def main():
    total = collections.Counter()
    for number, path in enumerate(sorted(Path(sys.argv[1]).glob("*.zip"))):
        with zipfile.ZipFile(path) as archive:
            count = sum((survey(*w) for w in worlds(archive)), collections.Counter())
        total += count
        print(number, dict(sorted(count.items())), flush=True)
    print("total", dict(sorted(total.items())))


if __name__ == "__main__":
    main()
