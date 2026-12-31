import { readFileSync } from "node:fs";
import type { BlockFace, BlockSpot, PlayerAction, WorkState } from "../packages/bridge/src/probe-contract.ts";

const kinds = {
  move: ["to", "dimension", "land", "route"], press: ["at", "block", "from", "to"], look: ["at", "entity"], respawn: [], stand: ["at", "hold"], right_click: ["at", "tag"], left_click: ["at"],
  break: ["at"], hold: ["item"], jump: [], sneak: ["hold"], crawl: ["on"], use_item: ["toward"], pack: ["item", "count"],
  walk: ["to"], throw: ["count", "toward"], use: ["at", "block", "from", "to", "face"], put: ["at", "item", "count", "slot", "swap"], take: ["at", "item", "count", "slot"], craft: ["at", "block", "from", "to", "uses", "item", "count"], hit: ["type", "at", "toward"],
  expect: ["storage", "key", "value", "score", "objective", "at", "block"], wait: [],
} as const;
const maxSteps = 1000;
/** Blocks in the range of `press` and `use`, as `fill` allows. */
const maxVolume = 32_768;
const faces: readonly BlockFace[] = ["up", "down", "north", "south", "west", "east"];
const stateKeys = ["storage", "key", "value", "score", "objective", "at", "block"] as const;
const dimensions = ["overworld", "nether", "the_end"];
/** Ticks the runtime is watched after an action that does not say: a second, in which a button's function has run. */
const defaultTicks = 20;

/** The operations of one work (docs/output-validation.md「操作の手順」, #1520). Errors name the step, not the file, whose path may tell the work. */
export function parseActions(text: string): PlayerAction[] {
  let root: unknown;
  try { root = JSON.parse(text); } catch { throw new Error("操作の手順が JSON ではありません"); }
  const steps = (root as { actions?: unknown } | null)?.actions;
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps) throw new Error(`操作の手順は { "actions": [1〜${maxSteps} 件] } の形で書いてください`);
  return steps.map((step: unknown, i): PlayerAction => {
    const fail = (reason: string): never => { throw new Error(`操作の手順 ${i + 1} 件目: ${reason}`); };
    if (!step || typeof step !== "object" || Array.isArray(step)) return fail("オブジェクトではありません");
    const fields = step as Record<string, unknown>, kind = fields.do;
    if (typeof kind !== "string" || !Object.hasOwn(kinds, kind)) return fail(`do は ${Object.keys(kinds).join("・")} のどれか`);
    const allowed: readonly string[] = ["do", "label", "scene", "ticks", "when", ...kinds[kind as keyof typeof kinds]];
    const unknown = Object.keys(fields).find((key) => !allowed.includes(key));
    if (unknown) return fail(`${kind} に使えない項目があります: ${unknown}`);
    const whole = (key: string, value: unknown) =>
      Number.isInteger(value) && Number(value) >= 1 && Number(value) <= 12_000 ? Number(value) : fail(`${key} は 1〜12000 の整数`);
    const position = (key: string, block: boolean, from = fields) => {
      const value = from[key];
      if (!Array.isArray(value) || value.length !== 3 || !value.every((v) => block ? Number.isInteger(v) : Number.isFinite(v))) {
        return fail(`${key} は [x, y, z]${block ? "（ブロックの座標、整数）" : ""}`);
      }
      return value as [number, number, number];
    };
    const text = (key: string, from = fields) => typeof from[key] === "string" && from[key] ? from[key] as string : fail(`${key} は空でない文字列`);
    const state = (name: string, from: Record<string, unknown>): WorkState => {
      const given = stateKeys.filter((key) => from[key] !== undefined).join("・"), { value } = from;
      if (given === "at・block") return { at: position("at", true, from), block: text("block", from) };
      if (given === "value・score・objective") {
        return Number.isInteger(value) ? { score: text("score", from), objective: text("objective", from), value: Number(value) } : fail("スコアの value は整数");
      }
      if (given !== "storage・key・value") return fail(`${name} は storage・key・value か、score・objective・value か、at・block の組`);
      if (typeof value !== "number" && typeof value !== "string") return fail("value は数値か文字列");
      return { storage: text("storage", from), key: text("key", from), value };
    };
    const conditions = (): WorkState[] => {
      const all = Array.isArray(fields.when) ? fields.when as unknown[] : [fields.when];
      if (!all.length) return fail("when が空です");
      return all.map((one) => {
        if (!one || typeof one !== "object" || Array.isArray(one)) return fail("when は条件のオブジェクトか、その配列");
        const other = Object.keys(one).find((key) => !(stateKeys as readonly string[]).includes(key));
        return other ? fail(`when に使えない項目があります: ${other}`) : state("when", one as Record<string, unknown>);
      });
    };
    const count = () => fields.count === undefined ? 1 : whole("count", fields.count);
    const spot = (): BlockSpot => {
      const given = ["at", "block", "from", "to"].filter((key) => fields[key] !== undefined).join("・");
      if (given === "at") return { at: position("at", true) };
      if (given !== "block・from・to") return fail(`${kind} は at か、block・from・to の組`);
      const from = position("from", true), to = position("to", true);
      if (from.reduce((product, v, axis) => product * (Math.abs(v - to[axis]!) + 1), 1) > maxVolume) return fail(`from から to までは ${maxVolume} ブロックまで`);
      return { block: text("block"), from, to };
    };
    const { label, dimension, land, route } = fields;
    if (label !== undefined && (typeof label !== "string" || /[\r\n]/.test(label))) return fail("label は 1 行の文字列");
    const { scene } = fields;
    if (scene !== undefined && (typeof scene !== "string" || !scene.trim() || /[\r\n]/.test(scene))) return fail("scene は空でない 1 行の文字列");
    if (dimension !== undefined && !dimensions.includes(dimension as string)) return fail(`dimension は ${dimensions.join("・")} のどれか`);
    if (land !== undefined && typeof land !== "boolean") return fail("land は true か false");
    if (route !== undefined && typeof route !== "boolean") return fail("route は true か false");
    if (kind === "wait" && fields.ticks === undefined) return fail("wait には ticks が必要です");
    const common = { ...(label !== undefined && { label }), ...(scene !== undefined && { scene }), ticks: fields.ticks === undefined ? defaultTicks : whole("ticks", fields.ticks), ...(fields.when !== undefined && { when: conditions() }) };
    switch (kind as keyof typeof kinds) {
      case "move": return { ...common, do: "move", to: position("to", false), ...(dimension !== undefined && { dimension: dimension as "overworld" }), ...(land && { land }), ...(route === false && { route }) };
      case "press": return { ...common, do: "press", ...spot() };
      case "break": return { ...common, do: "break", at: position("at", true) };
      case "look": {
        const { entity } = fields;
        if (entity === undefined) return { ...common, do: "look", at: position("at", false) };
        if (fields.at !== undefined) return fail("look は at か entity のどちらか");
        return typeof entity === "string" && /^@[aenpr](\[[^\r\n]*\])?$/.test(entity) ? { ...common, do: "look", entity } : fail("entity は統合版のセレクタ（@e[…] など）");
      }
      case "respawn": return { ...common, do: "respawn" };
      case "walk": return { ...common, do: "walk", to: position("to", false) };
      case "throw": return { ...common, do: "throw", count: count(), ...(fields.toward !== undefined && { toward: position("toward", false) }) };
      case "use_item": return { ...common, do: "use_item", ...(fields.toward !== undefined && { toward: position("toward", false) }) };
      case "pack": return { ...common, do: "pack", item: text("item"), count: count() };
      case "use": {
        const face = fields.face ?? "up";
        if (!faces.includes(face as BlockFace)) return fail(`face は ${faces.join("・")} のどれか`);
        return { ...common, do: "use", ...spot(), face: face as BlockFace };
      }
      case "put": case "take": {
        const { slot, swap } = fields;
        if (swap !== undefined && (typeof swap !== "boolean" || slot === undefined)) return fail("swap は true か false で、slot が要ります");
        if (slot !== undefined && (!Number.isInteger(slot) || Number(slot) < 0 || Number(slot) > 53)) return fail("slot は 0〜53 の整数");
        return { ...common, do: kind as "put" | "take", at: position("at", true), item: text("item"), count: count(), ...(slot !== undefined && { slot: Number(slot) }), ...(swap === true && { swap }) };
      }
      case "craft": {
        const { uses } = fields;
        if (!uses || typeof uses !== "object" || Array.isArray(uses) || !Object.keys(uses).length) return fail("uses は { 材料の ID: 個数 }");
        for (const [id, n] of Object.entries(uses)) whole(`uses の ${id}`, n);
        return { ...common, do: "craft", ...spot(), uses: uses as Record<string, number>, item: text("item"), count: count() };
      }
      case "hit": return { ...common, do: "hit", type: text("type"), ...(fields.at !== undefined && { at: position("at", false) }), ...(fields.toward !== undefined && { toward: position("toward", false) }) };
      case "hold": return { ...common, do: "hold", item: text("item") };
      case "expect": return { ...common, do: "expect", ...state("expect", fields) };
      case "stand": return { ...common, do: "stand", at: position("at", true), hold: whole("hold", fields.hold) };
      case "sneak": return { ...common, do: "sneak", hold: whole("hold", fields.hold) };
      case "crawl": {
        const on = fields.on ?? true;
        return typeof on === "boolean" ? { ...common, do: "crawl", on } : fail("on は true か false");
      }
      case "wait": case "jump": return { ...common, do: kind as "wait" | "jump" };
      case "right_click": if (fields.tag !== undefined) {
        return fields.at === undefined ? { ...common, do: "right_click", tag: text("tag") } : fail("right_click は at か tag のどちらか");
      } // falls through
      default: return { ...common, do: kind as "right_click" | "left_click", at: position("at", false) };
    }
  });
}

export const readActions = (path: string): PlayerAction[] => parseActions(readFileSync(path, "utf8"));

/** One line for a person: what the step did, or its label. */
export function describeAction(action: PlayerAction): string {
  const names = {
    move: "移動", press: "ボタン・レバー", look: "見る", respawn: "復活", stand: "感圧板", right_click: "右クリック", left_click: "左クリック",
    break: "壊す", hold: "持つ", jump: "跳ぶ", sneak: "しゃがむ", crawl: "伏せる", use_item: "使う", pack: "バンドルに入れる",
    walk: "歩く", throw: "投げる", use: "ブロックに使う", put: "容器に入れる", take: "容器から取る", craft: "作業台で作る", hit: "殴る", expect: "判定", wait: "待つ",
  };
  const spot = (at: BlockSpot) => "at" in at ? at.at.join(" ") : `${at.from.join(" ")} から ${at.to.join(" ")} の ${at.block}`;
  const state = (one: WorkState) => "score" in one ? `${one.objective} ${one.score} = ${one.value}` : "block" in one ? `${one.at.join(" ")} = ${one.block}` : `${one.storage} ${one.key} = ${one.value}`;
  const details = (): string => {
    switch (action.do) {
      case "wait": return `${action.ticks} tick`;
      case "jump": case "respawn": return "";
      case "press": return spot(action);
      case "look": return "entity" in action ? action.entity : action.at.join(" ");
      case "sneak": return `${action.hold} tick`;
      case "crawl": return action.on ? "" : "（やめて立つ）";
      case "hold": return action.item;
      case "move": return action.to.join(" ") + (action.land ? "（着地を確かめる）" : "") + (action.route === false ? "（仕掛けで移る）" : "");
      case "walk": return action.to.join(" ");
      case "throw": return `${action.count} 個${action.toward ? `（${action.toward.join(" ")} へ）` : ""}`;
      case "use_item": return action.toward ? `${action.toward.join(" ")} へ` : "";
      case "pack": return `${action.item} ${action.count} 個`;
      case "use": return `${spot(action)}（${action.face}）`;
      case "put": case "take": return `${action.at.join(" ")} ${action.item} ${action.count} 個${action.slot === undefined ? "" : `（スロット ${action.slot}${action.swap ? "と入れ替え" : ""}）`}`;
      case "hit": return action.type + (action.at ? ` ${action.at.join(" ")}` : "") + (action.toward ? `（${action.toward.join(" ")} へ）` : "");
      case "stand": return `${action.at.join(" ")}（${action.hold} tick）`;
      case "right_click": return "tag" in action ? `タグ ${action.tag}` : action.at.join(" ");
      case "expect": return state(action);
      case "craft": return `${spot(action)} で ${action.item} ${action.count} 個（${Object.entries(action.uses).map(([id, n]) => `${id} ${n}`).join("、")}）`;
      default: return action.at.join(" ");
    }
  };
  const when = action.when ? `［${action.when.map(state).join("、")} のとき］` : "";
  return when + `${names[action.do]} ${details()}`.trimEnd() + (action.label ? `：${action.label}` : "");
}
