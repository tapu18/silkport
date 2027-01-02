import { BEDROCK_BLOCK_LIMIT, COMMAND_LIMIT_RULE, FORK_LIMIT_RULE, JAVA_COMMAND_LIMIT, bedrockGameRule, gameRuleByJavaName, nbt, unsupportedGameRuleEffect, type GameRuleImpact, type NbtTag } from "@je2be/core";
import type { JavaWorld } from "./java-world.ts";

type RuleValue = boolean | number;

interface GameRuleIssue {
  name: string;
  value: string | number | boolean;
  code: "GAME_RULE_UNSUPPORTED" | "GAME_RULE_UNKNOWN" | "GAME_RULE_INVALID_VALUE" | "GAME_RULE_OUT_OF_RANGE";
  severity: GameRuleImpact;
  reason: string;
}

export interface InitialGameRulesReport {
  source: string;
  applied: number;
  issues: GameRuleIssue[];
  /** 既定値から変えてあり BE に対応する設定もないが、変換後の BE で同じ動作になるもの（#898）。 */
  covered: { name: string; value: RuleValue; reason: string }[];
}

type SavedRules = ReadonlyMap<string, RuleValue>;

/** BE に移せる別の設定によって、対応するルールのない設定と同じ動作になる理由。 */
function coveredBySaved(id: string, value: RuleValue, saved: SavedRules): string | undefined {
  if (id === "max_block_modifications" && Number(value) > BEDROCK_BLOCK_LIMIT) return `ランタイムが値を保持し、${BEDROCK_BLOCK_LIMIT} ブロックを超える fill を分割して実行する。超える clone と、fill の hollow・outline は実行できず、命令ごとに知らせる`;
  if (id === COMMAND_LIMIT_RULE && Number(value) > JAVA_COMMAND_LIMIT) return "ランタイムが値を保持し、1 回の実行が数えるコマンドの上限にする。1 tick の処理が時間の上限を超えると、この値より先に止まる";
  if (id === FORK_LIMIT_RULE && Number(value) > JAVA_COMMAND_LIMIT) return "ランタイムが値を保持し、execute の 1 行が作る枝の上限にする。1 tick の処理が時間の上限を超えると、この値より先に止まる";
  if (id === "spawner_blocks_work" && value === false) return "変換時にスポナーを止めた。試練のスポナーは、変換で中身の設定が残らないため BE では湧かない";
  if (id === "spread_vines" && value === false && saved.get("random_tick_speed") === 0) return "random_tick_speed = 0 でツタは伸びない";
  if (id === "spawn_monsters" && value === false && saved.get("spawn_mobs") === false) return "spawn_mobs = false で敵対モブも自然発生しない";
}

function readValue(tag: NbtTag, type: "bool" | "integer"): RuleValue | undefined {
  if (type === "bool") {
    if (tag.type === "string") {
      if (tag.value === "true") return true;
      if (tag.value === "false") return false;
    }
    if (tag.type === "byte" && (tag.value === 0 || tag.value === 1)) return tag.value === 1;
    return undefined;
  }
  if (tag.type === "int") return tag.value;
  if (tag.type === "string" && /^-?\d+$/.test(tag.value)) {
    const value = Number(tag.value);
    if (value >= -2147483648 && value <= 2147483647) return value;
  }
  return undefined;
}

export function collectInitialGameRules(world: JavaWorld): {
  settings: Map<string, NbtTag>;
  report?: InitialGameRulesReport;
  /** スポナーが動かない設定で保存されている */
  stopSpawners: boolean;
  /** ランタイムが使う max_block_modifications の保存値（#1016）。既定値なら省く */
  maxBlockModifications?: number;
  /** ランタイムが使うコマンド数と分岐の上限の保存値（#2238）。既定値なら省く */
  maxCommandChainLength?: number;
  maxCommandForkCount?: number;
  /** ネザーポータルでネザーへ移れない設定で保存されている（#2063）。既定値なら省く */
  netherPortalsClosed?: true;
  /** 止める `mobevent` のイベント（#1017）。なければ省く */
  stoppedMobEvents?: string[];
} {
  const settings = new Map<string, NbtTag>();
  const mobEvents = new Map<string, boolean>();
  const saved = world.gameRules();
  if (!saved) return { settings, stopSpawners: false };
  const issues: GameRuleIssue[] = [];
  const covered: InitialGameRulesReport["covered"] = [];
  const values = new Map<string, RuleValue>();
  for (const [name, tag] of saved.entries) {
    const known = gameRuleByJavaName(name);
    const value = known && readValue(tag, known.rule.javaType);
    if (known && value !== undefined) values.set(known.id, value);
  }
  const stopSpawners = values.get("spawner_blocks_work") === false;
  for (const [name, tag] of saved.entries) {
    const known = gameRuleByJavaName(name);
    const rule = known?.rule;
    const raw = tag.type === "string" || tag.type === "byte" || tag.type === "int" ? tag.value : `NBT ${tag.type}`;
    if (!known || !rule) {
      issues.push({ name, value: raw, code: "GAME_RULE_UNKNOWN", severity: "action", reason: "BE での対応と Java の既定値を確認できていない" });
      continue;
    }
    const value = readValue(tag, rule.javaType);
    if (value === undefined) {
      issues.push({ name, value: raw, code: "GAME_RULE_INVALID_VALUE", severity: "action", reason: "保存値をこのゲームルールの値として読み取れない" });
      continue;
    }
    const mapped = bedrockGameRule(rule, value);
    if (!mapped) {
      const defaultValue = name === rule.legacy ? rule.legacyDefault : rule.javaDefault;
      if (value === defaultValue || value === rule.otherDefault) continue;
      const { effect, reason } = unsupportedGameRuleEffect(rule, value)!;
      const same = effect === "same" ? reason : coveredBySaved(known.id, value, values);
      if (effect === "same" || same !== undefined) covered.push({ name, value, reason: same ?? reason });
      else issues.push({ name, value, code: "GAME_RULE_UNSUPPORTED", severity: effect, reason });
      continue;
    }
    const { target } = mapped;
    const key = target.name.toLowerCase();
    if (target.type === "integer") {
      if (typeof value !== "number" || value < target.min || value > target.max) {
        issues.push({ name, value, code: "GAME_RULE_OUT_OF_RANGE", severity: "action", reason: `BE で設定できる値は ${target.min}〜${target.max}` });
        continue;
      }
      settings.set(key, nbt.int(value));
    } else if (target.type === "waypoints") {
      // BDS の playerWaypoints は off=0、everyone=1 の int。
      settings.set(key, nbt.int(value ? 1 : 0));
    } else if (target.type === "mobevent") {
      mobEvents.set(target.name, value === true);
    } else {
      settings.set(key, nbt.byte(mapped.value ? 1 : 0));
    }
  }
  const stoppedMobEvents = [...mobEvents].filter(([, on]) => !on).map(([name]) => name).sort();
  const limit = values.get("max_block_modifications"), commands = values.get(COMMAND_LIMIT_RULE), forks = values.get(FORK_LIMIT_RULE);
  return {
    settings, report: { source: saved.source, applied: settings.size + mobEvents.size, issues, covered }, stopSpawners,
    ...(typeof limit === "number" && limit !== BEDROCK_BLOCK_LIMIT && { maxBlockModifications: limit }),
    ...(typeof commands === "number" && commands !== JAVA_COMMAND_LIMIT && { maxCommandChainLength: commands }),
    ...(typeof forks === "number" && forks !== JAVA_COMMAND_LIMIT && { maxCommandForkCount: forks }),
    ...(values.get("allow_entering_nether_using_portals") === false && { netherPortalsClosed: true as const }),
    ...(stoppedMobEvents.length && { stoppedMobEvents }),
  };
}
