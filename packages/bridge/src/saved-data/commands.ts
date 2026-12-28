import { SNBT_TEXT_DATA_VERSION } from "@je2be/core";

/** The first version that knows the command makes the state; the others take the next form. A step without any is left out and recorded. */
export interface Step { id: string; forms: string[] }

/** 1.20.5: item components. */
const COMPONENTS = 3837;
const colors = ["black", "dark_blue", "dark_green", "dark_aqua", "dark_red", "dark_purple", "gold", "gray", "dark_gray", "blue", "green", "aqua", "red", "light_purple", "yellow", "white"];
export const displaySlots = ["list", "sidebar", "below_name", ...colors.map(color => `sidebar.team.${color}`)];

/** The same world for every version (#1786). Texts inside NBT and components are JSON strings before 1.21.5, and items have a `tag` before 1.20.5. */
export function worldSteps(dataVersion: number): Step[] {
  const snbt = dataVersion >= SNBT_TEXT_DATA_VERSION, components = dataVersion >= COMPONENTS;
  const text = (json: string) => snbt ? json : `'${json}'`;
  const item = (id: string, tag: string, parts: string) => components ? `${id}[${parts}]` : `${id}{${tag}}`;
  const steps: Step[] = [];
  const add = (id: string, ...forms: string[]) => { steps.push({ id, forms }); };
  const all = (id: string, commands: string[]) => commands.forEach((command, i) => add(`${id}${i ? `#${i}` : ""}`, command));

  all("forceload", ["forceload add 100 100 130 100", "forceload add -20 -20"]);
  all("objective", [
    'scoreboard objectives add kept dummy {"text":"Kept"}', "scoreboard players set #a kept 42", "scoreboard players set #neg kept -7", "scoreboard objectives add tr trigger",
    "scoreboard players enable #a tr", "scoreboard players set #b tr 3", "scoreboard objectives add hp health", "scoreboard objectives modify hp rendertype hearts",
    "scoreboard objectives add mined minecraft.mined:minecraft.stone", 'scoreboard objectives add styled dummy {"text":"Styled","color":"red"}',
  ]);
  for (const slot of displaySlots) { add(`slot objective ${slot}`, `scoreboard objectives add s.${slot} dummy`); add(`slot ${slot}`, `scoreboard objectives setdisplay ${slot} s.${slot}`, ...(slot === "below_name" ? [`scoreboard objectives setdisplay belowName s.${slot}`] : [])); }
  add("objective number format", "scoreboard objectives modify kept numberformat blank");
  add("objective auto update", "scoreboard objectives modify kept displayautoupdate true");
  add("score display name", 'scoreboard players display name #a kept {"text":"Shown"}');
  add("score number format", 'scoreboard players display numberformat #a kept fixed {"text":"F"}');
  all("team", [
    'team add red {"text":"Red Team"}', "team modify red color red", 'team modify red prefix {"text":"P"}', 'team modify red suffix {"text":"S"}', "team modify red friendlyFire false",
    "team modify red seeFriendlyInvisibles false", "team modify red collisionRule never", "team modify red nametagVisibility hideForOtherTeams", "team modify red deathMessageVisibility never",
    "team join red #a", "team join red #b", "team add plain",
  ]);
  all("bossbar", ['bossbar add w:bar {"text":"Bar"}', "bossbar set w:bar max 50", "bossbar set w:bar value 20", "bossbar set w:bar color red", "bossbar set w:bar style notched_6", "bossbar set w:bar visible false"]);
  all("storage", [
    'data merge storage world:data {b:1b,s:2s,i:3,l:4L,f:1.5f,d:2.5d,str:"x",list:[1,2],ba:[B;1b],ia:[I;1],la:[L;1L],nested:{text:"y"},objects:[{a:1},{b:2}]}',
    "data merge storage world:deep/path {v:1}", "data merge storage other:data {v:2}",
  ]);
  const rule = (camel: string, snake: string, value: string, snakeValue = value) => add(`gamerule ${camel}`, `gamerule ${camel} ${value}`, `gamerule ${snake} ${snakeValue}`);
  rule("keepInventory", "keep_inventory", "true"); rule("doDaylightCycle", "advance_time", "false"); rule("doWeatherCycle", "advance_weather", "false");
  rule("doMobSpawning", "spawn_mobs", "false"); rule("randomTickSpeed", "random_tick_speed", "0"); rule("maxCommandChainLength", "max_command_sequence_length", "1000");
  rule("commandModificationBlockLimit", "max_block_modifications", "40000"); rule("doFireTick", "fire_spread_radius_around_player", "false", "0");
  rule("mobGriefing", "mob_griefing", "false"); rule("doImmediateRespawn", "immediate_respawn", "true"); rule("announceAdvancements", "show_advancement_messages", "false");
  rule("spawnRadius", "respawn_radius", "0"); rule("commandBlockOutput", "command_block_output", "false"); rule("disableRaids", "raids", "true", "false");
  all("world", [
    "time set 18000", "weather thunder 100000", "difficulty hard", "worldborder center 8 9", "worldborder set 200", "worldborder set 300 1000", "worldborder damage buffer 3", "worldborder warning distance 7",
    "setworldspawn 40 -62 8", "schedule function w:later 10000",
  ]);

  // Blocks: chunk 2, 0. Command blocks are off on the server, so nothing here changes the world.
  const block = (id: string, x: number, z: number, ...states: string[]) => add(`block ${id}`, ...states.map(state => `setblock ${x} -58 ${z} minecraft:${state}`));
  const put = (id: string, x: number, z: number, slot: number, ...items: string[]) => add(`item ${id}`, ...items.map(one => `item replace block ${x} -58 ${z} container.${slot} with minecraft:${one}`));
  add("floor", "fill 32 -59 0 63 -59 15 minecraft:stone");
  block("log", 32, 0, "oak_log[axis=x]"); block("stairs", 33, 0, "oak_stairs[facing=west,half=top,waterlogged=true]"); block("default state", 34, 0, "oak_stairs"); block("grass", 35, 0, "grass", "short_grass");
  block("command", 36, 0, `command_block[facing=east]{Command:"say one",auto:1b,CustomName:${text('{"text":"CB"}')}}`);
  block("chain", 37, 0, 'chain_command_block[facing=east,conditional=true]{Command:"say two",auto:1b,TrackOutput:0b}'); block("repeating", 38, 0, 'repeating_command_block{Command:"say three"}');
  const lines = (...list: string[]) => `[${list.map(text).join(",")}]`;
  block("sign", 32, 2, `oak_sign[rotation=12]{front_text:{messages:${lines('{"text":"Pull"}', snbt ? '{text:"Click",click_event:{action:"run_command",command:"say hi"}}' : '{"text":"Click","clickEvent":{"action":"run_command","value":"say hi"}}', '{"text":""}', '{"text":"now"}')},color:"red",has_glowing_text:1b},back_text:{messages:${lines('{"text":"Back"}', '{"text":""}', '{"text":""}', '{"text":""}')}},is_waxed:1b}`);
  block("hanging sign", 33, 2, `oak_hanging_sign{front_text:{messages:${lines('{"text":"Hang"}', '{"text":""}', '{"text":""}', '{"text":""}')}}}`);
  block("chest", 34, 2, "chest"); block("large chest left", 36, 2, "chest[type=left]"); block("large chest right", 37, 2, "chest[type=right]");
  block("barrel loot", 38, 2, 'barrel{LootTable:"minecraft:chests/simple_dungeon",LootTableSeed:5L}');
  block("locked", 39, 2, components && dataVersion >= 4080 ? `hopper{lock:{items:"minecraft:stick"}}` : 'hopper{Lock:"k"}');
  block("named dispenser", 40, 2, `dispenser{CustomName:${text('{"text":"D"}')}}`); block("shulker", 41, 2, "red_shulker_box"); block("brewing", 42, 2, "brewing_stand"); block("furnace", 43, 2, "furnace");
  block("lectern", 32, 4, "lectern[has_book=true]{Page:1,Book:" + (components
    ? `{id:"minecraft:written_book",count:1,components:{"minecraft:written_book_content":{title:"T",author:"A",pages:[${text('{"text":"p1"}')},${text('{"text":"p2"}')}]}}}`
    : `{id:"minecraft:written_book",Count:1b,tag:{title:"T",author:"A",pages:['{"text":"p1"}','{"text":"p2"}']}}`) + "}");
  block("jukebox", 33, 4, `jukebox[has_record=true]{RecordItem:{id:"minecraft:music_disc_cat",${components ? "count:1" : "Count:1b"}}}`);
  block("spawner", 34, 4, 'spawner{SpawnData:{entity:{id:"minecraft:pig"}},Delay:200s}');
  block("pot", 35, 4, `decorated_pot{sherds:["minecraft:brick","minecraft:angler_pottery_sherd","minecraft:brick","minecraft:brick"]}`, "decorated_pot");
  block("pot by side", 36, 4, `decorated_pot{sherds:{left:{id:"minecraft:angler_pottery_sherd"}}}`);
  block("banner", 37, 4, dataVersion >= COMPONENTS ? 'white_banner{patterns:[{pattern:"minecraft:creeper",color:"red"}]}' : "white_banner{Patterns:[{Pattern:cre,Color:14}]}");
  // Without a player name: Java would ask Mojang for the profile and save what it got.
  block("head", 38, 4, dataVersion >= COMPONENTS ? 'player_head{profile:{id:[I;1,2,3,4],properties:[{name:"textures",value:"e30="}]}}' : 'player_head{SkullOwner:{Id:[I;1,2,3,4],Properties:{textures:[{Value:"e30="}]}}}');
  block("bookshelf", 39, 4, "chiseled_bookshelf"); block("campfire", 40, 4, "campfire"); block("beacon", 41, 4, "beacon"); block("note", 42, 4, "note_block[note=5,powered=true]");
  block("save block", 32, 6, 'structure_block[mode=save]{mode:"SAVE",name:"w:room",posX:0,posY:1,posZ:0,sizeX:2,sizeY:2,sizeZ:2,ignoreEntities:0b,author:"a"}');
  block("load block", 34, 6, 'structure_block[mode=load]{mode:"LOAD",name:"w:room",posX:1,posY:2,posZ:3,rotation:"CLOCKWISE_90",mirror:"LEFT_RIGHT",ignoreEntities:0b}');
  block("save power", 33, 6, "redstone_block");
  block("comparator", 36, 6, "comparator[mode=subtract]"); block("crafter", 37, 6, "crafter"); block("copper chest", 38, 6, "copper_chest"); block("shelf", 39, 6, "oak_shelf");
  block("button", 40, 6, "stone_button[face=floor,facing=east]"); block("suspicious", 41, 6, "suspicious_sand"); block("trial spawner", 42, 6, "trial_spawner"); block("vault", 43, 6, "vault");
  put("plain", 34, 2, 0, "stick 3");
  put("named", 34, 2, 1, item("iron_sword", `display:{Name:'{"text":"Key","color":"red"}',Lore:['{"text":"L1"}']},Damage:10,Unbreakable:1b,CustomModelData:3,HideFlags:1`,
    `custom_name=${text('{"text":"Key","color":"red"}')},lore=[${text('{"text":"L1"}')}],damage=10,unbreakable={},custom_model_data=${dataVersion >= 4189 ? "{floats:[3.0f]}" : "3"}`));
  put("data", 34, 2, 2, item("stick", "key:1b,o:{p:2}", "custom_data={key:1b,o:{p:2}}"));
  put("enchanted", 34, 2, 3, item("bow", 'Enchantments:[{id:"minecraft:power",lvl:2s}]', dataVersion >= 4325 ? 'enchantments={"minecraft:power":2}' : 'enchantments={levels:{"minecraft:power":2}}'));
  put("potion", 34, 2, 4, item("potion", 'Potion:"minecraft:swiftness"', 'potion_contents={potion:"minecraft:swiftness"}'));
  put("potion effects", 34, 2, 5, dataVersion < 3578 ? "potion{CustomPotionEffects:[{Id:1,Amplifier:1b,Duration:100}]}" : item("potion", 'custom_potion_effects:[{id:"minecraft:speed",amplifier:1b,duration:100}]', 'potion_contents={custom_effects:[{id:"minecraft:speed",amplifier:1b,duration:100}]}'));
  put("adventure", 34, 2, 6, item("iron_pickaxe", 'CanDestroy:["minecraft:stone"],CanPlaceOn:["minecraft:dirt"]', dataVersion >= 4325 ? 'can_break={blocks:"minecraft:stone"}' : 'can_break={predicates:[{blocks:"minecraft:stone"}]}'));
  const nested = components ? '{slot:0,item:{id:"minecraft:apple",count:2}}' : '{Slot:0b,id:"minecraft:apple",Count:2b}';
  put("nested", 34, 2, 7, item("shulker_box", `BlockEntityTag:{Items:[${nested}]}`, `container=[${nested}]`));
  put("bundle", 34, 2, 8, item("bundle", 'Items:[{id:"minecraft:apple",Count:2b}]', 'bundle_contents=[{id:"minecraft:apple",count:2}]'));
  put("leather", 34, 2, 9, item("leather_boots", "display:{color:255}", dataVersion >= 4325 ? "dyed_color=255" : "dyed_color={rgb:255}"));
  put("egg", 34, 2, 10, item("pig_spawn_egg", 'EntityTag:{id:"minecraft:pig",Tags:["e"]}', 'entity_data={id:"minecraft:pig",Tags:["e"]}'));
  put("firework", 34, 2, 11, item("firework_rocket", "Fireworks:{Flight:2b,Explosions:[{Type:1b,Colors:[I;255]}]}", 'fireworks={flight_duration:2,explosions:[{shape:"large_ball",colors:[I;255]}]}'));
  put("large", 36, 2, 0, "apple 5"); put("dispenser", 40, 2, 4, "arrow 9"); put("shulker", 41, 2, 13, "diamond 1"); put("brewing", 42, 2, 3, "nether_wart 1"); put("furnace", 43, 2, 1, "coal 2");
  put("bookshelf", 39, 4, 2, "book"); put("crafter", 37, 6, 4, "stone 2"); put("copper chest", 38, 6, 0, "stone 2"); put("shelf", 39, 6, 1, "stone 2"); put("pot", 35, 4, 0, "stone 2");

  // Entities.
  const summon = (id: string, x: number, z: number, type: string, nbt = "", y = -57) =>
    add(`entity ${id}`, `summon minecraft:${type} ${x}.5 ${y} ${z}.5 {Tags:["w","${id.replaceAll(" ", "_")}"],NoGravity:1b,NoAI:1b,Silent:1b,PersistenceRequired:1b${nbt && `,${nbt}`}}`);
  const name = (value: string) => `CustomName:${text(`{"text":"${value}"}`)}`;
  summon("pig", 32, 9, "pig", `${name("Pig")},CustomNameVisible:1b,Glowing:1b`); summon("zombie", 33, 9, "zombie", "IsBaby:1b,CanPickUpLoot:0b"); summon("stand", 34, 9, "armor_stand", "ShowArms:1b,Small:1b,Marker:1b,Invisible:1b,Pose:{Head:[10f,0f,0f]},DisabledSlots:4144959");
  summon("marker", 35, 9, "marker", 'data:{v:1,s:"x"}'); summon("interaction", 36, 9, "interaction", "width:2f,height:3f,response:1b");
  summon("block display", 37, 9, "block_display", `block_state:${dataVersion >= 5023 ? '{id:"minecraft:oak_log",properties:{axis:"x"}}' : '{Name:"minecraft:oak_log",Properties:{axis:"x"}}'},brightness:{sky:15,block:10},billboard:"center",transformation:{left_rotation:[0f,0f,0f,1f],right_rotation:[0f,0f,0f,1f],translation:[1f,0f,0f],scale:[2f,1f,1f]}`);
  summon("item display", 38, 9, "item_display", `item_display:"head",item:{id:"minecraft:diamond_sword",${components ? `count:1,components:{"minecraft:custom_model_data":${dataVersion >= 4189 ? "{floats:[3.0f]}" : "3"}}` : "Count:1b,tag:{CustomModelData:3}"}}`);
  summon("text display", 39, 9, "text_display", `text:${text('{"text":"Hello","color":"gold"}')},alignment:"left",background:1073741824,line_width:100,see_through:1b,shadow:1b`);
  add("wall", "fill 40 -57 12 47 -54 12 minecraft:stone");
  const held = components ? 'Item:{id:"minecraft:stick",count:1,components:{"minecraft:custom_data":{a:1b}}}' : 'Item:{id:"minecraft:stick",Count:1b,tag:{a:1b}}';
  const at = (id: string, x: number, type: string, nbt: string) => add(`entity ${id}`, `summon minecraft:${type} ${x} -56 11 {Tags:["w","${id.replaceAll(" ", "_")}"],${nbt}}`);
  at("frame", 40, "item_frame", `Facing:2b,ItemRotation:3b,Invisible:1b,Fixed:1b,${held}`); at("glow frame", 42, "glow_item_frame", `Facing:2b,${held}`); at("painting", 44, "painting", 'variant:"minecraft:kebab",facing:2b');
  add("entity leash fence", "setblock 46 -58 9 minecraft:oak_fence"); summon("leashed", 45, 9, "cow", dataVersion >= COMPONENTS ? "leash:[I;46,-58,9]" : "Leash:{X:46,Y:-58,Z:9}");
  summon("villager", 40, 9, "villager", 'VillagerData:{profession:"minecraft:farmer",level:3,type:"minecraft:desert"}'); summon("cat", 41, 9, "cat", 'variant:"minecraft:siamese",CollarColor:3b,Sitting:1b');
  summon("wolf", 42, 9, "wolf", "CollarColor:3b"); summon("horse", 43, 9, "horse", "Variant:3,Tame:1b"); summon("saddled pig", 44, 9, "pig", dataVersion >= 4325 ? 'equipment:{saddle:{id:"minecraft:saddle",count:1}}' : "Saddle:1b");
  summon("rabbit", 32, 13, "rabbit", "RabbitType:3"); summon("sheep", 33, 13, "sheep", "Color:5b,Sheared:1b"); summon("slime", 34, 13, "slime", "Size:2"); summon("shulker", 35, 13, "shulker", "Color:4b"); summon("parrot", 36, 13, "parrot", "Variant:2");
  summon("fox", 37, 13, "fox", 'Type:"snow"'); summon("frog", 38, 13, "frog", 'variant:"minecraft:warm"'); summon("axolotl", 39, 13, "axolotl", "Variant:2"); summon("goat", 40, 14, "goat", "HasLeftHorn:0b"); summon("panda", 41, 14, "panda", 'MainGene:"lazy"');
  summon("llama", 42, 14, "llama", "Variant:2,Strength:3"); summon("tropical fish", 43, 14, "tropical_fish", "Variant:65536"); summon("phantom", 44, 14, "phantom", dataVersion >= 4325 ? "size:3" : "Size:3"); summon("mooshroom", 45, 14, "mooshroom", 'Type:"brown"');
  summon("creeper", 46, 14, "creeper", "powered:1b"); summon("salmon", 47, 14, "salmon", 'type:"large"'); summon("bogged", 47, 10, "bogged", "sheared:1b"); summon("happy ghast", 40, 3, "happy_ghast", "", -40); summon("copper golem", 47, 9, "copper_golem", 'weather_state:"oxidized"');
  summon("mannequin", 47, 8, "mannequin", 'description:"d",immovable:1b'); summon("chicken", 46, 8, "chicken", 'variant:"minecraft:cold"');
  add("entity boat", 'summon minecraft:boat 33.5 -57 11.5 {Tags:["w","boat"],NoGravity:1b,Type:"spruce"}', 'summon minecraft:spruce_boat 33.5 -57 11.5 {Tags:["w","boat"],NoGravity:1b}');
  add("entity chest minecart", 'summon minecraft:chest_minecart 35.5 -57 11.5 {Tags:["w","cart"],NoGravity:1b,LootTable:"minecraft:chests/simple_dungeon"}');
  add("entity command minecart", 'summon minecraft:command_block_minecart 37.5 -57 11.5 {Tags:["w","command_cart"],NoGravity:1b,Command:"say cart"}');
  add("entity item", `summon minecraft:item 38.5 -57 11.5 {Tags:["w","item"],NoGravity:1b,Age:-32768s,PickupDelay:32767s,${held}}`);
  add("entity falling block", `summon minecraft:falling_block 33.5 -57 14.5 {Tags:["w","falling"],NoGravity:1b,Time:-100000,BlockState:${dataVersion >= 5023 ? '"minecraft:sand"' : '{Name:"minecraft:sand"}'},DropItem:0b}`);
  add("entity cloud", `summon minecraft:area_effect_cloud 38.5 -50 14.5 {Tags:["w","cloud"],Duration:1000000,Radius:2f}`);
  add("entity rider", `summon minecraft:block_display 45.5 -57 4.5 {Tags:["w","carrier"],Passengers:[{id:"minecraft:villager",Tags:["w","rider"],NoAI:1b,Silent:1b}]}`);
  const equip = (tag: string, slot: string, ...items: string[]) => add(`equipment ${tag} ${slot}`, ...items.map(one => `item replace entity @e[tag=${tag},limit=1] ${slot} with minecraft:${one}`));
  for (const tag of ["zombie", "stand"]) { equip(tag, "armor.head", item("stone", "a:1b", "custom_data={a:1b}")); equip(tag, "armor.chest", item("iron_chestplate", "Damage:5", "damage=5")); equip(tag, "weapon.mainhand", "iron_sword"); equip(tag, "weapon.offhand", "shield"); }
  add("saddle", "item replace entity @e[tag=horse,limit=1] horse.saddle with minecraft:saddle", "item replace entity @e[tag=horse,limit=1] saddle with minecraft:saddle");
  add("horse armor", "item replace entity @e[tag=horse,limit=1] horse.armor with minecraft:iron_horse_armor", "item replace entity @e[tag=horse,limit=1] armor.body with minecraft:iron_horse_armor");
  add("effect", "effect give @e[tag=pig,limit=1] minecraft:speed infinite 1");
  add("attribute", "attribute @e[tag=zombie,limit=1] minecraft:generic.max_health base set 40", "attribute @e[tag=zombie,limit=1] minecraft:max_health base set 40");
  add("scale", "attribute @e[tag=sheep,limit=1] minecraft:generic.scale base set 2", "attribute @e[tag=sheep,limit=1] minecraft:scale base set 2");
  add("entity score", "scoreboard players set @e[tag=marker] kept 5"); add("entity team", "team join red @e[tag=pig]");
  add("nether entity", 'execute in minecraft:the_nether run summon minecraft:marker 2 200 2 {Tags:["w","nether"]}'); add("end entity", 'execute in minecraft:the_end run summon minecraft:marker 100.5 200 2 {Tags:["w","end"]}');
  // Pressed when saved: the scheduled ticks are in the chunk.
  add("plate", "setblock 50 -58 3 minecraft:stone_pressure_plate"); add("plate oak", "setblock 52 -58 3 minecraft:oak_pressure_plate"); add("rail", "setblock 54 -58 3 minecraft:detector_rail");
  for (const x of [50, 52]) add(`stander ${x}`, `summon minecraft:armor_stand ${x}.5 -58 3.5 {Tags:["w","stander${x}"]}`);
  add("rail cart", 'summon minecraft:minecart 54.5 -58 3.5 {Tags:["w","rail_cart"]}');
  return steps;
}
