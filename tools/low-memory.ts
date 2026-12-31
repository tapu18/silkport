// 計測の間の、マシン全体の空きメモリとスワップの最小値（#1931）。Linux の /proc を読む。
import { readFileSync } from "node:fs";

/** 最小値（MiB）と、その間に OOM killer がプロセスを止めた回数。 */
export interface LowMemory { availableMb: number; swapFreeMb: number; oomKills: number }
export interface MemorySample { availableMb: number; swapFreeMb: number; oomKills: number }

/**
 * 空き（MemAvailable）の最小値がこれを下回ったら、メモリが足りなかったとみなす。推定で決めた値：BDS 1 つの増え方（#1927 で約 1 GB）の半分。
 * スワップの空きは記録だけで、印の条件にしない。何も起きていないときも使い切ったままのことがある。
 */
export const LOW_MEMORY_MB = 512;

export function parseMemory(meminfo: string, vmstat: string): MemorySample {
  const kb = (key: string) => {
    const found = new RegExp(`^${key}:\\s+(\\d+) kB$`, "m").exec(meminfo);
    if (!found) throw new Error(`/proc/meminfo に ${key} がありません`);
    return Math.round(Number(found[1]) / 1024);
  };
  return { availableMb: kb("MemAvailable"), swapFreeMb: kb("SwapFree"), oomKills: Number(/^oom_kill (\d+)$/m.exec(vmstat)?.[1] ?? 0) };
}

/** /proc がない OS では undefined。 */
function sampleMemory(): MemorySample | undefined {
  try {
    return parseMemory(readFileSync("/proc/meminfo", "utf8"), readFileSync("/proc/vmstat", "utf8"));
  } catch {
    return undefined;
  }
}

/** 始めてから stop までの最小値を、一定の間隔で読んで求める。 */
export function watchMemory(sample: () => MemorySample | undefined = sampleMemory, intervalMs = 1000): { stop(): LowMemory | undefined } {
  const first = sample();
  let low = first && { ...first, oomKills: 0 };
  const read = () => {
    const now = sample();
    if (!first || !low || !now) return;
    low = { availableMb: Math.min(low.availableMb, now.availableMb), swapFreeMb: Math.min(low.swapFreeMb, now.swapFreeMb), oomKills: now.oomKills - first.oomKills };
  };
  const timer = setInterval(read, intervalMs);
  timer.unref();
  return { stop: () => { clearInterval(timer); read(); return low; } };
}

/** 記録がない回は判定できないので、印を付けない。 */
export const memoryShort = (low: LowMemory | undefined): boolean => !!low && (low.availableMb < LOW_MEMORY_MB || low.oomKills > 0);

export const memoryCell = (low: LowMemory | undefined): string =>
  low ? `${low.availableMb} / ${low.swapFreeMb}${low.oomKills ? `（OOM killer ${low.oomKills} 回）` : ""}` : "—";
