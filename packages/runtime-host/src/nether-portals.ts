import { GameMode, world, type Dimension, type Player, type Vector2, type Vector3 } from "@minecraft/server";
import { NETHER_PORTAL_RULE } from "@je2be/core/host";
import { attempt } from "./host-result.ts";
import { keptRule } from "./kept-rules.ts";

// Java's `allow_entering_nether_using_portals = false` (#2063). Bedrock cannot stop a portal, so a player whom one has
// taken to the Nether is put back before the commands of the next tick.

const OVERWORLD = "minecraft:overworld", NETHER = "minecraft:nether", PORTAL = "minecraft:portal";

/**
 * Bedrock's portal takes 82 ticks, or 2 in creative mode. A player who changed the dimension after a shorter stay was
 * moved by something else, such as a command block that Bedrock runs itself.
 */
const STAY = 60;
/** Each tick outside takes back this much of the stay. Bedrock does not start over after one tick outside either. */
const DECAY = 4;
const HALF_WIDTH = 0.3;

/** Where a player was after the last tick, and how long in a portal. Only for players in the Overworld. */
type Stay = { location: Vector3; rotation: Vector2; ticks: number; inside: boolean };
const stays = new Map<string, Stay>();
let failed = false;

const closed = (): boolean => keptRule(NETHER_PORTAL_RULE) === 0;

function inPortal(dimension: Dimension, { x, y, z }: Vector3): boolean {
  const xs = new Set([Math.floor(x - HALF_WIDTH), Math.floor(x + HALF_WIDTH)]), zs = new Set([Math.floor(z - HALF_WIDTH), Math.floor(z + HALF_WIDTH)]);
  for (const bx of xs) for (const bz of zs) for (const by of [Math.floor(y), Math.floor(y) + 1]) {
    if (dimension.getBlock({ x: bx, y: by, z: bz })?.typeId === PORTAL) return true;
  }
  return false;
}

const isDead = (player: Player): boolean => (player.getComponent("minecraft:health")?.currentValue ?? 1) <= 0;

/** Whether the portal can have moved the player since the last tick. */
const taken = (player: Player, { inside, ticks }: Stay): boolean => inside && (ticks >= STAY || player.getGameMode() === GameMode.Creative);

function report(error: {message: string}): void {
  if (failed) return;
  failed = true;
  console.warn(`[je2be] return from a Nether portal failed: ${error.message}`);
}

/** Put back the players whom a portal took to the Nether. Runs before the commands of each tick. */
export function returnFromNether(): void {
  if (!stays.size) return;
  if (!closed()) return stays.clear();
  for (const [id, stay] of stays) {
    const result = attempt(() => {
      const player = world.getEntity(id) as Player | undefined;
      if (player?.isValid && player.dimension.id === OVERWORLD) return;
      if (player?.isValid && player.dimension.id === NETHER && taken(player, stay)) {
        // Without success, the next tick tries again.
        if (!player.tryTeleport(stay.location, { dimension: world.getDimension(OVERWORLD), rotation: stay.rotation })) throw Error("the player could not move");
        // Bedrock's portal takes them again only after they have left it.
        stay.ticks = 0;
        return;
      }
      stays.delete(id);
    });
    if (!result.ok) report(result.error);
  }
}

/** Remember who stands in a portal. Runs after the commands of each tick. */
export function watchNetherPortals(): void {
  if (!closed()) return;
  const present = new Set<string>();
  for (const player of world.getAllPlayers()) {
    const result = attempt(() => {
      if (player.dimension.id !== OVERWORLD) {
        // One who is still to be put back.
        const stay = stays.get(player.id);
        if (stay && player.dimension.id === NETHER && taken(player, stay)) present.add(player.id);
        return;
      }
      // A dead player can respawn in the Nether.
      if (isDead(player)) return;
      const { location } = player, before = stays.get(player.id), inside = inPortal(player.dimension, location);
      // How long someone has stood there who was not watched before is unknown.
      const ticks = inside ? Math.min(before ? before.ticks + 1 : STAY, STAY) : Math.max((before?.ticks ?? 0) - DECAY, 0);
      stays.set(player.id, { location, rotation: player.getRotation(), ticks, inside });
      present.add(player.id);
    });
    if (!result.ok) report(result.error);
  }
  for (const id of stays.keys()) if (!present.has(id)) stays.delete(id);
}

/** Call after the runtime itself has moved entities: players whom it sent to another dimension stay there. */
export function keepMovedPlayers(): void {
  for (const id of stays.keys()) {
    const result = attempt(() => (world.getEntity(id) as Player | undefined)?.dimension.id);
    if (!result.ok || result.value !== OVERWORLD) stays.delete(id);
  }
}
