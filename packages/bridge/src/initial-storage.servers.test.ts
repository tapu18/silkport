import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { expect, it } from "vitest";
import { collectInitialStorage, JavaWorld } from "@je2be/converter";
import { child, deserializeStorage, nbt, nbtToPlain, readNbt, writeNbt, type NbtCompound } from "@je2be/core";
import { JavaServer } from "./index.ts";

it("encodes saved Java storage matching the Java server dump", async () => {
  const java = await JavaServer.start();
  try {
    await java.exec('data merge storage test:one {n:9223372036854775807L,a:[L;-9223372036854775808L,9007199254740993L],nested:{b:1b}}');
    await java.exec('data merge storage other:two {text:"hello",list:[1,2]}');
    const dump = await java.dump({storage: true});
    const result = collectInitialStorage(new JavaWorld(java.worldDirectory));
    expect(result.storageErrors).toEqual([]);
    expect(Object.fromEntries(result.storageEntries.map(e => [e.id, nbtToPlain(deserializeStorage(e.chunks.join("")))]))).toEqual(dump.storage);
  } finally { await java.stop(); }
});

it("keeps the infinities and NaN that Java loads from a saved storage and saves again (#1951)", async () => {
  const dir = mkdtempSync(join(tmpdir(), "infinite-storage-")), world = join(dir, "world");
  try {
    const first = await JavaServer.start();
    try {
      await first.exec("data modify storage test:odd near set value 7");
      await first.exec("save-all flush");
      cpSync(first.worldDirectory, world, {recursive: true});
    } finally { await first.stop(); }
    // No command is known to make a NaN, so it is written into the file.
    const file = join(world, "data", "test", "command_storage.dat");
    const {tag} = readNbt(gunzipSync(readFileSync(file)), "java");
    const odd = child(child(child(tag, "data") as NbtCompound, "contents") as NbtCompound, "odd") as NbtCompound;
    const values = {inf: nbt.float(Infinity), neg: nbt.double(-Infinity), nan: nbt.float(NaN), dnan: nbt.double(NaN)};
    for (const [key, value] of Object.entries(values)) odd.value.set(key, value);
    writeFileSync(file, gzipSync(writeNbt({name: "", tag}, "java")));

    const java = await JavaServer.start({world});
    try {
      for (const key of Object.keys(values)) await java.exec(`data modify storage test:odd text.${key} set string storage test:odd ${key}`);
      expect(await java.exec("data modify storage test:odd copy set from storage test:odd nan")).toContain("Modified storage");
      expect(await java.exec("data modify storage test:odd copy set from storage test:odd nan")).toContain("Nothing changed");
      await java.exec("save-all flush");
      const result = collectInitialStorage(new JavaWorld(java.worldDirectory));
      expect(result.storageErrors).toEqual([]);
      const saved = deserializeStorage(result.storageEntries.find(e => e.id === "test:odd")!.chunks.join(""));
      expect(saved).toEqual(nbt.compound({...values, near: nbt.int(7), copy: nbt.float(NaN),
        text: nbt.compound({inf: nbt.string("Infinityf"), neg: nbt.string("-Infinityd"), nan: nbt.string("NaNf"), dnan: nbt.string("NaNd")})}));
    } finally { await java.stop(); }
  } finally { rmSync(dir, {recursive: true, force: true}); }
});
