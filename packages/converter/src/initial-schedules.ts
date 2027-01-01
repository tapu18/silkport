// ワールドに保存された schedule の予約を、初期化パックへ渡す形にする（#1830）。
import { child, functionCall, type CommandIR, type Datapacks, type NbtTag, type SavedSchedule } from "@je2be/core";
import type { JavaWorld } from "./java-world.ts";
import { localPathRemover } from "./local-paths.ts";

export interface SavedScheduleReport {
  /** ワールドからの相対パス（level.dat はキーも付ける） */
  source: string;
  /** 初期化パックに入れた予約の数 */
  restored: number;
  /** 入れた予約のうち、呼ぶ関数・関数タグ（# 付き）が変換後のパックにないもの。omitted は変換器が省いたもの */
  uncallable: { target: string; ticks: number; omitted: boolean }[];
  /** 読めず、移していない予約。target がなければ保存先全体 */
  errors: { target?: string; reason: string }[];
}

const textOf = (tag: NbtTag | undefined, ...keys: string[]): string | undefined => {
  for (const key of keys) { const value = child(tag, key); if (value?.type === "string") return value.value; }
  return undefined;
};
const longOf = (tag: NbtTag | undefined): number | undefined =>
  tag?.type === "long" || tag?.type === "int" ? Number(tag.value) : undefined;

/** 1.21.11 以前の `{Name, TriggerTime, Callback {Type, Name}}` と、26.1 以降の `{id, trigger_time, callback {type, id}}` */
function readEvent(tag: NbtTag, time: number): SavedSchedule {
  const callback = child(tag, "callback") ?? child(tag, "Callback");
  const type = textOf(callback, "type", "Type")?.replace(/^minecraft:/, ""), name = textOf(callback, "id", "Name");
  if (type !== "function" && type !== "function_tag") throw new Error(`unknown callback type: ${type ?? "missing"}`);
  const id = name?.replace(/^#/, "");
  if (id === undefined || !/^(?:[a-z0-9_.-]*:)?[a-z0-9_./-]*$/.test(id)) throw new Error(`invalid callback ID: ${name ?? "missing"}`);
  const trigger = longOf(child(tag, "trigger_time") ?? child(tag, "TriggerTime"));
  // Java runs what is overdue on the first tick.
  const ticks = trigger === undefined ? NaN : Math.max(1, trigger - time);
  if (!Number.isSafeInteger(ticks)) throw new Error("invalid trigger time");
  return [`${type === "function_tag" ? "#" : ""}${id.includes(":") ? id : `minecraft:${id}`}`, ticks];
}

/** 保存順（期限の順、同じ期限では予約した順）のまま返す。読めないものは理由を残して省く。1 件もなければ report は undefined */
export function collectInitialSchedules(world: JavaWorld): { schedules: SavedSchedule[]; report?: SavedScheduleReport } {
  const reasonOf = (error: unknown) => localPathRemover([world.dir])(error instanceof Error ? error.message : String(error));
  let saved: ReturnType<JavaWorld["scheduledEvents"]>;
  try {
    saved = world.scheduledEvents();
  } catch (error) {
    return { schedules: [], report: { source: "保存済みの schedule の予約", restored: 0, uncallable: [], errors: [{ reason: reasonOf(error) }] } };
  }
  if (!saved?.events.length) return { schedules: [] };
  const schedules: SavedSchedule[] = [], seen = new Set<string>();
  const report: SavedScheduleReport = { source: saved.source, restored: 0, uncallable: [], errors: [] };
  const time = longOf(saved.time);
  for (const event of saved.events) {
    try {
      if (time === undefined) throw new Error("level.dat Data.Time is missing");
      const schedule = readEvent(event, time), key = schedule.join(" ");
      // The queue holds one entry for a target and a tick. Only overdue entries can meet here.
      if (seen.has(key)) throw new Error("another overdue entry of the same function runs on the first tick");
      seen.add(key);
      schedules.push(schedule);
    } catch (error) {
      const target = textOf(event, "id", "Name");
      report.errors.push({ ...(target !== undefined && { target }), reason: reasonOf(error) });
    }
  }
  report.restored = schedules.length;
  return { schedules, report };
}

/** 呼ぶ関数・関数タグが、変換後のパックにない予約。Java も、ないものは期限が来たときに黙って飛ばす */
export function uncallableSchedules(schedules: readonly SavedSchedule[], { packs }: Datapacks, omitted: ReadonlySet<string>): SavedScheduleReport["uncallable"] {
  return schedules.flatMap(([target, ticks]) => {
    const found = packs.some(({ functions, tags }) => target.startsWith("#") ? Object.hasOwn(tags, target.slice(1)) : Object.hasOwn(functions, target));
    return found ? [] : [{ target, ticks, omitted: omitted.has(target) }];
  });
}

/** 予約が期限に実行する命令。実行者はいない */
export const scheduledCalls = (schedules: readonly SavedSchedule[]): CommandIR[] =>
  schedules.map(([target]) => target.startsWith("#") ? functionCall(target.slice(1), true) : functionCall(target));
