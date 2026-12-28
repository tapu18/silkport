// 擬似プレイヤーのテレポート先のチャンクが読み込まれる条件を調べる（#1809）。
// `probe:generate` で行き先の半分を生成して印を置き、再起動の後に `probe:teleport` で移る。
import { GameMode, system, world, type Vector3 } from "@minecraft/server";
import { spawnSimulatedPlayer } from "@minecraft/server-gametest";

const LIMIT = 300, MARK = "minecraft:diamond_block";
interface Site { dimension: string; generated: boolean; area: boolean; at: Vector3 }
// Far from each other and from the world spawn, so that no site loads another one's chunks.
const sites: Site[] = ["overworld", "nether", "the_end"].flatMap((dimension, d) => [true, false].flatMap((generated, g) =>
  [false, true].map((area, a) => ({dimension, generated, area, at: {x: 2008.5 + d * 4000, y: 100, z: 2008.5 + (g * 2 + a) * 1000}}))));
const name = (site: Site) => `site${sites.indexOf(site)}`;
const under = ({at}: Site) => ({x: Math.floor(at.x), y: at.y - 1, z: Math.floor(at.z)});
const block = (site: Site) => { try { return world.getDimension(site.dimension).getBlock(under(site)); } catch { return undefined; } };
const add = (site: Site) => world.getDimension(site.dimension).runCommand(`tickingarea add circle ${under(site).x} 100 ${under(site).z} 4 ${name(site)}`);
const say = (tag: string, value: object) => console.log(`${tag} ${JSON.stringify(value)}`);

async function generate() {
  const made = sites.filter(site => site.generated);
  made.forEach(add);
  for (let tick = 0; tick < 1200 && !made.every(block); tick++) await system.waitTicks(1);
  for (const site of made) {
    const found = block(site);
    if (!found) throw Error(`not generated: ${name(site)}`);
    found.setType(MARK);
  }
  await system.waitTicks(20);
  for (const site of made) world.getDimension(site.dimension).runCommand(`tickingarea remove ${name(site)}`);
  say("CHUNKS_DONE", {generated: made.length});
}

async function teleport() {
  const home = {x: 8.5, y: -60, z: 8.5, dimension: world.getDimension("overworld")};
  const players = sites.map((_, i) => spawnSimulatedPlayer(home, `C${i}`, GameMode.Adventure));
  await system.waitTicks(20);
  const before = sites.map(site => !!block(site)), loaded: (number | undefined)[] = [];
  sites.forEach((site, i) => {
    players[i]!.teleport(site.at, {dimension: world.getDimension(site.dimension)});
    if (site.area) add(site);
  });
  for (let tick = 1; tick <= LIMIT; tick++) {
    await system.waitTicks(1);
    sites.forEach((site, i) => { if (loaded[i] === undefined && block(site)) loaded[i] = tick; });
  }
  sites.forEach((site, i) => {
    const player = players[i]!, {dimension, generated, area} = site;
    say("CHUNKS_SITE", {dimension, generated, area, before: before[i], loaded: loaded[i] !== undefined, ticks: loaded[i],
      mark: block(site)?.typeId === MARK, there: player.dimension.id === world.getDimension(dimension).id,
      // Over loaded chunks this depends on the terrain, and so on the seed.
      ...(loaded[i] === undefined && {floats: Math.abs(site.at.y - player.location.y) < 0.1})});
  });
  say("CHUNKS_DONE", {});
}

system.afterEvents.scriptEventReceive.subscribe(({id}) => {
  const run = id === "probe:generate" ? generate : id === "probe:teleport" ? teleport : undefined;
  run?.().catch(error => console.log(`CHUNKS_FAILED ${String(error)}`));
});
