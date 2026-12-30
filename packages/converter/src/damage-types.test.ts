import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { ignoresArmor, ignoresResistance } from "@je2be/core";
import { afterEach, beforeEach, expect, it } from "vitest";
import { readDamageScaling, resolveDamageTypes } from "./damage-types.ts";
import type { Diagnostic } from "./datapack-diagnostics.ts";
import { readRegistryTag } from "./entity-type-tags.ts";
import type { JavaGrammarInstallation } from "./java-grammars.ts";

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "je2be-damage-types-")); });
afterEach(() => { rmSync(dir, {recursive: true, force: true}); });

const tag = (values: unknown[], replace = false) => readRegistryTag(Buffer.from(JSON.stringify({values, replace})), "t:t");
const scaling = "when_caused_by_living_non_player";

function resolve(packs: {damageTypes?: Record<string, string>; damageTypeTags?: Record<string, unknown>}[], named: string[] = [], jar = true) {
  const version = "1.21.4", diagnostics: Diagnostic[] = [];
  if (jar) {
    writeFileSync(join(dir, "registries.json"), "{}");
    const vanilla = new AdmZip(), add = (path: string, json: unknown) => vanilla.addFile(`data/minecraft/${path}.json`, Buffer.from(JSON.stringify(json)));
    for (const id of ["cactus", "sting"]) add(`damage_type/${id}`, {message_id: id, scaling, exhaustion: 0.1});
    add("tags/damage_type/bypasses_cooldown", {values: []});
    add("tags/damage_type/no_knockback", {values: ["minecraft:cactus"]});
    const bundle = new AdmZip();
    bundle.addFile(`META-INF/versions/${version}/server-${version}.jar`, vanilla.toBuffer());
    bundle.writeZip(join(dir, "server.jar"));
  }
  mkdirSync(join(dir, "world"), {recursive: true});
  const grammar: JavaGrammarInstallation = {
    version, dataVersion: 4189, packFormat: 61, packMinor: 0, textFormat: "json", java: "", commandsPath: join(dir, "commands.json"), commandsSha256: "", serverDirectory: dir,
    source: {version, functionDirectory: "function", url: "", sha1: ""},
  };
  const result = resolveDamageTypes({world: join(dir, "world"), dataVersion: 4189, datapacks: [], enabled: [], disabled: [], packOrder: [{builtin: "vanilla"}, ...packs.map((_, datapack) => ({datapack}))]},
    grammar, packs.map((pack, index) => ({name: `pack${index}`, damageTypes: {}, damageTypeTags: {}, ...pack})), named, diagnostics);
  return {...result, diagnostics};
}

it("ships the types that packs define or change, and the tags that advancements name (#1207)", () => {
  const {types, tags, diagnostics} = resolve([
    {damageTypes: {"t:cut": "never"}, damageTypeTags: {"minecraft:bypasses_cooldown": tag(["t:cut"]), "t:quick": tag(["#bypasses_cooldown", {id: "t:none", required: false}])}},
    {damageTypeTags: {"minecraft:bypasses_cooldown": tag(["sting"])}},
  ], ["t:quick", "t:absent"]);
  expect(types).toEqual({"t:cut": {cause: "entityAttack", substitute: true, neverScales: true, bypassesCooldown: true}, "minecraft:sting": {cause: "entityAttack", bypassesCooldown: true}});
  expect(tags).toEqual({"t:quick": ["t:cut", "minecraft:sting"]});
  expect(diagnostics).toEqual([
    {pack: "pack1", path: "minecraft:sting", reason: "damage type approximated", error: expect.stringContaining("ゲーム自身が与えるダメージには効かない")},
    {pack: "pack0", path: "t:cut", reason: "damage type approximated", error: expect.stringContaining("無敵時間")},
  ]);
});

it("honors replaced tags and overridden definitions in pack order, and reports broken tags", () => {
  const {types, diagnostics} = resolve([
    {damageTypes: {"minecraft:sting": "always"}, damageTypeTags: {"minecraft:no_knockback": tag([], true), "t:broken": tag(["t:none"])}},
  ]);
  expect(types).toEqual({"minecraft:cactus": {cause: "contact"}, "minecraft:sting": {cause: "entityAttack", alwaysScales: true}});
  expect(diagnostics[0]).toEqual({pack: "pack0", path: "t:broken", reason: "damage type tag not loaded", error: "t:none"});
});

it("reads nothing without packs that need it, and reports a missing server", () => {
  expect(resolve([{}], [], false)).toEqual({types: {}, tags: {}, diagnostics: []});
  expect(resolve([{damageTypes: {"t:cut": "never"}}], [], false)).toMatchObject({types: {}, diagnostics: [{reason: "damage types unavailable"}]});
});

it("rejects definitions that Java rejects", () => {
  const read = (json: object) => readDamageScaling(Buffer.from(JSON.stringify(json)));
  expect(read({message_id: "a", scaling: "never", exhaustion: 0})).toBe("never");
  expect(() => read({message_id: "a", scaling: "sometimes", exhaustion: 0})).toThrow("invalid scaling");
  expect(() => read({scaling: "never", exhaustion: 0})).toThrow("message_id");
});

it("knows which causes armor and resistance reduce as poc/damage measured", () => {
  const {mobs} = JSON.parse(readFileSync(new URL("../../../poc/damage/results.json", import.meta.url), "utf8")) as {mobs: Record<string, {armored: string; resistance2: string}>};
  for (const [cause, {armored, resistance2}] of Object.entries(mobs)) {
    if (/Unsupported|false/.test(armored)) continue;
    expect(ignoresArmor(cause), cause).toBe(armored.startsWith("10 "));
    expect(ignoresResistance(cause), cause).toBe(resistance2.startsWith("10 "));
  }
});
