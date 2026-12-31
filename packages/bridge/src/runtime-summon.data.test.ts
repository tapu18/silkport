import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { CommandParser, executeCommand, executeSummonWarnings, MappingLookup, rewriteCommand, normalizeCommandIR, prepareFallingBlocks, RuntimeState, setIrTextFormat, toCommandIR, runtimeFamilies, summonStructures, type CommandTreeNode, type ExecutionHost, type SummonInitial } from "@je2be/core";
import { paths } from "./paths.ts";
const parser = new CommandParser(JSON.parse(readFileSync(paths.commandsReport, "utf8")) as CommandTreeNode, {textFormat: "snbt"});
const parse = (source: string) => {
  const parsed = parser.parse(source);
  if (!parsed.ok) throw Error(parsed.error.message);
  return toCommandIR(source, parsed.nodes);
};
it("resolves Java-centered and relative positions, deduplicates tags, and returns the host outcome", () => {
  const summonEntity = vi.fn(() => ({success: true, result: 1} as const));
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity});
  const ir = parse('execute positioned 8 -60 9 run summon end_crystal ~1 ~ ~ {Tags:["a","a","日本語"],Rotation:[90f,-30f]}');
  expect(executeCommand(state, ir)).toEqual({success: true, result: 1});
  expect(summonEntity).toHaveBeenCalledWith("minecraft:overworld", [9.5, -60, 9.5], expect.objectContaining({type: "ender_crystal", tags: ["a", "日本語"], rotation: [90, -30]}));
});
it.each(['{Tags:[1]}', '{Tags:[""]}', `{Tags:["${"a".repeat(256)}"]}`, '{Rotation:[1f]}', '{Rotation:["a","b"]}'])("rejects unsupported NBT values before spawning: %s", nbt => {
  const summonEntity = vi.fn();
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity});
  expect(executeCommand(state, parse(`summon armor_stand ~ ~ ~ ${nbt}`)).success).toBe(false);
  expect(summonEntity).not.toHaveBeenCalled();
});
it("reports omitted keys and leaves unsummonable types outside this implementation", () => {
  const assess = (source: string) => runtimeFamilies.map(f => f.assess({status: "parsed", ir: parse(source)}));
  expect(assess('summon armor_stand ~ ~ ~ {Tags:["a"],Silent:1b,Passengers:[]}')).toContainEqual(expect.objectContaining({status: "runtime", warnings: [expect.stringContaining('Silent: there is no generic setter for entity sounds'), expect.stringContaining('Passengers (no initial-state mapping)')]}));
  for (const [type, why] of [["fishing_bobber", "Java でも"], ["ominous_item_spawner", "次の tick に消え"], ["illusioner", "BE にない mob"]]) {
    const results = assess(`summon ${type} ~ ~ ~ {Tags:["a"]}`);
    expect(results.some(r => r.status === "runtime")).toBe(false);
    expect(results.map(r => r.reason)).toContainEqual(expect.stringMatching(`^BE に対応のない召喚エンティティ minecraft:${type} .*${why}`));
  }
});

describe("types that Bedrock's summon refuses (#964)", () => {
  const summoned = (source: string) => {
    const summonEntity = vi.fn(() => ({success: true, result: 1} as const));
    const outcome = executeCommand(new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity}), parse(source));
    return {outcome, initial: (summonEntity.mock.calls as unknown[][])[0]?.[2] as SummonInitial | undefined};
  };
  const warnings = (source: string) => runtimeFamilies.map(f => f.assess({status: "parsed", ir: parse(source)})).find(r => r.status === "runtime")?.warnings;

  it("passes a dropped item with its stack, motion and delays", () => {
    const source = 'summon item ~ ~ ~ {Tags:["a"],Item:{id:"minecraft:stick",count:3},Motion:[0d,0.5d,11d],NoGravity:1b,PickupDelay:40s,Age:-32768s}';
    expect(summoned(source).initial).toMatchObject({type: "item", tags: ["a"], special: {kind: "item", stack: {id: "minecraft:stick", amount: 3}, motion: [0, 0.5, 0], noGravity: true}});
    expect(warnings(source)).toEqual([]);
  });
  it("accepts an item without a stack, like Java", () => {
    expect(summoned("summon item ~ ~ ~")).toMatchObject({outcome: {success: true}, initial: {special: {kind: "item"}}});
    expect(summoned("summon item ~ ~ ~").initial?.special).not.toHaveProperty("stack");
  });
  it("prepares frames with their facing and, for an item, the structure that shows it (#1222)", () => {
    expect(summoned("summon item_frame ~ ~ ~").initial).toMatchObject({type: "je2be:item_frame", special: {kind: "frame", frame: {facing: 0, glow: false}}});
    expect(summoned("summon item_frame ~ ~ ~").initial?.special).not.toHaveProperty("frame.shown.stack");
    const filled = (n: number) => summoned(`summon glow_item_frame ~ ~ ~ {Tags:["a"],Facing:4b,ItemRotation:3b,Item:{id:"minecraft:clock",count:1,components:{"minecraft:custom_data":{n:${n}}}}}`).initial;
    expect(filled(1)).toMatchObject({type: "je2be:glow_item_frame", tags: ["a"], special: {frame: {facing: 4, glow: true, turned: 3, shown: {stack: {id: "minecraft:clock"}}}}});
    expect(filled(1)).toEqual(filled(1));
    expect(filled(1)).not.toEqual(filled(2));
    const lost = warnings("summon item_frame ~ ~ ~ {Tags:[a],Fixed:0b,Invisible:1b,Invulnerable:1b}");
    expect(lost).toEqual(["Invisible", "Invulnerable"].map(key => expect.stringContaining(`未対応キー: ${key} `)));
    // The runtime keeps players from changing a fixed frame, which leaves nothing for Invulnerable to add (#1848).
    const fixed = "summon item_frame ~ ~ ~ {Tags:[a],Fixed:1b,Invulnerable:1b}";
    expect(summoned(fixed).initial?.special).toMatchObject({frame: {fixed: true}});
    expect(warnings(fixed)).toEqual([]);
  });
  it("uses Java's defaults for paintings and refuses unknown variants", () => {
    expect(summoned("summon painting ~ ~ ~").initial?.special).toEqual({kind: "painting", variant: "minecraft:alban", facing: 0});
    expect(summoned('summon painting ~ ~ ~ {variant:"demo:own"}')).toMatchObject({outcome: {success: false}, initial: undefined});
  });
  it("reads the fields and effects of a cloud", () => {
    expect(summoned("summon area_effect_cloud ~ ~ ~").initial?.special).toMatchObject({kind: "cloud", cloud: {age: 0, duration: -1, wait: 20, radius: 3, reapply: 20, effects: []}});
    const source = 'summon area_effect_cloud ~ ~ ~ {Duration:6,WaitTime:0,Radius:1f,potion_contents:{custom_effects:[{id:"minecraft:levitation",amplifier:3b,duration:7}]}}';
    expect(summoned(source).initial?.special).toMatchObject({cloud: {duration: 6, wait: 0, radius: 1, effects: [{type: "levitation", amplifier: 3, duration: 7, showParticles: true}]}});
    expect(warnings(source)).toEqual([expect.stringMatching(/^summon NBT 近似キー: Radius /)]);
  });
  describe("falling blocks (#1212)", () => {
    const row = (id: string, bedrock: string, states: Record<string, string> = {}, target: Record<string, string | number> = {}) => ({java: {id, states}, bedrock: {id: bedrock, states: target}});
    const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, items: [], blocks: [
      row("minecraft:gravel", "minecraft:gravel"), row("minecraft:oak_log", "minecraft:oak_log", {axis: "x"}, {pillar_axis: "x"}), row("minecraft:oak_log", "minecraft:oak_log", {axis: "y"}, {pillar_axis: "y"}),
      row("minecraft:pointed_dripstone", "minecraft:pointed_dripstone", {vertical_direction: "down"}, {hanging: 1})]});
    const fall = (source: string, version = "26.3") => {
      const normalized = normalizeCommandIR(parse(source), version);
      if (!normalized.ok) throw Error(normalized.reason);
      prepareFallingBlocks(normalized.ir, {mappings, blockDefaults: id => id === "minecraft:oak_log" ? {axis: "y"} : undefined}, version);
      const summonEntity = vi.fn(() => ({success: true, result: 1} as const));
      const outcome = executeCommand(new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity}), normalized.ir);
      return outcome.success ? ((summonEntity.mock.calls as unknown[][])[0]?.[2] as SummonInitial).special : outcome;
    };
    it.each([
      ['BlockState:"minecraft:gravel"', "26.3", {id: "minecraft:gravel", states: {}}],
      ['BlockState:{id:"oak_log"}', "26.3", {id: "minecraft:oak_log", states: {pillar_axis: "y"}}],
      // 26.3 ignores the older form, and Java makes sand of a block it cannot read (poc/summon-falling).
      ['BlockState:{Name:"minecraft:gravel"}', "26.3", {id: "minecraft:sand", states: {}}],
      ['BlockState:{Name:"minecraft:oak_log",Properties:{axis:"x"}}', "1.21.4", {id: "minecraft:oak_log", states: {pillar_axis: "x"}}],
      ["Time:1", "26.3", {id: "minecraft:sand", states: {}}],
    ])("reads %s of Java %s", (nbt, version, block) => {
      expect(fall(`summon falling_block ~ ~ ~ {${nbt}}`, version)).toMatchObject({kind: "falling", fall: {block}});
    });
    it.each([
      ['{id:"oak_log"}', "26.3", {id: "minecraft:oak_log"}],
      // 26.3 saves the states only when one is not the default, and then all of them (#1423).
      ['{id:"oak_log",properties:{axis:"y"}}', "26.3", {id: "minecraft:oak_log"}],
      ['{id:"oak_log",properties:{axis:"x"}}', "26.3", {id: "minecraft:oak_log", properties: {axis: "x"}}],
      ['{Name:"minecraft:oak_log"}', "1.20.4", {id: "minecraft:oak_log", properties: {axis: "y"}}],
      ['{Name:"minecraft:gravel"}', "1.20.4", {id: "minecraft:gravel"}],
      ['{Name:"minecraft:gravel"}', "26.3", {id: "minecraft:sand"}],
    ])("keeps what Java saves for %s of Java %s", (block, version, java) => {
      const summoned = fall(`summon falling_block ~ ~ ~ {BlockState:${block}}`, version);
      expect(summoned && "fall" in summoned && summoned.fall.java).toEqual(java);
    });
    it("takes the damage and knows a dripstone that never stands", () => {
      expect(fall('summon falling_block ~ ~ ~ {BlockState:{id:"pointed_dripstone",properties:{vertical_direction:"down"}},HurtEntities:1b,FallHurtAmount:2f}'))
        .toMatchObject({fall: {hurt: {amount: 2, max: 40, type: "falling_stalactite"}, breaks: true}});
      expect(fall('summon falling_block ~ ~ ~ {BlockState:"gravel",FallHurtAmount:2f}')).not.toHaveProperty("fall.hurt");
    });
    it("fails for a block without a Bedrock state", () => {
      expect(fall('summon falling_block ~ ~ ~ {BlockState:"minecraft:dirt"}')).toMatchObject({success: false});
      expect(runtimeFamilies.map(f => f.assess({status: "parsed", ir: parse('summon falling_block ~ ~ ~ {BlockState:"minecraft:dirt"}')}).reason))
        .toContain("summon falling_block: BE に対応するブロック状態がない: minecraft:dirt");
    });
    it("needs one structure per block", () => {
      expect(summonStructures("summon falling_block ~ ~ ~", [{id: "minecraft:oak_log", states: {pillar_axis: "x"}}]).map(([id]) => id))
        .toEqual(["je2be:summon_falling_block.sand", "je2be:summon_falling_block.oak_log.pillar_axis-x"]);
      expect(summonStructures("say falling_block")).toEqual([]);
    });
  });
  it("reads the effects of a summoned potion (#1213)", () => {
    const potion = (type: string, contents: string) => `summon ${type} ~ ~ ~ {Item:{id:"minecraft:${type}",components:{"minecraft:potion_contents":${contents}}}}`;
    const source = potion("lingering_potion", '{custom_effects:[{id:"minecraft:speed",amplifier:1b,duration:600}]}');
    expect(summoned(source).initial).toMatchObject({type: "lingering_potion", special: {kind: "potion", effects: [{type: "speed", amplifier: 1, duration: 600}]}});
    expect(warnings(source)).toEqual([]);
    expect(summoned("summon splash_potion ~ ~ ~").initial?.special).toEqual({kind: "potion", effects: []});
    expect(warnings(potion("splash_potion", '{potion:"minecraft:swiftness"}'))).toEqual([expect.stringMatching(/^summon NBT 未対応キー: potion_contents\.potion /)]);
  });
  it("summons the potion of Java 1.21.4 by its stack (#1213)", () => {
    const type = (source: string, version = "1.21.4") => {
      const normalized = normalizeCommandIR(parse(source), version);
      if (!normalized.ok) throw Error(normalized.reason);
      const value = normalized.ir.command?.nodes[0]?.value ?? normalized.ir.context[0]?.nodes[0]?.value;
      return value?.kind === "resource" && value.id;
    };
    expect(type("summon potion ~ ~ ~")).toBe("minecraft:splash_potion");
    expect(type('summon potion ~ ~ ~ {Item:{id:"lingering_potion",count:1}}')).toBe("minecraft:lingering_potion");
    expect(type('summon potion ~ ~ ~ {Item:{id:"minecraft:lingering_potion",Count:1b}}', "1.20.4")).toBe("minecraft:lingering_potion");
    expect(type("summon potion ~ ~ ~", "1.21.5")).toBe("minecraft:potion");
  });
  it.each(["small_fireball", "dragon_fireball", "wither_skull", "breeze_wind_charge"])("warns that a moving %s does not speed up", type => {
    expect(warnings(`summon ${type} ~ ~ ~`)).toEqual([]);
    expect(warnings(`summon ${type} ~ ~ ~ {Motion:[0.1d,0d,0d]}`)).toEqual([expect.stringMatching(/^summon NBT 近似キー: Motion /)]);
  });
  it("warns that a moving fireball does not speed up", () => {
    expect(warnings("summon fireball ~ ~ ~ {Tags:[a]}")).toEqual([]);
    expect(warnings("summon fireball ~ ~ ~ {Motion:[0.1d,0d,0d]}")).toEqual([expect.stringMatching(/^summon NBT 近似キー: Motion /)]);
  });
  it("makes boats of other woods than oak from a structure (#879)", () => {
    const boat = (source: string) => { const {type, special} = summoned(source).initial as SummonInitial; return [type, special && "wood" in special ? special.wood : undefined]; };
    expect(boat('summon birch_chest_boat ~ ~ ~ {Tags:["a"]}')).toEqual(["chest_boat", "birch"]);
    expect(boat("summon bamboo_raft")).toEqual(["boat", "bamboo"]);
    expect(boat('summon oak_boat ~ ~ ~ {Tags:["a"]}')).toEqual(["boat", undefined]);
    for (const line of ['summon poplar_boat ~ ~ ~ {Tags:["a"]}', 'summon oak_boat ~ ~ ~ {Tags:["a"]}']) expect(warnings(line)).toEqual([]);
    // The keys that a boat does not keep are still reported.
    expect(warnings("summon birch_boat ~ ~ ~ {NoGravity:1b}")).toEqual([expect.stringMatching(/^summon NBT 未対応キー: NoGravity /)]);
  });
  it("runs execute summon with the types that need no NBT", () => {
    const summonEntity = vi.fn(() => ({success: true, result: 1, entity: "new"} as const));
    const run = (type: string) => executeCommand(new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity}), parse(`execute summon ${type} run summon zombie`)).success;
    for (const [type, kind] of [["painting", "painting"], ["area_effect_cloud", "cloud"], ["trident", "projectile"]] as const) {
      run(type);
      expect(summonEntity).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({special: expect.objectContaining({kind})}));
    }
    run("birch_boat");
    expect(summonEntity).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), expect.objectContaining({type: "boat", special: {kind: "boat", wood: "birch"}}));
    expect(executeSummonWarnings(parse("execute summon birch_boat run say a"))).toEqual([]);
    summonEntity.mockClear();
    expect(run("item")).toBe(false);
    expect(summonEntity).not.toHaveBeenCalled();
  });
  it("ships only the structures that the commands need", () => {
    const names = (text: string) => summonStructures(text).map(([name]) => name);
    expect(names("summon pig\nsummon item ~ ~ ~")).toEqual([]);
    expect(names("summon minecraft:trident ~ ~ ~")).toEqual(["je2be:summon_thrown_trident"]);
    // The older name of both potions, of which only one needs a structure (#1213).
    expect(names("summon potion ~ ~ ~")).toEqual(["je2be:summon_lingering_potion"]);
    expect(names("summon birch_boat\nsummon oak_boat\nexecute summon bamboo_chest_raft run say a")).toEqual(["je2be:summon_boat.birch", "je2be:summon_chest_boat.bamboo"]);
    // Up to Java 1.21.1 the wood is in the NBT.
    expect(names("summon boat ~ ~ ~ {Type:cherry}")).toHaveLength(10);
    expect(names("$summon $(type) ~ ~ ~")).toEqual(expect.arrayContaining([...names("summon painting"), ...names("summon area_effect_cloud")]));
  });
});

it("shares static name, invisibility, persistence and health preparation with placement", () => {
  const summonEntity = vi.fn(() => ({success: true, result: 1} as const));
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity});
  expect(executeCommand(state, parse('summon armor_stand ~ ~ ~ {CustomName:{text:"Named",color:"gold"},Invisible:1b,PersistenceRequired:1b,Health:8f}')).success).toBe(true);
  expect(summonEntity).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({state: {
    name: {display: "§6Named", stored: expect.any(String)}, invisible: true, persistent: true, health: 8,
  }}));
});

it("passes summon equipment to the host without an omitted-key warning (#671)", () => {
  const source = 'summon armor_stand ~ ~ ~ {Tags:["g"],equipment:{head:{id:"minecraft:diamond_helmet",count:1}}}';
  expect(runtimeFamilies.map(f => f.assess({status: "parsed", ir: parse(source)}))).toContainEqual(expect.objectContaining({status: "runtime", warnings: []}));
  const summonEntity = vi.fn(() => ({success: true, result: 1} as const));
  expect(executeCommand(new RuntimeState({entities: () => [], readBlock: () => undefined, summonEntity}), parse(source)).success).toBe(true);
  expect(summonEntity).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({state: {
    equipment: [{slot: "Head", type: "minecraft:diamond_helmet", count: 1}],
  }}));
});

it("hands the name of a summoned marker to the host, in both text formats (#990)", () => {
  const summonMarker = vi.fn((..._args: unknown[]) => ({success: true, result: 1} as const));
  const state = new RuntimeState({entities: () => [], readBlock: () => undefined, summonMarker} as unknown as ExecutionHost);
  const named = {display: "§bNamed", stored: expect.stringContaining("aqua")};
  for (const [command, name, format] of [
    ['summon marker 1 2 3 {CustomName:{text:"Named",color:"aqua"}}', named, "snbt"],
    [`summon marker 1 2 3 {CustomName:'{"text":"Named","color":"aqua"}'}`, named, "json"],
    ['summon marker 1 2 3 {CustomName:{selector:"@p"}}', undefined, "snbt"], ["summon marker 1 2 3", undefined, "snbt"],
  ] as const) {
    summonMarker.mockClear();
    const ir = parse(command);
    setIrTextFormat(ir, format);
    expect(executeCommand(state, ir)).toMatchObject({success: true});
    expect(summonMarker.mock.calls[0]![3]).toEqual(name);
  }
});

it("reports the same omitted marker keys for command blocks and datapack lines (#1234)", () => {
  const mappings = new MappingLookup({schemaVersion: 1, source: {repository: "", revision: "", javaVersion: "", bedrockVersion: "", sha256: {}}, items: [], blocks: []});
  const unapplied = (key: string) => `summon NBT 未対応キー: ${key} (not applied to markers)`;
  for (const [nbt, expected] of [
    ["", []], ["{}", []],
    ["{data:{a:1},UUID:[I;1,2,3,4]}", []],
    ['{Tags:["a"],Rotation:[1f,2f],CustomName:"Named",data:{a:1}}', []],
    ["{Silent:1b,Health:3f,Passengers:[],data:{a:1}}", ["Silent", "Health", "Passengers"].map(unapplied)],
    ['{CustomName:{selector:"@p"}}', [expect.stringMatching(/^summon NBT 未対応キー: CustomName \(.*static text component/)]],
  ] as const) {
    const source = `summon marker ~ ~ ~ ${nbt}`.trim();
    const line = runtimeFamilies.map(f => f.assess({status: "parsed", ir: parse(source)})).find(r => r.status === "runtime");
    expect(line?.warnings, source).toEqual(expected);
    const block = rewriteCommand(source, {parser, mappings, blockDefaults: () => undefined});
    expect(block, source).toMatchObject({status: "unsupported"});
    expect("issues" in block && block.issues.map(issue => issue.message), source).toEqual([...expected, "marker の召喚はランタイムで扱う"]);
  }
});

describe("execute summon (#963)", () => {
  type Member = "summonEntity" | "summonMarker" | "summonInteraction" | "summonDisplay";
  const setup = (member: Member, result: object = {success: true, result: 1, entity: "new"}) => {
    const summon = vi.fn((..._args: unknown[]) => result), runNative = vi.fn((..._args: unknown[]) => ({success: true, result: 1} as const));
    const state = new RuntimeState({entities: () => [], readBlock: () => undefined, runNative, [member]: summon} as unknown as ExecutionHost);
    state.scores.addObjective("t");
    state.scores.set("#stored", "t", 9);
    return {state, summon, runNative};
  };
  it.each([
    ["marker", "summonMarker", []], ["minecraft:interaction", "summonInteraction", []], ["text_display", "summonDisplay", ["minecraft:text_display"]],
    ["end_crystal", "summonEntity", [{type: "ender_crystal", tags: [], rotation: [0, 0], state: {}, natural: true}]],
    ["mannequin", "summonEntity", [{type: "je2be:mannequin", tags: [], rotation: [0, 0], state: {}, natural: true}]],
  ] as const)("summons %s at the position and changes only the executor", (type, member, args) => {
    const {state, summon, runNative} = setup(member);
    expect(executeCommand(state, parse(`execute in the_nether positioned 8.5 60 9.5 rotated 90 20 anchored eyes summon ${type} run say hi`))).toEqual({success: true, result: 1});
    expect(summon).toHaveBeenCalledOnce();
    expect(summon.mock.calls[0]!.slice(0, 2)).toEqual(["minecraft:the_nether", [8.5, 60, 9.5]]);
    if (args.length) expect(summon.mock.calls[0]!.slice(2)).toEqual(expect.arrayContaining([...args]));
    expect(runNative.mock.calls[0]![1]).toEqual({executor: "new", position: [8.5, 60, 9.5], rotation: [90, 20], anchor: "eyes", dimension: "minecraft:the_nether"});
  });
  it("runs nothing and leaves the stores alone when the host cannot summon", () => {
    const {state, runNative} = setup("summonEntity", {success: false, error: "summon failed"});
    expect(executeCommand(state, parse("execute store success score #stored t summon zombie run say hi"))).toEqual({success: false, error: "summon failed"});
    expect(runNative).not.toHaveBeenCalled();
    expect(state.scores.get("#stored", "t")).toBe(9);
  });
  it.each([["item", "BE で召喚できない種類"]])("fails %s with a reason before any step runs", (type, reason) => {
    const {state, summon} = setup("summonMarker");
    expect(executeCommand(state, parse(`execute summon marker summon ${type} run say hi`))).toEqual({success: false, error: `unsupported execute step: execute summon minecraft:${type} (${reason})`});
    expect(summon).not.toHaveBeenCalled();
  });
  it("names what the substitutes do not reproduce, once per line and through return run", () => {
    expect(executeSummonWarnings(parse("execute summon marker summon cow run say hi"))).toEqual([]);
    expect(executeSummonWarnings(parse("return run execute summon interaction summon interaction run say hi"))).toEqual([expect.stringMatching(/^summon NBT 未対応キー: response/)]);
    expect(executeSummonWarnings(parse("execute summon text_display run say hi"))).toHaveLength(2);
  });
});
