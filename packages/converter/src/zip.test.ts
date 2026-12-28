import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openZipEntries, readEntryData, writeWorldZip } from "./zip.ts";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

// fflate 0.8.3 のストリーム圧縮は、大半が 0 のデータで zlib が展開できない deflate を書くことがあった。unzip は読めるので zlib で確かめる（#1750）。
it("writes world files that zlib restores, including mostly zero files", () => {
  const dir = mkdtempSync(join(tmpdir(), "je2be-zip-unit-"));
  dirs.push(dir);
  const world = join(dir, "world"), output = join(dir, "world.mcworld");
  mkdirSync(world);
  const files = new Map<string, Buffer>();
  for (let k = 0; k < 400; k++) {
    const data = Buffer.alloc(4096 + k * 37);
    for (let i = 0; i < k % 40; i++) data[(i * 7919 + k * 31) % data.length] = i + 1;
    files.set(`${k}.mca`, data);
  }
  // writeWorldZip が 64 KiB ごとに分けて渡す大きさも含める。
  const large = Buffer.alloc(200 * 1024 + 1);
  for (let i = 0; i < 40; i++) large[(i * 7919) % large.length] = i + 1;
  files.set("large.mca", large);
  for (const [name, data] of files) writeFileSync(join(world, name), data);

  writeWorldZip(world, output);

  const entries = openZipEntries(output);
  expect(entries.map(({ name }) => name).sort()).toEqual([...files.keys()].sort());
  const broken = entries.filter(({ name, entry }) => {
    try { return !readEntryData(entry).equals(files.get(name)!); } catch { return true; }
  }).map(({ name }) => name);
  expect(broken).toEqual([]);
});
