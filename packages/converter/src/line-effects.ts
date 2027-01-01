// 1 行の命令が読み書きする状態・呼ぶ関数・触るブロックの範囲（#2108、docs/proposals/report-impact.md の規則 2）。
// 行を読むだけで決まるものに限る。相対座標、マクロの値で決まる名前と座標は入れない。
import { displayTextStorages, type CommandIR, type NbtTag, type RuntimeState } from "@je2be/core";
import { anyTag, anyTeam, stateAccesses } from "./chain-hazards.ts";
import { mentions, writtenSource } from "./stoppable-tags.ts";

type Nodes = CommandIR["context"][number]["nodes"];
type Pos = [number, number, number];
/** dimension がないのは、行を読むだけではわからないとき */
export interface BlockBox { min: Pos; max: Pos; dimension?: string }
export interface StateUse { state: string; /** スコアの保持者名。undefined は誰でもあり得る */ holder?: string; /** storage の中の場所（キーの列）。undefined は全体か、わからない */ paths?: readonly NbtKeys[] }
type NbtKeys = readonly string[];
export interface LineEffects { reads: StateUse[]; writes: StateUse[]; calls: { id: string; tag: boolean }[]; readBoxes: BlockBox[]; writtenBoxes: BlockBox[] }

/** 行に書かれた名前か。マクロの行の中間表現は、値の入る場所に仮の値を持つ */
export function writtenNames(ir: CommandIR): (name: string) => boolean {
  if (!ir.macro) return () => true;
  const written = writtenSource(ir);
  return name => mentions(written, name) || mentions(written, name.replace(/^minecraft:/, ""));
}

/** 保持者と storage の中の場所が重なり得るか。親と子の場所は重なる */
export const sameUse = (a: StateUse, b: StateUse): boolean =>
  a.state === b.state && (a.holder === undefined || b.holder === undefined || a.holder === b.holder)
  && (!a.paths || !b.paths || a.paths.some(p => b.paths!.some(q => p.slice(0, q.length).every((key, index) => key === q[index]))));

/** 値が持つ末端の場所 */
function leaves(tag: NbtTag, at: NbtKeys = []): NbtKeys[] {
  return tag.type === "compound" && tag.value.size ? [...tag.value].flatMap(([key, value]) => leaves(value, [...at, key])) : [at];
}

/** 引数で指す storage の場所。添字・条件より先は見ない */
function storagePaths(node: Nodes[number] | undefined, fixed: (node: Nodes[number]) => boolean): readonly NbtKeys[] | undefined {
  if (!node || !fixed(node)) return undefined;
  if (node.value?.kind === "nbt") return leaves(node.value.value);
  if (node.value?.kind !== "nbtPath") return undefined;
  const { path } = node.value, root = path[0];
  if (root?.kind === "filter") return path.length === 1 ? leaves(root.filter) : undefined;
  const keys: string[] = [];
  for (const part of path) { if (part.kind !== "key") break; keys.push(part.key); }
  return [keys];
}

/** 引数に書かれた storage の読み書き。関数に値を渡す `with storage` も読む */
function storageUses(ir: CommandIR, fixed: (node: Nodes[number]) => boolean, add: (id: string, write: boolean, paths: readonly NbtKeys[] | undefined) => void): void {
  const visit = (nodes: Nodes, writes: (name: string) => boolean) => {
    for (const [index, node] of nodes.entries()) {
      const id = nodes[index + 1];
      if (node.kind === "literal" && node.name === "storage" && id?.value?.kind === "resource") add(id.value.id, writes(id.name), storagePaths(nodes[index + 2], fixed));
    }
  };
  for (const { kind, nodes } of ir.context) visit(nodes, () => kind === "store");
  const { command } = ir;
  if (command) visit(command.nodes, name => command.name === "data" && command.nodes[0]?.name !== "get" && name === "target");
  if (command?.run) storageUses(command.run, fixed, add);
}

/** ディメンションがわからなければ、同じとみなす */
export const overlaps = (a: BlockBox, b: BlockBox): boolean =>
  (a.dimension === undefined || b.dimension === undefined || a.dimension === b.dimension)
  && a.min.every((low, axis) => low <= b.max[axis]! && b.min[axis]! <= a.max[axis]!);

const between = (a: Pos, b: Pos, dimension: string | undefined): BlockBox => ({
  min: a.map((v, i) => Math.min(v, b[i]!)) as Pos, max: a.map((v, i) => Math.max(v, b[i]!)) as Pos, ...(dimension !== undefined && { dimension }),
});

/** 命令（`return run` の先を含む）が読み書きするブロックの範囲。context は外側の execute も含む */
function blockBoxes(ir: CommandIR, outer: string | undefined, fixed: (node: Nodes[number]) => boolean, add: (box: BlockBox, write: boolean) => void): void {
  const position = (node: Nodes[number] | undefined): Pos | undefined => {
    if (node?.value?.kind !== "coordinates" || node.value.coordinates.length !== 3 || !fixed(node)) return undefined;
    const { coordinates } = node.value;
    return coordinates.every(({ kind }) => kind === "absolute") ? coordinates.map(({ value }) => Math.floor(value)) as Pos : undefined;
  };
  const argument = (nodes: Nodes, name: string) => nodes.find(node => node.kind === "argument" && node.name === name);
  const at = (nodes: Nodes, name: string) => position(argument(nodes, name));
  /** 不明なら undefined */
  const dimensionOf = (node: Nodes[number] | undefined) => node?.value?.kind === "resource" && fixed(node) ? node.value.id : undefined;
  const range = (a: Pos | undefined, b: Pos | undefined, dimension: string | undefined, write: boolean) => { if (a && b) add(between(a, b, dimension), write); };
  /** 大きさが a〜b と同じで、to から始まる範囲 */
  const moved = (a: Pos | undefined, b: Pos | undefined, to: Pos | undefined, dimension: string | undefined, write: boolean) => {
    if (a && b && to) add(between(to, to.map((v, i) => v + Math.abs(a[i]! - b[i]!)) as Pos, dimension), write);
  };
  /** `block <座標>` の座標 */
  const block = (nodes: Nodes, index: number, dimension: string | undefined, write: boolean) => {
    if (nodes[index]?.kind !== "literal" || nodes[index].name !== "block") return;
    const pos = position(nodes[index + 1]);
    range(pos, pos, dimension, write);
  };

  let dimension = outer;
  for (const { kind, nodes } of ir.context) {
    if (kind === "in") dimension = dimensionOf(nodes[0]);
    // 実行者のいるディメンションに移る
    if (kind === "at") dimension = undefined;
    if (kind === "store") block(nodes, 1, dimension, true);
    if (kind !== "if" && kind !== "unless") continue;
    // `if block <座標>` と `if data|items|slots block <座標>`
    block(nodes, nodes[0]?.name === "block" ? 0 : 1, dimension, false);
    if (nodes[0]?.name === "blocks") {
      const start = at(nodes, "start"), end = at(nodes, "end");
      range(start, end, dimension, false);
      moved(start, end, at(nodes, "destination"), dimension, false);
    }
  }
  const { command } = ir;
  if (!command) return;
  const { name, nodes } = command;
  if (command.run) blockBoxes(command.run, dimension, fixed, add);
  if (name === "setblock") range(at(nodes, "pos"), at(nodes, "pos"), dimension, true);
  if (name === "fill") range(at(nodes, "from"), at(nodes, "to"), dimension, true);
  if (name === "clone") {
    const source = argument(nodes, "sourceDimension"), target = argument(nodes, "targetDimension"), begin = at(nodes, "begin"), end = at(nodes, "end");
    range(begin, end, source ? dimensionOf(source) : dimension, false);
    moved(begin, end, at(nodes, "destination"), target ? dimensionOf(target) : dimension, true);
  }
  if (name === "data") {
    block(nodes, 1, dimension, nodes[0]?.name !== "get");
    for (let index = 2; index < nodes.length; index++) block(nodes, index, dimension, false);
  }
}

/** 名前を決められない状態と、関係のない行までまとめる `items`（docs/proposals/report-impact.md）。相手を示せない */
const VAGUE: ReadonlySet<string> = new Set([anyTag, anyTeam, "items"]);

const textStorages = (ir: CommandIR): string[] => [...displayTextStorages(ir), ...(ir.command?.run ? textStorages(ir.command.run) : [])];

export function lineEffects(ir: CommandIR, dimension: string | undefined, state: RuntimeState): LineEffects {
  const written = writtenNames(ir), effects: LineEffects = { reads: [], writes: [], calls: [], readBoxes: [], writtenBoxes: [] };
  const values = ir.macro?.arguments ?? [], fixed = (node: Nodes[number]) => !values.some(({ start, end }) => node.start < end && start < node.end);
  const use = (write: boolean, found: StateUse) => { if (written(found.state.slice(found.state.indexOf(" ") + 1))) (write ? effects.writes : effects.reads).push(found); };
  const located = new Set<string>();
  storageUses(ir, fixed, (id, write, paths) => {
    located.add(`${write} storage ${id}`);
    use(write, { state: `storage ${id}`, ...(paths && { paths }) });
  });
  // 表示する文の中の storage は、場所がわからない
  for (const id of textStorages(ir)) use(false, { state: `storage ${id}` });
  const call = (id: string, tag: boolean) => { if (written(id)) effects.calls.push({ id, tag }); };
  stateAccesses(ir, (name, write, holder) => {
    if (!VAGUE.has(name) && !located.has(`${write} ${name}`)) use(write, { state: name, ...(holder !== undefined && written(holder) && { holder }) });
  }, call, state.advancements, state.predicates, state.lootTables);
  for (let line: CommandIR | undefined = ir; line; line = line.command?.run) {
    const target = line.command?.name === "schedule" && line.command.nodes[0]?.name === "function" ? line.command.nodes[1]?.value : undefined;
    if (target?.kind === "resource") call(target.id, Boolean(target.tag));
  }
  blockBoxes(ir, dimension, fixed,
    (box, write) => (write ? effects.writtenBoxes : effects.readBoxes).push(box));
  return effects;
}
