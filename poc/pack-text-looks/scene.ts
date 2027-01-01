import { AREA, button, candidates, column, command, controls, FLOOR, SPAWN } from "./candidates.ts";

const data = {
  floor: FLOOR, spawn: SPAWN, width: AREA[2], area: AREA,
  stations: candidates.map(one => ({number: one.number, place: one.place, command: command(one), label: one.label, button: button(column(one))})),
  controls: Object.entries(controls).map(([action, {x, label}]) => ({action, label, button: button(x)})),
};

/** The script of the world. `scriptevent poc_pack_text:build` builds it once, before it is handed over. Stable API only. */
export const sceneScript = `
import {system, world, BlockPermutation, GameMode} from "@minecraft/server";
const data = ${JSON.stringify(data)};
const {floor, stations, controls} = data;
const log = value => console.log("LOOKS " + JSON.stringify(value));
const overworld = () => world.getDimension("overworld");
const where = place => place === "title" ? "中央" : "下";

function place({x, y, z}, message) {
  overworld().getBlock({x, y, z}).setPermutation(BlockPermutation.resolve("minecraft:stone_button", {facing_direction: 3}));
  const block = overworld().getBlock({x, y: y + 1, z});
  block.setPermutation(BlockPermutation.resolve("minecraft:wall_sign", {facing_direction: 3}));
  const sign = block.getComponent("minecraft:sign");
  sign.setText(message);
  sign.setWaxed(true);
}
function build() {
  const run = command => overworld().runCommand(command);
  for (const command of ["gamerule dodaylightcycle false", "gamerule doweathercycle false", "gamerule domobspawning false", "gamerule showtags false", "time set noon", "weather clear"]) run(command);
  run("fill 0 " + (floor - 1) + " 0 " + data.width + " " + (floor - 1) + " 8 smooth_stone");
  // The upper part stays empty and dark, as a background for the texts.
  run("fill 0 " + floor + " 0 " + data.width + " " + (floor + 9) + " 0 black_concrete");
  run("fill 0 " + floor + " 0 10 " + (floor + 2) + " 0 blue_concrete");
  for (const {number, place: at, label, button} of stations) place(button, number + " 番\\n" + label + "\\n（" + where(at) + "）");
  for (const {label, button} of controls) place(button, "\\n" + label);
  world.setDefaultSpawnLocation({x: Math.floor(data.spawn.x), y: data.spawn.y, z: Math.floor(data.spawn.z)});
}
system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  if (id === "poc_pack_text:build") {
    try { build(); log({built: true}); } catch (error) { log({built: false, error: String(error)}); }
  }
  if (id === "poc_pack_text:report") log({report: [...stations, ...controls].map(({button: {x, y, z}}) => ({button: overworld().getBlock({x, y, z})?.typeId,
    sign: overworld().getBlock({x, y: y + 1, z})?.getComponent("minecraft:sign")?.getText()}))});
});

world.afterEvents.playerSpawn.subscribe(({player, initialSpawn}) => {
  player.setGameMode(GameMode.Adventure);
  if (!initialSpawn) return;
  player.teleport(data.spawn, {rotation: {x: 0, y: 180}});
  player.sendMessage("見比べ用のワールドです。「次へ」のボタンを押すと 1 番から順に文字が出ます。上の黒い壁を見ながら読んでください。右に進むと、番号を選んで出せます。");
});

// By player: the number shown last, and the run that keeps an action bar on the screen.
const shown = new Map(), runs = new Map();
function clear(player) {
  if (runs.has(player.id)) system.clearRun(runs.get(player.id));
  runs.delete(player.id);
  player.runCommand("title @s clear");
  player.runCommand("titleraw @s actionbar " + JSON.stringify({rawtext: [{text: " "}]}));
}
function show(player, index) {
  const {number, place, command, label} = stations[index];
  clear(player);
  shown.set(player.id, index);
  player.sendMessage("§e" + number + " 番§r " + label + "（画面の" + where(place) + "）");
  // 10 seconds, without fading
  player.runCommand("title @s times 0 200 0");
  const {successCount} = player.runCommand(command);
  log({shown: number, successCount});
  if (place !== "actionbar") return;
  let left = 9;
  const run = system.runInterval(() => {
    if (player.isValid && left-- > 0) return void player.runCommand(command);
    system.clearRun(run);
    if (runs.get(player.id) === run) runs.delete(player.id);
  }, 20);
  runs.set(player.id, run);
}
world.afterEvents.buttonPush.subscribe(({source, block: {location: {x, y, z}}}) => {
  if (source?.typeId !== "minecraft:player") return;
  const at = ({button}) => button.x === x && button.y === y && button.z === z;
  const index = stations.findIndex(at), last = shown.get(source.id);
  try {
    if (index >= 0) return show(source, index);
    const action = controls.find(at)?.action;
    if (action === "clear") { clear(source); log({cleared: true}); }
    if (action === "next") show(source, last === undefined ? 0 : (last + 1) % stations.length);
    if (action === "previous") show(source, last === undefined ? 0 : (last + stations.length - 1) % stations.length);
    if (action === "again") show(source, last ?? 0);
  } catch (error) {
    source.sendMessage("§c出せませんでした：" + error);
    log({error: String(error)});
  }
});
`;
