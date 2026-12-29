import { AREA, candidates, cell, colorNames, column, FAR, FLOOR, NEAR, position, SPAWN, text, typeId } from "./candidates.ts";

const data = {
  floor: FLOOR, spawn: SPAWN, lines: [NEAR, FAR], width: AREA[2],
  stations: candidates.map(one => ({number: one.number, color: one.color, colorName: colorNames[one.color], x: column(one), cell: cell(one),
    ...(!one.nothing && {type: typeId(one), at: position(one)}), ...(one.kind === "text_display" && {text: text(one)})})),
};

/** The script of the world. `scriptevent poc_looks:build` builds it once, before it is handed over. Stable API only. */
export const sceneScript = `
import {system, world, BlockPermutation, GameMode, ItemStack} from "@minecraft/server";
const data = ${JSON.stringify(data)};
const {floor, stations} = data, glass = "minecraft:red_stained_glass";
const log = value => console.log("LOOKS " + JSON.stringify(value));
const tell = (player, message) => player.sendMessage(message);
const overworld = () => world.getDimension("overworld");
const find = ({type, at}) => overworld().getEntities({type, location: at, maxDistance: 2});
const spawn = station => { const entity = overworld().spawnEntity(station.type, station.at, {initialPersistence: true}); if (station.text) entity.nameTag = station.text; };

function sign(x, y, message) {
  const block = overworld().getBlock({x, y, z: 1});
  block.setPermutation(BlockPermutation.resolve("minecraft:wall_sign", {facing_direction: 3}));
  const component = block.getComponent("minecraft:sign");
  component.setText(message);
  component.setWaxed(true);
}
function build() {
  const dimension = overworld(), run = command => dimension.runCommand(command);
  for (const command of ["gamerule dodaylightcycle false", "gamerule doweathercycle false", "gamerule domobspawning false", "gamerule showtags true", "time set noon", "weather clear"]) run(command);
  run("fill 0 " + (floor - 1) + " 0 " + data.width + " " + (floor - 1) + " 14 smooth_stone");
  run("fill 0 " + floor + " 0 " + data.width + " " + (floor + 4) + " 0 gray_concrete");
  for (const station of stations) {
    const {x, number, color, colorName} = station;
    run("setblock " + x + " " + (floor + 1) + " 0 " + color + "_concrete");
    run("fill " + x + " " + (floor - 1) + " 1 " + x + " " + (floor - 1) + " 12 " + color + "_concrete");
    // The player stands in the middle of the black block, whose center is this far from the wall.
    for (const line of data.lines) run("setblock " + x + " " + (floor - 1) + " " + (line + 1) + " black_concrete");
    sign(x, floor + 3, number + " 番\\n（" + colorName + "）");
    if (station.type) spawn(station);
  }
  sign(1, floor + 2, "1〜6 番\\n右クリックで\\n押す");
  sign(33, floor + 2, "11〜20 番\\n文字が見えるか\\n見る");
  world.setDefaultSpawnLocation({x: Math.floor(data.spawn.x), y: data.spawn.y, z: Math.floor(data.spawn.z)});
}
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id === "poc_looks:build") {
    try { build(); log({built: true}); } catch (error) { log({built: false, error: String(error)}); }
  }
  if (id === "poc_looks:report") log({report: stations.map(station => ({number: station.number, found: station.type ? find(station).map(({location: {x, y, z}, nameTag}) => ({at: [x, y, z].map(n => Number(n.toFixed(3))), nameTag})) : [],
    sign: overworld().getBlock({x: station.x, y: floor + 3, z: 1})?.getComponent("minecraft:sign")?.getText()}))});
});

world.afterEvents.playerSpawn.subscribe(({player, initialSpawn}) => {
  player.setGameMode(GameMode.Adventure);
  if (!initialSpawn) return;
  player.teleport(data.spawn, {rotation: {x: 0, y: 180}});
  tell(player, "見比べ用のワールドです。1〜6 番は素手と色ガラスで右クリック、11〜20 番は文字が見えるかを見てください。黒い床が、近く（${NEAR} ブロック）と遠く（${FAR} ブロック）の立ち位置です。");
});

const held = item => !item ? "素手" : item.typeId === glass ? "色ガラス" : item.typeId;
const stationOf = entity => stations.find(({type}) => type === entity.typeId);
// The definition's event and playerInteractWithEntity, which the product listens to, tell of the same click. A simulated player
// raises only the first (#490), and a real one should raise both, so say it when the product would not have learned of the click.
const clicks = new Map();
function clicked(entity, signal, player, item) {
  const station = stationOf(entity);
  if (!station || !player) return;
  let click = clicks.get(station);
  if (!click) {
    clicks.set(station, click = {player, hand: held(item), signals: new Set()});
    system.runTimeout(() => {
      clicks.delete(station);
      const complete = click.signals.has("player");
      if (click.player.isValid) tell(click.player, (complete ? "§a" : "§e") + station.number + " 番を押せた（" + click.hand + "）" + (complete ? "" : "※製品には届かない押し方"));
      log({pressed: station.number, held: click.hand, signals: [...click.signals].sort()});
    }, 3);
  }
  click.signals.add(signal);
}
world.afterEvents.playerInteractWithEntity.subscribe(({player, target, beforeItemStack}) => clicked(target, "player", player, beforeItemStack));
world.afterEvents.dataDrivenEntityTrigger.subscribe(({entity, eventId}) => {
  if (eventId !== "je2be:clicked") return;
  const [player] = entity.dimension.getPlayers({location: entity.location, closest: 1});
  clicked(entity, "definition", player, player?.getComponent("minecraft:inventory")?.container.getItem(player.selectedSlotIndex));
});
world.afterEvents.entityHitEntity.subscribe(({damagingEntity, hitEntity}) => {
  const station = stationOf(hitEntity);
  if (station && damagingEntity.typeId === "minecraft:player") tell(damagingEntity, "§7" + station.number + " 番を叩いた（左クリック）");
});
world.afterEvents.playerPlaceBlock.subscribe(({player, block}) => {
  const {x, y, z} = block.location, station = stations.find(({cell}) => cell.x === x && cell.y === y && cell.z === z);
  tell(player, "§b" + (station ? station.number + " 番の場所" : "番号のない場所") + "に色ガラスが置かれた（3 秒で消える）");
  log({placed: station?.number ?? null});
  const {dimension} = block;
  system.runTimeout(() => dimension.setBlockType({x, y, z}, "minecraft:air"), 60);
});

const missing = new Map();
system.runInterval(() => {
  for (const player of world.getAllPlayers()) {
    const container = player.getComponent("minecraft:inventory")?.container;
    if (container && container.getItem(1)?.amount !== 64) {
      const item = new ItemStack(glass, 64);
      item.setCanPlaceOn(["minecraft:gray_concrete", ...new Set(stations.map(({color}) => "minecraft:" + color + "_concrete"))]);
      container.setItem(1, item);
    }
    // A balloon pops when something hits it. Entities load later than their chunk, so wait before calling one missing.
    for (const station of stations) if (station.type && Math.abs(player.location.x - station.at.x) < 12 && Math.abs(player.location.z - station.at.z) < 16) {
      const count = find(station).length ? 0 : (missing.get(station) ?? 0) + 1;
      missing.set(station, count);
      if (count < 5) continue;
      spawn(station);
      missing.set(station, 0);
      tell(player, "§e" + station.number + " 番が消えていたので置き直した");
      log({respawned: station.number});
    }
  }
}, 20);
`;
