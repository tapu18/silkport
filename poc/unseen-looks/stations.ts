// What the world for the real client shows, by number: the commands that build it in Java, what Bedrock should have there, and
// what the owner is asked (#2104). A new look gets a new number here.

/** The level on which the player stands, the wall behind everything, and the blocks along it. */
export const FLOOR = -60, WALL = 1, LENGTH = 192, DEPTH = 16;
export const AREA: [number, number, number, number] = [0, 0, LENGTH - 1, DEPTH - 1];
export const SPAWN = [9, FLOOR, 13] as const;
export const NAME = "Silkport 見た目の確認 (#2104)";

type Point = [x: number, y: number, z: number];
export interface Station {
  number: number;
  /** What the owner reads: what it is, what Java shows, and the questions. */
  what: string; see: string; ask: string;
  /** Java commands. `saved` runs before the world is saved, `made` in the first ticks of the handed-over world. */
  saved?: string[]; made?: string[];
  /** The function behind the button of the station. */
  press?: string[];
  /** The colored floor, and the block of the sign with the number. */
  floor: [from: Point, to: Point]; sign: Point; standing?: true;
  /** What is there on Bedrock: entities at their feet, frames and signs by block. */
  entities?: {type: string; at: Point; variant?: number; clothes?: number}[];
  frame?: {at: Point; item: string; map?: string; pressed?: string};
  text?: {at: Point; lines: string[]; pressed: string[]};
}

const colors = [["red", "赤"], ["orange", "橙"], ["yellow", "黄"], ["lime", "黄緑"], ["cyan", "青緑"], ["blue", "青"], ["purple", "紫"], ["magenta", "赤紫"], ["pink", "桃"], ["brown", "茶"], ["white", "白"]] as const;
/** The ones digit picks the color, so that neighbors differ. */
export const colorOf = ({number}: Station) => colors[number % 10]!;

const stack = (id: string, components = "") => `{id:"minecraft:${id}",count:1${components && `,components:{${components}}`}}`;
export const MAPS = {one: 1, two: 2} as const;
const map = (id: number) => stack("filled_map", `"minecraft:map_id":${id}`);

// ---- 1-9: villagers ----

const clothes = [["plains", "平原"], ["desert", "砂漠"], ["jungle", "ジャングル"], ["savanna", "サバンナ"], ["snow", "雪原"], ["swamp", "沼"], ["taiga", "タイガ"]] as const;
const order = clothes.map(([, name]) => name).join("・");
/** With Bedrock's `variant`. */
const jobs = [["nitwit", "ニート（緑の服）", 14], ["none", "無職（職業の飾りなし）", 0], ["farmer", "農民（麦わら帽子）", 1], ["librarian", "司書（本の帽子と眼鏡）", 5]] as const;
const routes = [["saved", "保存済み", 1], ["made", "`summon`", 19], ["made", "`text_display` の乗客として `summon`", 37]] as const;

const villagers: Station[] = routes.flatMap(([when, route, left], group) => (group < 2 ? jobs : jobs.slice(2, 3)).map(([job, name, variant], i): Station => {
  // The rows stand on steps, so that the front ones do not hide those behind.
  const row = group < 2 ? i : 3, y = FLOOR + 2 * (3 - row), z = 3 + 2 * row, number = group * 4 + i + 1;
  const places = clothes.map((_, n): Point => [left + 2 + 2 * n + 0.5, y, z + 0.5]);
  const commands = places.map((at, n) => {
    const nbt = `Tags:["n${number}"],NoAI:1b,Rotation:[0f,0f],VillagerData:{profession:"minecraft:${job}",type:"minecraft:${clothes[n]![0]}",level:1}`;
    return group < 2 ? `summon villager ${at.join(" ")} {${nbt}}` : `summon text_display ${at.join(" ")} {Passengers:[{id:"minecraft:villager",${nbt}}]}`;
  });
  return {number, what: `${name}の村人 7 人。${route}`, see: `左から ${order} の服`, [when]: commands,
    ask: "職業は合っているか。服が Java と違う村人はいるか（左から何人目か）", floor: [[left, y - 1, z - 1], [left + 15, y - 1, z]], sign: [left, y, z], standing: true,
    entities: places.map((at, n) => ({type: "minecraft:villager_v2", at, variant, clothes: n}))};
}));

// ---- 11-16: maps in frames, 21-23: fixed frames ----

const column = (x: number): Pick<Station, "floor" | "sign"> => ({floor: [[x, FLOOR - 1, 2], [x, FLOOR - 1, 12]], sign: [x, FLOOR + 3, 2]});
const frameAt = (x: number): Point => [x, FLOOR + 1, WALL + 1];
const hang = (x: number, number: number, item: string, more = "") => `summon item_frame ${frameAt(x).join(" ")} {Tags:["n${number}"],Facing:3b,Item:${item}${more}}`;
/** A function that goes back and forth between two states, from the first to the second. */
const toggle = (number: number, second: string, first: string) => [
  `scoreboard players add #${number} looks 1`, `execute if score #${number} looks matches 2.. run scoreboard players set #${number} looks 0`,
  `execute if score #${number} looks matches 1 run ${second}`, `execute if score #${number} looks matches 0 run ${first}`];
const one = "白地に赤い「1」の絵", two = "黄色の地に青い「2」の絵", swap = "ボタンを押すたびに、絵が 1 と 2 で替わるか。前の絵が残ったり、消えたりしないか";
const takeOut = "「サバイバル」のボタンを押してから額縁を殴り、落ちた地図を拾って手に持つ。手の地図に 1 の絵が出るか";
const mapFrame = (number: number, x: number, text: Pick<Station, "what" | "see" | "ask" | "saved" | "made" | "press">): Station =>
  ({number, ...column(x), frame: {at: frameAt(x), item: "minecraft:filled_map", map: String(MAPS.one), ...(text.press && {pressed: String(MAPS.two)})}, ...text});
const target = (number: number) => `@e[type=item_frame,tag=n${number},limit=1]`;
const maps: Station[] = [
  mapFrame(11, 56, {what: "額縁の地図。保存済み（対照）", see: one, ask: "1 の絵が見えるか", saved: [hang(56, 11, map(1))]}),
  mapFrame(12, 60, {what: "額縁の地図。`summon`", see: one, ask: "11 と同じ絵が見えるか", made: [hang(60, 12, map(1))]}),
  mapFrame(13, 64, {what: "保存済みの額縁の地図を `data modify` で替える", see: `${one}。押すと${two}`, ask: swap, saved: [hang(64, 13, map(1))],
    press: toggle(13, `data modify entity ${target(13)} Item set value ${map(2)}`, `data modify entity ${target(13)} Item set value ${map(1)}`)}),
  mapFrame(14, 68, {what: "`summon` した額縁の地図を `item replace` で替える", see: `${one}。押すと${two}`, ask: swap, made: [hang(68, 14, map(1))],
    press: toggle(14, `item replace entity ${target(14)} container.0 with filled_map[map_id=2]`, `item replace entity ${target(14)} container.0 with filled_map[map_id=1]`)}),
  mapFrame(15, 72, {what: "取り出す地図。保存済みの額縁（対照）", see: one, ask: takeOut, saved: [hang(72, 15, map(1))]}),
  mapFrame(16, 76, {what: "取り出す地図。`summon` した額縁", see: one, ask: takeOut, made: [hang(76, 16, map(1))]}),
];

const both = "サバイバルとアドベンチャー（手前のボタンで切り替える）の両方で";
const fixedFrame = (number: number, x: number, text: Pick<Station, "what" | "see" | "ask">, more = ""): Station =>
  ({number, ...column(x), saved: [hang(x, number, stack("diamond_sword"), more)], frame: {at: frameAt(x), item: "minecraft:diamond_sword"}, ...text});
const frames: Station[] = [
  fixedFrame(21, 88, {what: "`Fixed` の額縁。**使う**", see: "剣が回らない。音もしない", ask: `${both}、何も持たずに右クリックする。剣が回るか。一瞬でも動くか。音がするか`}, ",Fixed:1b"),
  fixedFrame(22, 92, {what: "`Fixed` の額縁。**殴る**", see: "剣が落ちない。消えない。音もしない", ask: `${both}、左クリックで 1 回殴る。剣が一瞬消えるか。落ちた剣が一瞬見えるか。音がするか`}, ",Fixed:1b"),
  fixedFrame(23, 96, {what: "対照：`Fixed` のない額縁", see: "使うと剣が回り、殴ると剣が落ちる", ask: "サバイバルで、使ってから殴る。剣が回り、落ちるか（21・22 と比べるためのもの）"}),
];

// ---- 31-41: boats ----

/** In the order of Bedrock's `Variant`. */
const woods = [["oak", "オーク"], ["spruce", "トウヒ"], ["birch", "シラカバ"], ["jungle", "ジャングル"], ["acacia", "アカシア"], ["dark_oak", "ダークオーク"], ["mangrove", "マングローブ"], ["bamboo", "竹"], ["cherry", "サクラ"], ["pale_oak", "ペールオーク"], ["poplar", "ポプラ"]] as const;
const boats = woods.map(([wood, name], variant): Station => {
  const x = 102 + 3 * variant, [plain, chest] = wood === "bamboo" ? ["bamboo_raft", "bamboo_chest_raft"] : [`${wood}_boat`, `${wood}_chest_boat`], kind = wood === "bamboo" ? "イカダ" : "ボート";
  const at = (z: number): Point => [x + 0.5, FLOOR, z + 0.5];
  return {number: 31 + variant, ...column(x), what: `${name}の${kind}（手前）と、チェスト付き（奥）。\`summon\``, see: `${name}の色の${kind}。奥にはチェストが載っている`, ask: "木の色が Java と同じか。奥のチェストが見えるか",
    made: [`summon ${plain} ${at(9).join(" ")}`, `summon ${chest} ${at(5).join(" ")}`],
    entities: [{type: "minecraft:boat", at: at(9), variant}, {type: "minecraft:chest_boat", at: at(5), variant}]};
});

// ---- 51-53: signs ----

const sign = (number: number, x: number, lines: string[], pressed: string[], press: string[], text: Pick<Station, "what" | "see" | "ask">, more = ""): Station => {
  const at = frameAt(x);
  return {number, ...column(x), ...text, press, text: {at, lines, pressed},
    saved: [`setblock ${at.join(" ")} oak_wall_sign[facing=south]{is_waxed:1b,${more}front_text:{messages:${JSON.stringify(lines)}}}`]};
};
const block = (x: number) => `block ${frameAt(x).join(" ")}`;
const before = ["書き換える前", "2 行目", "3 行目", "4 行目"], after = ["書き換えた後", "あいうえお", "ABC 123", "最後の行"];
const signs: Station[] = [
  sign(51, 138, before, after, toggle(51, `data modify ${block(138)} front_text.messages set value ${JSON.stringify(after)}`, `data modify ${block(138)} front_text.messages set value ${JSON.stringify(before)}`),
    {what: "看板の 4 行を `data modify` で替える", see: `押すと「${after.join("／")}」。もう一度押すと戻る`, ask: "押すたびに 4 行とも替わるか。文字のずれや欠けはないか"}),
  sign(52, 142, ["黒い文字", "", "", ""], ["赤い文字", "", "", ""], toggle(52, `data merge ${block(142)} {front_text:{color:"red",messages:["赤い文字","","",""]}}`, `data merge ${block(142)} {front_text:{color:"black",messages:["黒い文字","","",""]}}`),
    {what: "看板の文字の色を `data merge` で替える", see: "黒い「黒い文字」。押すと、赤い「赤い文字」", ask: "赤が Java と同じ色か。もう一度押すと黒に戻るか"}),
  sign(53, 146, ["押した回数", "0", "", ""], ["押した回数", "1", "", ""], ["scoreboard players add #53 looks 1", `data modify ${block(146)} front_text.messages[1] set value {score:{name:"#53",objective:"looks"}}`],
    {what: "看板の 1 行だけを、スコアの値で替える", see: "2 行目の数字が、押すたびに 1 増える", ask: "数字が増えるか。1 行目は残るか"}, "allow_op_features:1b,"),
];

// ---- 61-65: NoAI ----

const still = "サバイバルで 2 ブロックまで近づき、5 秒ほど見る。震える・ずれる・向きが変わるなどの動きがあるか。";
const stalls = ([
  ["zombie", "ゾンビ", 0, "", `${still}殴る動作や声が出るか`],
  ["skeleton", "スケルトン", 0, "", `${still}弓を引く動作、矢、矢の音が出るか`],
  ["slime", "スライム", 0, "", `${still}（大きさは Java と違ってよい。）跳ねる動作や音が出るか`],
  ["shulker", "宙のシュルカー（#2084）", 2, "", "離れて 5 秒、近づいて 5 秒見る。宙の同じ場所に見えるか。消えたり、ほかの場所に現れたりするか。弾が見えるか"],
  ["villager", "取引できる村人（農民）", 0, 'VillagerData:{profession:"minecraft:farmer",type:"minecraft:plains",level:1},', "右クリックする。取引の画面が開いたままか（すぐ閉じないか）。横のたるの品物で取引できるか"],
] as const).map(([type, name, up, nbt, ask], i): Station => {
  const x = 152 + 5 * i, at: Point = [x + 0.5, FLOOR + up, 5.5];
  return {number: 61 + i, ...column(x), what: `\`NoAI\` で止めた${name}。\`summon\``, see: up ? "宙に浮いたまま動かない" : "立ったまま動かない", ask,
    saved: [`fill ${x - 2} ${FLOOR} 2 ${x - 2} ${FLOOR + 4} 8 smooth_stone`, ...(type === "villager" ? [
      `setblock ${x + 1} ${FLOOR} 4 barrel[facing=up]{Items:[${["emerald", "wheat", "potato", "carrot", "beetroot"].map((id, slot) => `{Slot:${slot}b,id:"minecraft:${id}",count:64}`)}]}`] : [])],
    made: [`summon ${type} ${at.join(" ")} {Tags:["n${61 + i}"],NoAI:1b,PersistenceRequired:1b,Rotation:[0f,0f],${nbt.replace(/,$/, "")}}`.replace(/,}$/, "}")],
    entities: [{type: type === "villager" ? "minecraft:villager_v2" : `minecraft:${type}`, at}]};
});

// ---- 71-72: what an armor stand wears ----

const stands = ([["保存済み", "saved", 180], ["`summon`", "made", 185]] as const).map(([route, when, x], i): Station => {
  const number = 71 + i, at: Point = [x + 0.5, FLOOR, 6.5];
  return {number, ...column(x), what: `「目印の兜」（損傷 100 のダイヤの兜）を着けた防具立て。${route}`,
    see: "（1）（2）手に取った兜の名前が「目印の兜」で、耐久のバーが減っている。（3）手元に「目印の兜」が来る。次に取った兜は名前がなく、傷んでもいない。（4）「目印の兜」が、耐久の減ったまま落ちる",
    ask: "（1）素手で兜を右クリックして取る。名前と損傷が残っているか。（2）その兜を防具立てに戻し、もう一度取る。名前と損傷が残っているか。"
      + "（3）「目印の兜」を戻し、壁のボタンで名前のない兜を受け取る。それを持って右クリックし、交換する。手元に「目印の兜」が来るか。続けて素手で取った兜に、名前が付いていないか。"
      + "（4）「目印の兜」を戻し、続けて殴って防具立てを壊す。落ちた兜に名前と損傷が残っているか",
    [when]: [`summon armor_stand ${at.join(" ")} {Tags:["n${number}"],Rotation:[0f,0f],equipment:{head:${stack("diamond_helmet", `"minecraft:custom_name":"目印の兜","minecraft:damage":100,"minecraft:custom_data":{mark:1b}`)}}}`],
    press: ["give @p diamond_helmet"], entities: [{type: "minecraft:armor_stand", at}]};
});

export const stations: Station[] = [...villagers, ...maps, ...frames, ...boats, ...signs, ...stalls, ...stands];
/** For the test: adds 1 to the score of each armor stand on which the runtime still knows the name, the damage, and the custom data of the helmet. */
export const WORN = {function: "looks:check_worn", score: (number: number) => `#worn_${number}`} as const;

// ---- The Java world ----

const functionOf = (number: number) => `looks:press_${number}`;
const modes = [["survival", "サバイバル", 81], ["adventure", "アドベンチャー", 84], ["survival", "サバイバル", 177]] as const;
/** A button on the wall, and the command block behind the wall. */
const button = (x: number, command: string) => [`setblock ${x} ${FLOOR} ${WALL - 1} command_block{Command:${JSON.stringify(command)}}`, `setblock ${x} ${FLOOR} ${WALL + 1} stone_button[face=wall,facing=south]`];
/** What powers the command block of a button without a player. */
export const powerAt = ({floor: [[x]]}: Station): Point => [x, FLOOR + 1, WALL - 1];
const numberSign = ([x, y, z]: Point, standing: boolean, lines: string[]) =>
  `setblock ${x} ${y} ${z} ${standing ? "oak_sign[rotation=0]" : "oak_wall_sign[facing=south]"}{is_waxed:1b,front_text:{messages:${JSON.stringify([...lines, "", "", "", ""].slice(0, 4))}}}`;
const end = LENGTH - 1;

/** Every chunk, by its first block. */
export const chunks = Array.from({length: LENGTH / 16}, (_, chunk): Point => [chunk * 16, FLOOR, 0]);
/** Loads the chunks, and no others. */
export const load = ["forceload remove all", `forceload add ${AREA.join(" ")}`];
/** Run on a flat Java world when the chunks are loaded. */
export const build: string[] = [
  "scoreboard objectives add looks dummy",
  // Anything but 0 keeps `looks:tick` from making the rest before the world is saved.
  "scoreboard players set #made looks 1",
  "gamerule spawn_mobs false", "gamerule advance_time false", "gamerule advance_weather false", "gamerule mob_griefing false", "gamerule respawn_radius 0", "gamerule send_command_feedback false",
  "difficulty easy", "time set noon", "weather clear",
  `fill 0 ${FLOOR - 1} 0 ${end} ${FLOOR - 1} ${DEPTH - 1} smooth_stone`, `fill 0 ${FLOOR} ${WALL} ${end} ${FLOOR + 9} ${WALL} gray_concrete`,
  // Undead mobs burn under the open sky.
  `fill 149 ${FLOOR + 5} 2 ${end} ${FLOOR + 5} 8 smooth_stone`, ...stalls.map(({sign: [x]}) => `setblock ${x} ${FLOOR + 5} 4 glowstone`),
  // Each step starts under its row, so later rows must not cut into it.
  ...[1, 19].flatMap(left => [0, 1, 2].map(row => `fill ${left} ${FLOOR} ${2 + 2 * row} ${left + 15} ${FLOOR + 5 - 2 * row} ${3 + 2 * row} smooth_stone`)),
  ...stations.flatMap(station => {
    const [color, name] = colorOf(station), {floor: [from, to], sign, standing = false} = station;
    return [`fill ${from.join(" ")} ${to.join(" ")} ${color}_concrete`, numberSign(sign, standing, [`${station.number} 番`, `（${name}）`])];
  }),
  // The names of the clothes, in front of the lowest row.
  ...routes.flatMap(([, , left]) => clothes.map(([, name], n) => numberSign([left + 2 + 2 * n, FLOOR, 11], true, ["", name]))),
  ...modes.flatMap(([mode, name, x]) => [...button(x, `gamemode ${mode} @p`), numberSign([x, FLOOR + 1, WALL + 1], false, ["押すと", name])]),
  ...stations.flatMap(station => station.press ? button(station.floor[0][0], `function ${functionOf(station.number)}`) : []),
  ...stations.flatMap(({saved = []}) => saved),
  `setworldspawn ${SPAWN.join(" ")} 180 0`,
];

export const datapack = {
  functions: {
    // Made once, in the ticks after the world was opened for the first time, when all of it is loaded.
    "looks:tick": [`execute if score #made looks matches 0 ${chunks.map(at => `if loaded ${at.join(" ")} `).join("")}run function looks:make`],
    "looks:make": ["scoreboard players set #made looks 1", ...stations.flatMap(({made = []}) => made)],
    // The test starts it from a command callback, in which native calls are restricted, so the reading waits for the next tick.
    [WORN.function]: ["schedule function looks:worn 1t"],
    "looks:worn": stands.map(({number}) => `execute if entity @e[type=armor_stand,tag=n${number},predicate=looks:marked] run scoreboard players add ${WORN.score(number)} looks 1`),
    ...Object.fromEntries(stations.flatMap(({number, press}) => press ? [[functionOf(number), press]] : [])),
  },
  predicates: {"looks:marked": {type: "minecraft:entity_properties", entity: "this", predicate: {"minecraft:equipment": {head: {items: "minecraft:diamond_helmet",
    components: {"minecraft:custom_name": "目印の兜"}, predicates: {"minecraft:damage": {damage: 100}, "minecraft:custom_data": "{mark:1b}"}}}}}},
  functionTags: {"minecraft:tick": {values: ["looks:tick"]}},
};

// ---- The maps and the questions ----

const WHITE = 8 * 4 + 2, RED = 4 * 4 + 2, YELLOW = 18 * 4 + 2, BLUE = 12 * 4 + 2;
const digits = {
  one: ["..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###."],
  two: [".###.", "#...#", "....#", "...#.", "..#..", ".#...", "#####"],
};
/** 128 x 128 colors of a map: a digit, which also tells when the picture is turned or mirrored. */
export function mapColors(name: keyof typeof MAPS): Int8Array {
  const [back, ink] = name === "one" ? [WHITE, RED] : [YELLOW, BLUE], rows = digits[name], size = 16;
  return Int8Array.from({length: 128 * 128}, (_, i) => rows[Math.floor((i >> 7) / size - 0.5)]?.[Math.floor((i % 128) / size - 1.5)] === "#" ? ink : back);
}

/** The sheet that the owner reads and fills in. */
export function questions(files: string): string {
  const table = (title: string, group: Station[], note = "") => [`### ${title}`, "", ...(note ? [note, ""] : []), "| 番号（色） | 中身 | 見えるはずのもの | 問い | 答え |", "| --- | --- | --- | --- | --- |",
    ...group.map(station => `| ${station.number}（${colorOf(station)[1]}） | ${station.what} | ${station.see} | ${station.ask} |  |`), ""];
  return [
    "# 見た目の確認", "", files, "",
    "## 見る順番", "",
    "1. 統合版で `.mcworld` を開く。北の壁に沿って、左から番号順に並んでいる。番号は看板と床の色で示す。右へ進む",
    "2. 最初に開いたときだけ、数秒遅れて `summon` の区画が現れる",
    "3. Java 版と比べたいときは、ZIP を展開したフォルダを `.minecraft/saves/` に置いて開く。番号と場所は同じ",
    "4. 番号ごとに、答えを一言で書く。おかしくなければ「問題なし」だけでよい。遊んだ機器、操作（マウス・タッチ・コントローラー）、統合版のバージョンも書く", "",
    "はじめはアドベンチャーモード。16 番と 21 番の間に、サバイバルとアドベンチャーを切り替えるボタンがある。71 番の左にも、サバイバルにするボタンがある。", "",
    "## 答える表", "",
    ...table("1〜9 番：村人の職業と服装（#2100）", villagers, `どの列も、左から ${order}。`),
    ...table("11〜16 番：額縁の地図（#2087）", maps), ...table("21〜23 番：固定した額縁（#1848）", frames), ...table("31〜41 番：ボート・イカダ（#879）", boats),
    ...table("51〜53 番：書き換える看板（#1141）", signs, "看板の下のボタンを押す。"), ...table("61〜65 番：`NoAI` で止めたモブ（#1306・#2041・#2084）", stalls),
    ...table("71〜72 番：防具立ての装備を取る（#2192）", stands, "71 番の左の「サバイバル」のボタンを押してから、（1）〜（4）を順に行う。答えにも（1）〜（4）を付ける。"),
    "### 最後に", "", "| 番号 | 問い | 答え |", "| --- | --- | --- |",
    "| 1〜9、12、31〜41 | ワールドを閉じて開き直す。服・絵・木の種類が変わったもの、増えたもの、消えたものはあるか |  |", "",
  ].join("\n");
}
