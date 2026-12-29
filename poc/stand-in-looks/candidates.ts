// The stand-ins to compare on a real client (#1901): what each number is, and where it stands.
// The definitions are copies of the product's at 1b3c77dd, so that a number keeps its meaning when the product changes.

export interface Candidate {
  number: number;
  kind: "interaction" | "text_display";
  /** What the entity runs as. Absent = no `runtime_identifier` */
  runtime?: string;
  /** Text displays only: the hit box 1000 blocks below, added in #1816 together with `snowball` */
  farHitBox?: boolean;
  /** Text displays only: `minecraft:nameable` with `always_show` */
  alwaysShow?: boolean;
  /** A client definition in the resource pack that draws nothing */
  emptyClient?: boolean;
  /** Text displays stand 0.001 in front of the wall, as menus of maps have them. This one stands a block away from it. */
  open?: boolean;
  /** Nothing stands here: shows that the glass can be placed at all */
  nothing?: boolean;
  /** The concrete behind it and on the floor in front of it */
  color: string;
  note: string;
}

const snowball = "minecraft:snowball", bullet = "minecraft:shulker_bullet";
export const candidates: readonly Candidate[] = [
  {number: 1, kind: "interaction", runtime: bullet, color: "red", note: "今の定義（`shulker_bullet`）"},
  {number: 2, kind: "interaction", color: "orange", note: "`runtime_identifier` なし"},
  {number: 3, kind: "interaction", runtime: "minecraft:llama_spit", color: "yellow", note: "`llama_spit`"},
  {number: 4, kind: "interaction", runtime: "minecraft:balloon", color: "lime", note: "`balloon`"},
  {number: 5, kind: "interaction", runtime: bullet, emptyClient: true, color: "cyan", note: "`shulker_bullet` ＋ 空のクライアント定義"},
  {number: 6, kind: "interaction", nothing: true, color: "blue", note: "対照：何も置いていない"},
  {number: 11, kind: "text_display", runtime: snowball, farHitBox: true, color: "red", note: "今の定義（`snowball`、当たり判定は 1000 下）"},
  {number: 12, kind: "text_display", farHitBox: true, color: "orange", note: "`runtime_identifier` なし、当たり判定は 1000 下"},
  {number: 13, kind: "text_display", runtime: snowball, farHitBox: true, alwaysShow: true, color: "yellow", note: "11 ＋ `always_show`"},
  {number: 14, kind: "text_display", farHitBox: true, alwaysShow: true, color: "lime", note: "12 ＋ `always_show`"},
  {number: 15, kind: "text_display", runtime: snowball, farHitBox: true, emptyClient: true, color: "cyan", note: "11 ＋ 空のクライアント定義"},
  {number: 16, kind: "text_display", farHitBox: true, emptyClient: true, color: "blue", note: "12 ＋ 空のクライアント定義"},
  {number: 17, kind: "text_display", runtime: snowball, farHitBox: true, alwaysShow: true, emptyClient: true, color: "purple", note: "11 ＋ `always_show` ＋ 空のクライアント定義"},
  {number: 18, kind: "text_display", color: "magenta", note: "対照：#1816 より前の定義（どちらもなし）"},
  {number: 19, kind: "text_display", runtime: snowball, color: "pink", note: "対照：`snowball`、当たり判定は元のまま"},
  {number: 20, kind: "text_display", open: true, color: "brown", note: "対照：18 を壁から 1 ブロック離したもの"},
];

export const colorNames: Record<string, string> = {red: "赤", orange: "橙", yellow: "黄", lime: "黄緑", cyan: "青緑", blue: "青", purple: "紫", magenta: "赤紫", pink: "桃", brown: "茶"};

/** The first free height of the flat world. The wall is at z = 0, and everything stands south of it. */
export const FLOOR = -60;
export const NEAR = 2, FAR = 10;
export const AREA: [number, number, number, number] = [0, 0, 79, 31];
export const SPAWN = {x: 14.5, y: FLOOR, z: 9.5};

export const column = ({number}: Candidate): number => number < 10 ? number * 4 : 36 + (number - 11) * 4;
/** The block in front of the colored block of the wall */
export const cell = (candidate: Candidate) => ({x: column(candidate), y: FLOOR + 1, z: 1});
/** An interaction fills the cell. A text is where the middle of the colored block is, so that aiming there aims at it. */
export function position(candidate: Candidate) {
  const {x, y, z} = cell(candidate);
  return candidate.kind === "interaction" ? {x: x + 0.5, y, z: z + 0.5} : {x: x + 0.5, y: y + 0.5, z: candidate.open ? z + 1 : z + 0.001};
}
export const typeId = ({number}: Candidate) => `poc_looks:candidate_${number}`;
export const text = ({number}: Candidate) => `文字 ${number}`;

export function definition(candidate: Candidate) {
  const {kind, runtime, farHitBox, alwaysShow} = candidate;
  const description = {identifier: typeId(candidate), ...(runtime && {runtime_identifier: runtime}), is_spawnable: false, is_summonable: true};
  const common = {"minecraft:physics": {has_gravity: false, has_collision: false}, "minecraft:persistent": {}, "minecraft:knockback_resistance": {value: 1},
    "minecraft:damage_sensor": {triggers: [{cause: "all", deals_damage: false}]}};
  return {format_version: "1.21.0", "minecraft:entity": kind === "interaction" ? {
    description, events: {"je2be:clicked": {}},
    components: {...common, "minecraft:collision_box": {width: 1, height: 1}, "minecraft:custom_hit_test": {hitboxes: [{width: 1, height: 1, pivot: [0, 0.5, 0]}]},
      "minecraft:health": {value: 20, max: 20}, "minecraft:interact": {interactions: [{on_interact: {event: "je2be:clicked"}, swing: false}]}},
  } : {
    description,
    components: {...common, "minecraft:collision_box": {width: 0, height: 0},
      ...(farHitBox && {"minecraft:custom_hit_test": {hitboxes: [{width: 0, height: 0, pivot: [0, -1000, 0]}]}}),
      ...(alwaysShow && {"minecraft:nameable": {always_show: true, allow_name_tag_renaming: false}}),
      "minecraft:rideable": {seat_count: 1, family_types: ["mob", "inanimate", "goat", "panda", "piglin"], seats: {position: [0, 0, 0]}}},
  }};
}

const nothing = "geometry.poc_looks.empty", controller = "controller.render.poc_looks.empty";
/** The files of the resource pack. The product draws a display without a model in the same way. */
export function clientFiles(): Record<string, unknown> {
  return {
    "models/entity/empty.geo.json": {format_version: "1.12.0", "minecraft:geometry": [{
      description: {identifier: nothing, texture_width: 16, texture_height: 16, visible_bounds_width: 2, visible_bounds_height: 2, visible_bounds_offset: [0, 0, 0]},
      bones: [{name: "root", pivot: [0, 0, 0]}],
    }]},
    "render_controllers/empty.json": {format_version: "1.8.0", render_controllers: {[controller]: {geometry: "Geometry.default", materials: [{"*": "Material.default"}], textures: ["Texture.default"]}}},
    ...Object.fromEntries(candidates.filter(({emptyClient}) => emptyClient).map(candidate => [`entity/candidate_${candidate.number}.entity.json`, {
      format_version: "1.10.0", "minecraft:client_entity": {description: {identifier: typeId(candidate), materials: {default: "entity_alphatest"},
        textures: {default: "textures/blocks/stone"}, geometry: {default: nothing}, render_controllers: [controller]}},
    }])),
  };
}

/** The table that the owner fills in. */
export function answerTable(): string {
  const place = (candidate: Candidate) => `| ${candidate.number}（${colorNames[candidate.color]}） | ${candidate.note} |`;
  const rows = (kind: Candidate["kind"], blanks: number) => candidates.filter(one => one.kind === kind).map(one => place(one) + "  |".repeat(blanks));
  return [
    "| 番号（色） | 中身 | 余計な物が見えるか（白い塊・粒子など） | 素手で押せたか | 色ガラスで押せたか | 色ガラスが置かれたか |",
    "| --- | --- | --- | --- | --- | --- |", ...rows("interaction", 4), "",
    "| 番号（色） | 中身 | 近く・照準を合わせる | 近く・照準を外す | 遠く・照準を合わせる | 遠く・照準を外す | 余計な物が見えるか |",
    "| --- | --- | --- | --- | --- | --- | --- |", ...rows("text_display", 5), "",
  ].join("\n");
}
