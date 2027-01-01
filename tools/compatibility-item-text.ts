// One judgement of item components, clicks and hovers for both docs/compatibility (the tables) and the ledger (#2027).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { compileSignClicks, parseSnbt, rewriteCommand, type RewriteContext } from "@je2be/core";
import { commandReferences } from "./compatibility-corpus.ts";
import { unknown, type Verdict } from "./compatibility-inventory.ts";
import { familyIssues } from "./compatibility-issues.ts";
import { runtimeEvidence, shapeEvidence, type RuntimeEvidence } from "./compatibility-runtime.ts";
import { runtimeCommandCoverage } from "./runtime-coverage.ts";

type Support = "yes" | "some" | "no";

// --- item components ---

const componentValues = ["{}", "1", "1b", '"a"', "[]", '["a"]', '{levels:{"minecraft:sharpness":1}}', '{"minecraft:sharpness":1}', '{title:"a",author:"b",pages:["c"]}', '{blocks:"stone"}'];
/** The limits of supported components. A newly supported component must be described here. */
const blockListNote = "ブロック ID の列挙だけ。タグ・状態・NBT の条件とマクロ行では失敗する。BE で同じ ID になるブロック（色違いのベッドなど）と、昔 ID を共有していたブロック（`stone` と花崗岩など）は区別しない";
const comparedNote = "条件で比べる値は残る。条件は有無と完全一致（`=`）だけ";
const lookNote = "アイテムは渡すが、この見た目は再現しない（警告は注意）", effectNote = "アイテムは渡すが、この働きは再現しない（警告は要対応）";
const componentNotes: Record<string, string> = {
  "minecraft:custom_name": "書式つきの固定の文字だけ。255 バイトで切る。16 進の色は 16 色のうち近い色にし、取り消し線・下線は落とす（警告あり）",
  "minecraft:lore": "固定の文字だけ。書式は `custom_name` と同じ。20 行・1 行 50 文字を超えると、BE での表示は未確認（警告あり）",
  "minecraft:item_name": "`custom_name` がなければ BE の名前として付ける。容器・エンティティの NBT 読み出し、`nbt=`、進捗の条件に使う値も残る",
  "minecraft:damage": "BE の耐久値に収まる値だけ。それ以外は実行時に失敗する", "minecraft:unbreakable": "耐久値のないアイテムでは何もしない",
  "minecraft:can_break": blockListNote, "minecraft:can_place_on": blockListNote,
  "minecraft:custom_model_data": `見た目は変わらない。${comparedNote}`, "minecraft:enchantment_glint_override": `光沢は変わらない。${comparedNote}`,
  "minecraft:dyed_color": lookNote, "minecraft:hide_additional_tooltip": lookNote, "minecraft:hide_tooltip": lookNote, "minecraft:trim": lookNote,
  "minecraft:item_model": lookNote, "minecraft:rarity": lookNote, "minecraft:tooltip_display": lookNote, "minecraft:tooltip_style": lookNote,
  "minecraft:attribute_modifiers": effectNote, "minecraft:consumable": effectNote, "minecraft:food": effectNote, "minecraft:max_damage": effectNote,
  "minecraft:max_stack_size": effectNote, "minecraft:use_cooldown": effectNote,
  "minecraft:enchantments": "BE で付かない種類・組み合わせは省き、上限を超えるレベルは下げる（警告あり）",
  "minecraft:stored_enchantments": "エンチャント済みの本だけ。BE の組み合わせとレベルの制限は enchantments と同じ", "minecraft:custom_data": "型を保つ。積み重なるアイテムでは説明の見えない部分に入れ、説明がなければ1行増える（[方式](../runtime/items-and-predicates.md#積み重なるアイテムの独自データ981)）",
  "minecraft:written_book_content": "署名済みの本の初版だけ。256 バイトを超えるページは分割し、全体で 50 ページまで。題は 16 バイトまで。ページのクリック操作は落とす（警告あり）",
  "minecraft:potion_contents": "飲む・投げる・残留するポーションだけ。効果の矢では失敗する。色と名前、BE にない効果は省く（警告あり）。[効果の範囲と残る違い](#独自の効果を付けたポーション)",
  "minecraft:count": "個数の完全一致と範囲（`count~{min:1}`）",
};
export interface ComponentSupport {
  /** `give` and `item replace`. "some": the item is given, but the component does not work or show. */
  give: Support;
  /** `clear` and `if items`. */
  tested: boolean;
  note: string;
}

/** Item components that commands take in any place, those of `give` first. The others are unsupported. */
export function componentSupport(context: RewriteContext, components: readonly string[], predicates: readonly string[]): Map<string, ComponentSupport> {
  const accepts = (line: string) => runtimeCommandCoverage(line, context).handled;
  const items: Record<string, string> = { "minecraft:written_book_content": "written_book", "minecraft:stored_enchantments": "enchanted_book", "minecraft:enchantments": "iron_sword", "minecraft:potion_contents": "potion" };
  const loses = (line: string) => { const result = rewriteCommand(line, context); return "issues" in result && result.issues.some(issue => /^アイテムの(見た目|効果): /.test(issue.message)); };
  const give = (id: string): Support => {
    const lines = componentValues.map(value => `give @s minecraft:${items[id] ?? "stone"}[${id}=${value}]`).filter(accepts);
    return !lines.length ? "no" : lines.every(loses) ? "some" : "yes";
  };
  const gives = new Map(components.map(id => [id, give(id)]));
  const given = components.filter(id => gives.get(id) !== "no");
  const tested = [...components, "minecraft:count", ...predicates.filter(id => !components.includes(id))]
    .filter(id => componentValues.some(value => accepts(`clear @s *[${id}=${value}]`) || accepts(`clear @s *[${id}~${value}]`)));
  return new Map([...new Set([...given, ...tested])].map(id => {
    const note = componentNotes[id];
    if (!note) throw new Error(`Describe the limits of item component ${id} in componentNotes`);
    return [id, { give: gives.get(id) ?? "no", tested: tested.includes(id), note }];
  }));
}

// --- clicks and hovers ---

const clickProbes: [label: string, event: string][] = [
  ["`run_command`：`trigger`", 'action:"run_command",command:"trigger a"'], ["`run_command`：`function`", 'action:"run_command",command:"function a:b"'],
  ["`run_command`：`setblock`", 'action:"run_command",command:"setblock 0 0 0 stone"'], ["`run_command`：`execute`", 'action:"run_command",command:"execute as @s run function a:b"'],
  ["`run_command`：`tp` などほかの命令", 'action:"run_command",command:"tp @s 0 0 0"'], ["`suggest_command`", 'action:"suggest_command",command:"a"'],
  ["`open_url`", 'action:"open_url",url:"https://example.com"'], ["`copy_to_clipboard`", 'action:"copy_to_clipboard",value:"a"'],
  ["`change_page`", 'action:"change_page",page:1'], ["`show_dialog`", 'action:"show_dialog",dialog:"a:b"'], ["`custom`", 'action:"custom",id:"a:b"'],
];

export interface ClickSupport { action: string; label: string; tellraw: boolean; sign: boolean }

export function clickSupport(context: RewriteContext): ClickSupport[] {
  return clickProbes.map(([label, event]) => {
    const front = parseSnbt(`{messages:[{text:"a",click_event:{${event}}},"","",""]}`);
    return {
      action: /^action:"(\w+)"/.exec(event)![1]!, label,
      tellraw: runtimeCommandCoverage(`tellraw @a {text:"a",click_event:{${event}}}`, context).handled,
      sign: !!compileSignClicks(new Map([["front_text", front]]), "snbt", context, true).clicks,
    };
  });
}

/** How a line with a text comes out: "some" when a part of the text is dropped with a warning. */
export function textSupport(context: RewriteContext, command: string): Support {
  const verdict = runtimeCommandCoverage(command, context);
  if (!verdict.handled && verdict.reason === "syntax") throw new Error(`Text probe does not parse: ${command}`);
  if (!verdict.handled) return "no";
  const result = rewriteCommand(command, context);
  return "issues" in result && result.issues.some(issue => issue.severity === "warning") ? "some" : "yes";
}

export const hoverNote = "文字は出るが、説明は落とす";
export const hoverProbes = {
  show_text: 'action:"show_text",value:"b"',
  show_item: 'action:"show_item",id:"minecraft:stone"',
  show_entity: 'action:"show_entity",id:"minecraft:pig",uuid:"00000000-0000-0000-0000-000000000000"',
};

// --- ledger ---

/** Tests outside `scenarios/` that compare Java and BDS. The components and actions are read from the text of `source`. */
const comparedTests = [
  { source: "packages/runtime-host/src/item-command.servers.test.ts", test: "packages/runtime-host/src/item-command.servers.test.ts", marker: "matches Java give, item replace with/from" },
  { source: "packages/runtime-host/src/potions.servers.test.ts", test: "packages/runtime-host/src/potions.servers.test.ts", marker: "gives the custom effects of potions as Java" },
  { source: "packages/bridge/src/scenario/runtime-host/click.ts", test: "packages/runtime-host/src/click-forms.servers.test.ts", marker: "matches Java client choices" },
  { source: "packages/bridge/src/scenario/runtime-host/sign-click.ts", test: "packages/runtime-host/src/sign-click.servers.test.ts", marker: "matches Java's non-OP sign clicks" },
];

/** What compares each `component:<id>` and `click:<action>` with Java on BDS. */
export function comparedOnBedrock(root: string, context: RewriteContext): Map<string, RuntimeEvidence[]> {
  const found = new Map<string, RuntimeEvidence[]>();
  const add = (key: string, evidence: RuntimeEvidence) => found.set(key, [...(found.get(key) ?? []), evidence]);
  for (const evidence of runtimeEvidence(root)) for (const line of evidence.lines) {
    const parsed = context.parser.parse(line);
    if (!parsed.ok) throw new Error(`${evidence.source}: cannot parse ${line}`);
    commandReferences(parsed.nodes, (family, id) => { if (family === "component" || family === "click") add(`${family}:${id}`, evidence); });
  }
  for (const { source, test, marker } of comparedTests) {
    if (!readFileSync(join(root, test), "utf8").includes(marker)) throw new Error(`${test} no longer contains "${marker}"`);
    const text = readFileSync(join(root, source), "utf8");
    for (const [, id] of text.matchAll(/[[,](?:minecraft:)?([a-z_]+)=/g)) add(`component:minecraft:${id}`, { source, test, lines: [] });
    for (const [, action] of text.matchAll(/click_event: \{action: "(\w+)"/g)) add(`click:${action}`, { source, test, lines: [] });
  }
  return found;
}

const plain = (note: string) => note.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
const judgedBy = "tools/compatibility-item-text.ts";

/** Ledger verdicts of the three families. An item the tables mark × stays uninvestigated and belongs to the family's issue. */
export function itemTextVerdicts(input: {
  root: string; context: RewriteContext; versions: { java: string; bedrock: string };
  components: readonly string[]; clicks: readonly string[]; hovers: readonly string[];
}): Record<"component" | "click" | "hover", Map<string, Verdict>> {
  const { root, context, versions } = input;
  const compared = comparedOnBedrock(root, context);
  const evidence = (key: string, measured: string, judged: string): Verdict["evidence"] => {
    const files = compared.get(key);
    return files ? { confidence: "measured", source: shapeEvidence(files, versions).source, scope: `Java ${versions.java} / BDS ${versions.bedrock}: compared with Java on BDS (BDS での照合): ${measured}` }
      : { confidence: "unconfirmed", source: judgedBy, scope: `${judged}; not compared with Java on BDS` };
  };
  const support = componentSupport(context, input.components, []);
  const component = (id: string): Verdict => {
    const one = support.get(id);
    if (!one) {
      const verdict = unknown(judgedBy, familyIssues.component);
      verdict.evidence.scope = "give, item replace, clear and if items take no probed value of this component";
      return verdict;
    }
    const dropped = one.give === "some";
    return {
      method: dropped ? "approximation" : "runtime", implementation: dropped && !one.tested ? "loss-only" : "partial", loss: [plain(one.note)], issue: familyIssues.component,
      evidence: evidence(`component:${id}`,
        !dropped ? "lines with this component match Java's recorded results; other values unverified"
          : one.tested ? "conditions on the value match Java's recorded results; the look is not reproduced; other values unverified"
          : "the item is given with Java's count; the component itself is left out",
        "Static judgement of representative values"),
    };
  };
  const clicks = clickSupport(context);
  const click = (action: string): Verdict => {
    const probes = clicks.filter(one => one.action === action);
    if (!probes.some(one => one.tellraw || one.sign)) return {
      method: "uninvestigated", implementation: "loss-only", loss: ["click action"], issue: familyIssues.click,
      evidence: { confidence: "unconfirmed", source: judgedBy, scope: probes.length ? "Neither the form of tellraw nor signs take this action; replacement uninvestigated" : "No probe for this action; replacement uninvestigated" },
    };
    const missing = (place: string, key: "tellraw" | "sign") => probes.filter(one => !one[key]).map(one => `${place}: ${one.label}`);
    return {
      method: "runtime", implementation: "partial", issue: familyIssues.click,
      loss: ["tellraw opens a form instead of a click on the text", ...missing("tellraw", "tellraw"), ...missing("sign", "sign")],
      evidence: evidence(`click:${action}`, "the state after a choice or a click matches Java's record; form responses are injected, and a normal client is not compared", "Static judgement of representative commands"),
    };
  };
  const hover = (action: string): Verdict => {
    const probe = (hoverProbes as Record<string, string>)[action];
    if (!probe) throw new Error(`Add a probe for hover action ${action} to hoverProbes`);
    const state = textSupport(context, `tellraw @a {text:"a",hover_event:{${probe}}}`);
    if (state === "yes") throw new Error(`Hover action ${action} no longer warns: describe its new verdict`);
    return {
      method: state === "some" ? "approximation" : "uninvestigated", implementation: "loss-only", loss: [state === "some" ? hoverNote : "hover action"], issue: familyIssues.hover,
      evidence: { confidence: "unconfirmed", source: judgedBy, scope: "Static judgement of one tellraw: the event is dropped with a warning; not compared with Java on BDS" },
    };
  };
  const all = (ids: readonly string[], verdict: (id: string) => Verdict) => new Map(ids.map(id => [id, verdict(id)]));
  return { component: all(input.components, component), click: all(input.clicks, click), hover: all(input.hovers, hover) };
}
