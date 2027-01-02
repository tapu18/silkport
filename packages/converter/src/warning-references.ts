// 警告の対象を使うほかの行を数える（#1800・#2108、docs/proposals/report-impact.md の規則 2）。
// 対象は、保存済みのエンティティ、召喚する個体、目的変数と、警告のある行が書く状態・呼ぶ関数・書くブロック（line-effects.ts）。
// 見つからないことは、影響がないことを意味しない。
import { child, deserializeCommandIR, fileLines, loadDatapacks, RuntimeState, type CommandIR, type Datapacks, type EntitySelector, type NbtTag } from "@je2be/core";
import { tagNames } from "./chain-hazards.ts";
import type { ConvertReport } from "./convert.ts";
import { reportSite } from "./convert-report/text.ts";
import type { FunctionSites } from "./executor-lines.ts";
import { lineEffects, overlaps, sameUse, writtenNames, type LineEffects, type StateUse } from "./line-effects.ts";
import type { EntityIssue } from "./placed-entities.ts";

/** 警告の対象を使うほかの行。1 行も見つからなければ作らない */
export interface References {
  count: number;
  /** 先頭の 3 箇所 */
  sites: string[];
}
const SITES = 3;

/** 関数の外にある命令（コマンドブロック、看板のクリック） */
export interface WorldLine { where: string; ir: CommandIR; /** 実行するディメンション。関数の行ではわからない */ dimension?: string }
/** 選ばれ得る個体。type は Java の種類 */
interface Subject { type: string; tags: readonly string[] }
interface Line extends WorldLine { selectors: EntitySelector[] }

export interface ReferenceSources {
  datapacks: Datapacks;
  functionSites: FunctionSites;
  worldLines: readonly WorldLine[];
  /** 警告にした保存済みエンティティの、保存時のタグ */
  issueTags: ReadonlyMap<EntityIssue, readonly string[]>;
}

type Nodes = CommandIR["context"][number]["nodes"];
/** `return run` をたどった、行の中の命令 */
const levels = (ir: CommandIR): CommandIR[] => [ir, ...(ir.command?.run ? levels(ir.command.run) : [])];
const nodesOf = ({ context, command }: CommandIR): Nodes => [...context.flatMap(step => step.nodes), ...(command?.nodes ?? [])];

/** マクロの値で決まる種類・タグの条件を除いたセレクタ */
function selectorsOf(ir: CommandIR): EntitySelector[] {
  const written = writtenNames(ir);
  return levels(ir).flatMap(nodesOf).flatMap(({ value }) => value?.kind !== "selector" ? [] : [{ ...value.selector, arguments: value.selector.arguments.filter(argument => {
    if (argument.value.kind === "resource") return written(argument.value.id);
    if (argument.value.kind === "nbt") {
      const tags = child(argument.value.value, "Tags");
      return (tags && tagNames(tags) || []).every(written);
    }
    return argument.key !== "tag" || argument.value.kind !== "string" || !argument.value.value || written(argument.value.value);
  }) }]);
}

/** 召喚する個体と、それに乗る個体 */
function summonedSubjects(ir: CommandIR): Subject[] {
  const written = writtenNames(ir);
  const read = (type: string | undefined, data: NbtTag): Subject[] => {
    const tags = child(data, "Tags"), passengers = child(data, "Passengers");
    return [
      ...(type !== undefined && written(type) ? [{ type: type.includes(":") ? type : `minecraft:${type}`, tags: (tags && tagNames(tags) || []).filter(written) }] : []),
      ...(passengers?.type === "list" ? passengers.value.flatMap(passenger => {
        const id = child(passenger, "id");
        return read(id?.type === "string" ? id.value : undefined, passenger);
      }) : []),
    ];
  };
  return levels(ir).flatMap(({ command }) => {
    const type = command?.name === "summon" ? command.nodes[0]?.value : undefined, data = command?.nodes.find(({ value }) => value?.kind === "nbt")?.value;
    return type?.kind === "resource" && data?.kind === "nbt" ? read(type.id, data.value) : [];
  }).filter(({ tags }) => tags.length);
}

/** 種類とタグの条件が個体に合い、個体のタグを 1 つ以上名指しするセレクタか */
export function selectsByTag({ variable, arguments: conditions }: EntitySelector, { type, tags }: Subject, typeTags?: ReadonlyMap<string, ReadonlySet<string>>): boolean {
  if (variable === "a" || variable === "p" || variable === "r" && !conditions.some(({ key }) => key === "type")) return false;
  let named = false;
  for (const { key, negated, value } of conditions) {
    if (key === "type" && value.kind === "resource") {
      // 中身のわからない種別タグでは絞らない
      const matches = value.tag ? typeTags?.get(value.id)?.has(type) : value.id === type;
      if (matches !== undefined && matches === Boolean(negated)) return false;
    } else if (key === "tag" && value.kind === "string") {
      // `tag=` はタグのない個体、`tag=!` はタグのある個体を選ぶ
      const matches = value.value ? tags.includes(value.value) : !tags.length;
      if (matches === Boolean(negated)) return false;
      if (value.value && !negated) named = true;
    } else if (key === "nbt" && value.kind === "nbt" && !negated) {
      const list = child(value.value, "Tags"), names = list && tagNames(list);
      if (!names?.length) continue;
      if (!names.every(name => tags.includes(name))) return false;
      named = true;
    }
  }
  return named;
}

/** 有効な関数の行のうち、mayMatch が除かないもの。同じ ID は後のパックが勝つ。inFiles を渡すと、そのファイル（パック名とパス）だけを見る */
function functionLines({ packs }: Datapacks, sites: FunctionSites, mayMatch: (serialized: string) => boolean, inFiles?: ReadonlySet<string>): WorldLine[] {
  const winners = new Map(packs.flatMap(pack => Object.keys(pack.functions).map(id => [id, pack] as const)));
  return [...winners].flatMap(([id, { functions, functionLines }]) => {
    const site = sites.get(id), lines = functions[id]!;
    if (!site || inFiles && !inFiles.has(`${site.pack} ${site.path}`)) return [];
    let numbers: number[] | undefined;
    return lines.flatMap((line, index) => {
      const decoded = mayMatch(line) ? deserializeCommandIR(line) : undefined;
      if (!decoded?.ok) return [];
      numbers ??= fileLines(lines.length, functionLines?.[id] ?? []);
      return [{ where: `${site.pack} ${site.path}:${numbers[index]}`, ir: decoded.document.ir }];
    });
  });
}

/** 警告のある行（粒子・音だけの行を除く）。同じ場所の警告は 1 つにまとめる */
function warnedLines(report: ConvertReport, datapacks: Datapacks, sites: FunctionSites, worldLines: readonly WorldLine[]): Map<string, WorldLine[]> {
  const places = new Set<string>(), files = new Set<string>();
  for (const { pack, path, effectOnly } of report.datapacks.diagnostics) {
    const file = /^(.+):\d+$/.exec(path)?.[1];
    if (effectOnly || file === undefined) continue;
    places.add(`${pack} ${path}`);
    files.add(`${pack} ${file}`);
  }
  for (const { dimension, pos, effectOnly, issues } of report.commands?.commandBlocks ?? []) if (!effectOnly && issues.length) places.add(reportSite(dimension, pos));
  for (const { head, blocks, status, skipped = [], unresolved = [] } of report.commands?.chains ?? []) {
    for (const { at } of [...skipped, ...unresolved]) places.add(reportSite(at.dimension, at.pos));
    if (status === "unsupported") for (const pos of blocks) places.add(reportSite(head.dimension, pos));
  }
  const found = new Map<string, WorldLine[]>();
  for (const line of [...files.size ? functionLines(datapacks, sites, () => true, files) : [], ...worldLines]) {
    if (!places.has(line.where)) continue;
    const same = found.get(line.where);
    if (same) same.push(line); else found.set(line.where, [line]);
  }
  return found;
}

/** 直列化した行が、書かれた状態のどれかの名前を持つか。名前空間 minecraft は省いて書かれることがある */
function namesAny(states: Iterable<string>): (serialized: string) => boolean {
  const names = new Set([...states].flatMap(state => { const name = state.slice(state.indexOf(" ") + 1); return [name, name.replace(/^minecraft:/, "")]; }));
  if (!names.size) return () => false;
  const pattern = new RegExp(`"(?:${[...names].map(name => JSON.stringify(name).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\\\*"`);
  return serialized => pattern.test(serialized);
}

/** 保存済みエンティティ・召喚・目的変数・関数の行・コマンドブロックの警告の元に、対象を使うほかの行の数と先頭の箇所を付ける。 */
export function markReferences(report: ConvertReport, { datapacks, functionSites, worldLines, issueTags }: ReferenceSources): void {
  const state = new RuntimeState();
  try { loadDatapacks(state, datapacks); } catch { /* 関数タグの循環は別に報告する。述語と種別タグは読めている。 */ }
  const { scores } = report;
  const objectives = [...new Set([...scores.skipped.map(({ objective }) => objective), ...(scores.unsupported ?? []).map(({ objective }) => objective), ...scores.triggers ?? [], ...scores.jumps ?? []])];
  const warned = new Map([...warnedLines(report, datapacks, functionSites, worldLines)].map(([where, lines]) =>
    [where, { lines, effects: lines.map(({ ir, dimension }) => lineEffects(ir, dimension, state)) }]));
  const effects = [...warned.values()].flatMap(line => line.effects);
  const reads = objectives.length > 0 || effects.some(({ writes }) => writes.length), readsBlocks = effects.some(({ writtenBoxes }) => writtenBoxes.length);
  const named = namesAny([...objectives.map(name => `score ${name}`), ...effects.flatMap(({ writes }) => writes.map(write => write.state))]);
  // タグを名指す行と召喚の行、書かれる状態の名前か、それを読む述語・ルートテーブルのある行、絶対座標のブロックを読み得る行だけを復元する（#936）
  const mayMatch = (line: string) => line.includes('"tag"') || line.includes("Tags")
    || reads && (/"(?:predicate|loot)"/.test(line) || named(line))
    || readsBlocks && line.includes('"absolute"') && /"(?:blocks?|clone)"/.test(line);
  const lines = [...functionLines(datapacks, functionSites, mayMatch), ...worldLines].map((line): Line => ({ ...line, selectors: selectorsOf(line.ir) }));

  const found = (matches: readonly Line[]): References | undefined => {
    const sites = [...new Set(matches.map(({ where }) => where))];
    return matches.length ? { count: matches.length, sites: sites.slice(0, SITES) } : undefined;
  };
  const byTag = new Map<string, Set<number>>();
  for (const [index, { selectors }] of lines.entries()) for (const { arguments: conditions } of selectors) for (const { key, negated, value } of conditions) {
    if (negated) continue;
    const list = key === "nbt" && value.kind === "nbt" ? child(value.value, "Tags") : undefined;
    for (const tag of key === "tag" && value.kind === "string" ? [value.value] : list && tagNames(list) || []) {
      const users = byTag.get(tag);
      if (users) users.add(index); else byTag.set(tag, new Set([index]));
    }
  }
  const selected = new Map<string, readonly Line[]>();
  const selecting = (subject: Subject): readonly Line[] => {
    const key = JSON.stringify([subject.type, subject.tags]);
    let users = selected.get(key);
    if (!users) {
      const indexes = [...new Set(subject.tags.flatMap(tag => [...byTag.get(tag) ?? []]))].sort((a, b) => a - b);
      selected.set(key, users = indexes.map(index => lines[index]!).filter(({ selectors }) => selectors.some(selector => selectsByTag(selector, subject, state.entityTypeTags?.tags))));
    }
    return users;
  };

  for (const issue of [...report.entities.skipped, ...report.entities.fields]) {
    const references = found(selecting({ type: issue.type, tags: issueTags.get(issue) ?? [] }));
    if (references) issue.references = references;
  }

  const summons = lines.flatMap(line => {
    const subjects = summonedSubjects(line.ir);
    return subjects.length ? [{ line, subjects }] : [];
  });
  const readers = new Map<string, { line: Line; read: StateUse }[]>();
  const blockReaders: { line: Line; boxes: LineEffects["readBoxes"] }[] = [];
  if (reads || readsBlocks) for (const line of lines) {
    const { reads, readBoxes } = lineEffects(line.ir, line.dimension, state);
    for (const read of reads) {
      const same = readers.get(read.state);
      if (same) same.push({ line, read }); else readers.set(read.state, [{ line, read }]);
    }
    if (readBoxes.length) blockReaders.push({ line, boxes: readBoxes });
  }
  const readingState = (use: StateUse): Line[] => (readers.get(use.state) ?? []).filter(({ read }) => sameUse(use, read)).map(({ line }) => line);

  /** 警告のある行（複数なら全部）が呼ぶ関数と、書く状態・ブロック・召喚する個体を使うほかの行 */
  const usedBy = (places: readonly string[]): References | undefined => {
    const own = new Set(places), sources = places.flatMap(where => warned.get(where) ?? []);
    const effects = sources.flatMap(source => source.effects);
    const called = new Set(effects.flatMap(({ calls }) => calls.flatMap(({ id, tag }) => tag ? state.functionTags.get(id) ?? [] : [id])).flatMap(id => {
      const site = functionSites.get(id);
      return site ? [`${site.pack} ${site.path}`] : [];
    }));
    const users = new Set([
      ...effects.flatMap(({ writes }) => writes.flatMap(readingState)),
      ...blockReaders.filter(({ boxes }) => boxes.some(read => effects.some(({ writtenBoxes }) => writtenBoxes.some(box => overlaps(box, read))))).map(({ line }) => line),
      ...sources.flatMap(source => source.lines).flatMap(({ ir }) => summonedSubjects(ir)).flatMap(selecting),
    ]);
    const using = lines.filter(line => users.has(line) && !own.has(line.where)), sites = [...new Set([...called, ...using.map(({ where }) => where)])];
    return sites.length ? { count: called.size + using.length, sites: sites.slice(0, SITES) } : undefined;
  };
  for (const entry of report.datapacks.diagnostics) {
    const references = entry.effectOnly ? undefined : usedBy([`${entry.pack} ${entry.path}`]);
    if (references) entry.lineReferences = references;
  }
  for (const entry of report.commands?.commandBlocks ?? []) {
    const references = entry.effectOnly ? undefined : usedBy([reportSite(entry.dimension, entry.pos)]);
    if (references) entry.lineReferences = references;
  }
  for (const chain of report.commands?.chains ?? []) {
    // 未対応のチェーンは、どのブロックも動かない
    const references = chain.status === "unsupported" ? usedBy(chain.blocks.map(pos => reportSite(chain.head.dimension, pos))) : undefined;
    if (references) chain.lineReferences = references;
  }

  /** 召喚した個体のどれかを選ぶ行を数える。警告の行そのもの（own）は除く */
  const summoned = (subjects: readonly Subject[], own: (line: Line) => boolean) => {
    const users = new Set(subjects.flatMap(selecting));
    return found(lines.filter(line => users.has(line) && !own(line)));
  };
  const bySite = new Map(summons.map(({ line, subjects }) => [line.where, summoned(subjects, ({ where }) => where === line.where)]));
  for (const entry of report.commands?.commandBlocks ?? []) {
    const references = bySite.get(reportSite(entry.dimension, entry.pos));
    if (references) entry.references = references;
  }
  for (const entry of report.datapacks.diagnostics) {
    const references = bySite.get(`${entry.pack} ${entry.path}`);
    if (references) entry.references = references;
  }
  if (report.displayCommands?.length) {
    // この警告は関数の行番号を持たないので、命令の文で引く
    const bySource = new Map(summons.flatMap(({ line, subjects }) => levels(line.ir).map(({ source }) => [source, { line, subjects }] as const)));
    for (const entry of report.displayCommands) {
      const summon = bySource.get(entry.command);
      const references = summon && summoned(summon.subjects, ({ ir }) => ir.source === summon.line.ir.source);
      if (references) entry.references = references;
    }
  }

  if (!objectives.length) return;
  /** holder を省くと、すべての保持者のスコアを読む行 */
  const reading = (objective: string, holder?: string) => found([...new Set(readingState({ state: `score ${objective}`, ...(holder !== undefined && { holder }) }))]);
  for (const entry of scores.skipped) {
    const references = reading(entry.objective, entry.participant === DISPLAY_SETTINGS ? undefined : entry.participant);
    if (references) entry.references = references;
  }
  const references = [...new Set([...(scores.unsupported ?? []).map(({ objective }) => objective), ...scores.triggers ?? [], ...scores.jumps ?? []])].flatMap(objective => {
    const read = reading(objective);
    return read ? [{ objective, ...read }] : [];
  });
  if (references.length) scores.references = references;
}

/** `SkippedScore` のうち、個体ではなく目的変数の表示設定を指すもの */
export const DISPLAY_SETTINGS = "表示設定";
