/**
 * Commands whose syntax every version from 1.18.2 to 1.20.4 has, or that show a key of one of them (#1671).
 * The answers are recorded. `@e[tag=t]` is what a case summoned; it is removed after the case.
 */
const at = "8 40 8", t = "@e[tag=t,limit=1]";
/**
 * Next to a forced chunk and far from the spawn chunks: entities there can be selected but do not tick. Each command is its own RCON request
 * and ticks may pass between two of them, so a lit fuse or a running effect would answer differently from run to run (#1794).
 */
export const still: { forced: [number, number]; block: [number, number, number] } = { forced: [1024, 0], block: [1048, 40, 8] };
const summonAt = (at: string, type: string, data = "") => `summon minecraft:${type} ${at} {Tags:["t"],NoGravity:1b${data && `,${data}`}}`;
const summon = (type: string, data = "") => summonAt(still.block.join(" "), type, data);
/** Summon with `data`, then show the listed fields. */
const fields = (type: string, data: string, ...paths: string[]) => [summon(type, data), ...paths.map(path => `data get entity ${t} ${path}`)];
/** Let ticks pass after the summon on purpose: fails every time, not now and then, if entities at `still` tick after all. */
const afterTicks = ([summoned, ...reads]: string[]) => [summoned!, "WAIT", ...reads];
const blockFields = (block: string, ...paths: string[]) => ["setblock 8 40 8 minecraft:air", `setblock 8 40 8 minecraft:${block}`, ...paths.map(path => `data get block 8 40 8 ${path}`)];

/** Which of the minecart and its pig are up there. The pig sits a little higher, by a height that differs. */
const near45 = ["minecart", "pig"].map(type => `execute positioned 8 45 8 if entity @e[tag=t,type=minecraft:${type},distance=..2]`);

export const commandCases: Record<string, string[]> = {
  // ---- keys that a version renamed ----
  cat_number: fields("cat", "CatType:3", "CatType", "variant"),
  cat_variant: fields("cat", 'variant:"minecraft:tabby"', "CatType", "variant"),
  painting_motive: fields("painting", 'Motive:"minecraft:pool",Facing:1b', "Motive", "variant", "Facing", "facing"),
  painting_variant: fields("painting", 'variant:"minecraft:pool",facing:1b', "Motive", "variant", "Facing", "facing"),
  tnt_old: afterTicks(fields("tnt", "Fuse:200s", "Fuse", "fuse")),
  tnt_new: afterTicks(fields("tnt", "fuse:200s", "Fuse", "fuse")),
  trident_old: fields("trident", 'Trident:{id:"minecraft:trident",Count:1b,tag:{a:1b}}', "Trident", "item"),
  trident_new: fields("trident", 'item:{id:"minecraft:trident",Count:1b,tag:{a:1b}}', "Trident", "item"),
  rabbit: fields("rabbit", "RabbitType:3", "RabbitType"),
  mooshroom: fields("mooshroom", 'Type:"brown"', "Type"),
  fox: fields("fox", 'Type:"snow"', "Type"),
  boat: fields("boat", 'Type:"spruce"', "Type"),
  axolotl: fields("axolotl", "Variant:2", "Variant"),
  horse_armor: fields("horse", 'ArmorItem:{id:"minecraft:iron_horse_armor",Count:1b}', "ArmorItem"),
  text_display: fields("text_display", `text:'{"text":"x"}',interpolation_duration:5,start_interpolation:3,line_width:50`, "text", "interpolation_duration", "line_width", "alignment"),
  interaction: fields("interaction", "width:2f,height:3f,response:1b", "width", "height", "response"),
  jukebox: blockFields('jukebox{RecordItem:{id:"minecraft:music_disc_cat",Count:1b}}', "RecordItem", "IsPlaying"),
  skull: blockFields('player_head{SkullOwner:{Name:"a",Id:[I;1,2,3,4]}}', "SkullOwner"),
  spawner: blockFields('spawner{SpawnData:{entity:{id:"minecraft:pig"}}}', "SpawnData"),
  pot: blockFields("decorated_pot", ""),
  sign_old: blockFields(`oak_sign{Text1:'{"text":"a"}',Color:"red",GlowingText:1b}`, "Text1", "Color", "front_text"),
  sign_new: blockFields(`oak_sign{front_text:{messages:['{"text":"a"}','""','""','""']}}`, "Text1", "front_text"),
  item_tag: blockFields('chest{Items:[{Slot:0b,id:"minecraft:iron_sword",Count:1b,tag:{Damage:5,Unbreakable:1b,Enchantments:[{id:"minecraft:sharpness",lvl:1s}]}}]}', "Items"),
  // ---- what a command does ----
  effect_infinite: [summon("pig"), `effect give ${t} minecraft:speed infinite`, `effect give ${t} minecraft:slowness 1000000`],
  effect_negative: afterTicks(fields("pig", "ActiveEffects:[{Id:1,Duration:-1,Amplifier:1b}]", "ActiveEffects")),
  effect_id_int: [summon("pig"), `effect give ${t} minecraft:speed 1000000 1`, "execute if entity @e[tag=t,nbt={ActiveEffects:[{Id:1}]}]"],
  effect_id_byte: [summon("pig"), `effect give ${t} minecraft:speed 1000000 1`, "execute if entity @e[tag=t,nbt={ActiveEffects:[{Id:1b}]}]"],
  effect_amplifier_byte: [summon("pig"), `effect give ${t} minecraft:speed 1000000 1`, "execute if entity @e[tag=t,nbt={ActiveEffects:[{Amplifier:1b}]}]"],
  cloud_effects: fields("area_effect_cloud", "Duration:1000,Radius:1f,Effects:[{Id:1,Duration:200}]", "Effects"),
  stew_mooshroom: fields("mooshroom", 'Type:"brown",EffectId:1,EffectDuration:100', "EffectId", "EffectDuration"),
  stew_mooshroom_byte: fields("mooshroom", 'Type:"brown",EffectId:1b,EffectDuration:100', "EffectId", "EffectDuration"),
  beacon: blockFields("beacon{Primary:1,Secondary:1}", "Primary", "Secondary"),
  passenger_teleport: [summonAt(at, "minecart", 'Passengers:[{id:"minecraft:pig",Tags:["t","p"],NoAI:1b,NoGravity:1b}]'), "tp @e[tag=p,limit=1] 8 45 8", "WAIT", "execute if entity @e[tag=t,nbt={Passengers:[{}]}]", ...near45],
  vehicle_teleport: [summonAt(at, "minecart", 'Passengers:[{id:"minecraft:pig",Tags:["t","p"],NoAI:1b,NoGravity:1b}]'), "tp @e[tag=t,type=minecraft:minecart] 8 45 8", "WAIT", "execute if entity @e[tag=t,nbt={Passengers:[{}]}]", ...near45],
  fill_over: ["fill 0 40 0 15 170 15 minecraft:stone"],
  setblock_same: ["setblock 8 40 8 minecraft:stone", "setblock 8 40 8 minecraft:stone"],
  fill_same: ["fill 8 40 8 9 40 8 minecraft:stone", "fill 8 40 8 9 40 8 minecraft:stone"],
  setblock_same_keep: ["setblock 8 40 8 minecraft:stone", "setblock 8 40 8 minecraft:dirt keep"],
  data_same: ["data merge storage t:t {a:1}", "data merge storage t:t {a:1}", "data modify storage t:t a set value 1", "data remove storage t:t b"],
  data_types: ["data modify storage t:t l set value [1,2]", "data modify storage t:t l append value 3b", "data get storage t:t l", "data modify storage t:t l insert 9 value 1"],
  data_string: ["data modify storage t:t s set value 12345", "data modify storage t:t u set string storage t:t s 1 3", "data get storage t:t u"],
  score_operations: [
    "scoreboard players set #a probe -7", "scoreboard players set #b probe 2", "scoreboard players operation #a probe /= #b probe",
    "scoreboard players set #a probe -7", "scoreboard players operation #a probe %= #b probe",
    "scoreboard players set #b probe 0", "scoreboard players operation #a probe /= #b probe", "scoreboard players get #none probe",
    "scoreboard players add #none probe 0", "scoreboard players get #none probe",
  ],
  score_overflow: ["scoreboard players set #a probe 2147483647", "scoreboard players add #a probe 1"],
  store_scale: ["scoreboard players set #a probe 7", "execute store result storage t:t x int 0.5 run scoreboard players get #a probe", "execute store result storage t:t y byte 100 run scoreboard players get #a probe", "data get storage t:t"],
  store_failed: ["scoreboard players set #a probe 7", "execute store result score #a probe run data get storage t:t missing", "scoreboard players get #a probe", "execute store success score #a probe if block 8 200 8 minecraft:stone", "scoreboard players get #a probe"],
  position_center: ["execute positioned 1 2 3 run summon minecraft:marker ~ ~ ~ {Tags:[\"t\"]}", `data get entity ${t} Pos`],
  position_align: ["execute positioned 1.7 2.7 -3.2 align xz run summon minecraft:marker ~ ~ ~ {Tags:[\"t\"]}", `data get entity ${t} Pos`],
  summon_center: ["summon minecraft:marker 1 2 3 {Tags:[\"t\"]}", `data get entity ${t} Pos`],
  local_coordinates: ["execute rotated 90 0 positioned 0.0 40 0.0 run summon minecraft:marker ^ ^ ^2 {Tags:[\"t\"]}", `data get entity ${t} Pos`],
  item_replace: [summon("armor_stand"), `item replace entity ${t} armor.head with minecraft:stone{a:1b} 3`, `data get entity ${t} ArmorItems[3]`],
  entity_merge_id: [summon("pig"), `data merge entity ${t} {Health:3f,UUID:[I;1,2,3,4]}`, `data get entity ${t} Health`],
  entity_merge_same: [summon("pig", "Silent:1b"), `data merge entity ${t} {Silent:1b}`],
  attribute: [summon("pig"), `attribute ${t} minecraft:generic.max_health base set 20`, `attribute ${t} minecraft:generic.max_health get 2`],
  falling_block: ["summon minecraft:falling_block 8 45 8 {Tags:[\"t\"],NoGravity:1b,BlockState:{Name:\"minecraft:sand\"}}", "WAIT", "execute if entity @e[tag=t]", `data get entity ${t} BlockState`],
  falling_block_time: ["summon minecraft:falling_block 8 45 8 {Tags:[\"t\"],NoGravity:1b,Time:1,BlockState:{Name:\"minecraft:sand\"}}", "WAIT", "execute if entity @e[tag=t]"],
  loot_spawn: ["kill @e[type=minecraft:item]", "loot spawn 8 40 8 loot minecraft:blocks/stone", "data get entity @e[type=minecraft:item,limit=1] Item"],
  clone: ["setblock 8 40 8 minecraft:stone", "setblock 9 40 8 minecraft:air", "clone 8 40 8 8 40 8 9 40 8", "clone 8 40 8 8 40 8 9 40 8"],
  leaves_waterlogged: ["setblock 8 40 8 minecraft:oak_leaves[waterlogged=true]"],
  note_block: ["setblock 8 40 8 minecraft:note_block[instrument=zombie]"],
  tag_carpets: ["setblock 8 40 8 minecraft:white_carpet", "execute if block 8 40 8 #minecraft:carpets", "execute if block 8 40 8 #minecraft:wool_carpets"],
  tag_replaceable: ["setblock 8 40 8 minecraft:fire", "execute if block 8 40 8 #minecraft:replaceable_plants", "execute if block 8 40 8 #minecraft:replaceable"],
  tag_natural_logs: ["setblock 8 40 8 minecraft:oak_log", "execute if block 8 40 8 #minecraft:overworld_natural_logs"],
  text_lenient: [`tellraw @a {"text":"a","color":"nocolor"}`, `tellraw @a {"text":"a","bold":"true"}`],
  bossbar: ["bossbar add t:b \"x\"", "bossbar set t:b value 5", "execute store result score #a probe run bossbar get t:b value", "scoreboard players get #a probe", "bossbar remove t:b"],
  team: ["team add t", "team join t #a", "team modify t color red", "team list t", "team remove t"],
  kill_none: ["kill @e[tag=absent]", "tag @e[tag=absent] add x", "execute as @e[tag=absent] run say x"],
};
/** Undo a case. A dying mob stays for a second, so its tag goes too. */
export const resetCommands = [
  "kill @e[tag=t]", "tag @e[tag=t] remove t", "fill 8 40 8 9 40 8 minecraft:air",
  ...["a", "l", "s", "u", "x", "y"].map(key => `data remove storage t:t ${key}`), "scoreboard players reset * probe",
];
