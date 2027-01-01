// 動作中の BDS の LevelDB（WAL）を読み、ディスクに届いた書き込みを時刻つきで記録する（#392）。
// SIGKILL はページキャッシュを失わせないので、ファイルから読める内容が強制終了で残る内容になる。
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** `marks` are the ticks written in the value, by what carries them (measure.ts writes `<name>TICK=<tick>;`). */
export interface Write { key: string; seq: number; marks: [string, number][] }
/** One observation in which at least one new record became readable. `at` is ms since the watch started. */
export interface Flush { at: number; bytes: number; writes: Write[] }

/** Complete records of a log that may still be growing; a partial tail is ignored. */
function* records(bytes: Buffer): Generator<Buffer> {
  let parts: Buffer[] = [];
  for (let block = 0; block < bytes.length; block += 32768) {
    const end = Math.min(block + 32768, bytes.length);
    for (let pos = block; pos + 7 <= end;) {
      const size = bytes.readUInt16LE(pos + 4), type = bytes[pos + 6]!;
      if (type === 0 || pos + 7 + size > end) break;
      if (type === 1 || type === 2) parts = [];
      parts.push(bytes.subarray(pos + 7, pos += 7 + size));
      if (type === 1 || type === 4) { yield Buffer.concat(parts); parts = []; }
    }
  }
}

function printable(key: Buffer): string {
  const text = key.toString("latin1");
  if (/^[\x20-\x7e]+$/.test(text) && key.length > 10) return text;
  if (/^[A-Za-z_~]+$/.test(text)) return text;
  return key.length >= 9 && key.length <= 14 ? `chunk:${key.readInt32LE(0)},${key.readInt32LE(4)}:${key[key.length <= 10 ? 8 : 12]}` : `0x${key.toString("hex")}`;
}

export function readWrites(db: string, after = -1): { bytes: number; writes: Write[] } {
  const writes: Write[] = [];
  let bytes = 0;
  for (const file of readdirSync(db).filter(f => f.endsWith(".log"))) {
    let data: Buffer;
    try { data = readFileSync(join(db, file)); } catch { continue; }
    bytes += data.length;
    for (const batch of records(data)) {
      const first = Number(batch.readBigUInt64LE(0)), count = batch.readUInt32LE(8);
      if (first + count - 1 <= after) continue;
      let pos = 12;
      const slice = () => {
        let size = 0;
        for (let scale = 1; ; scale *= 128) { const b = batch[pos++]!; size += (b & 127) * scale; if (b < 128) break; }
        return batch.subarray(pos, pos += size);
      };
      for (let i = 0; i < count; i++) {
        const type = batch[pos++], key = slice(), value = type === 1 ? slice() : undefined, seq = first + i;
        if (seq <= after) continue;
        const marks = [...(value?.toString("latin1") ?? "").matchAll(/(property|scoreboard|entity|block)TICK=(\d+);/g)].map(([, name, tick]): [string, number] => [name!, Number(tick)]);
        writes.push({ key: printable(key) + (value ? "" : " (delete)"), seq, marks });
      }
    }
  }
  return { bytes, writes };
}

/** Poll until `stop()`. */
export function watch(db: string, intervalMs = 100): { flushes: Flush[]; started: number; stop: () => void } {
  const flushes: Flush[] = [], started = Date.now();
  let last = -1, sizes = "";
  const poll = () => {
    const now = readdirSync(db).filter(f => f.endsWith(".log")).map(f => { try { return `${f}:${statSync(join(db, f)).size}`; } catch { return f; } }).join();
    if (now === sizes) return;
    sizes = now;
    const at = Date.now() - started, { bytes, writes } = readWrites(db, last);
    if (!writes.length) return;
    last = Math.max(last, ...writes.map(w => w.seq));
    flushes.push({ at, bytes, writes });
  };
  poll();
  const timer = setInterval(poll, intervalMs);
  return { flushes, started, stop: () => { poll(); clearInterval(timer); } };
}
