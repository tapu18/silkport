import type { EntityHint, EntityRange, Position, RuntimeEntity } from "@je2be/core/host";
import { bedrockBodyType, dimensionId } from "@je2be/core/host";
import { world, type Entity, type EntityQueryOptions } from "@minecraft/server";
import { javaTypeOf } from "./boats.ts";
import { NATIVE_FAILED } from "./diagnostics.ts";
import { dimensionOf } from "./dimension.ts";
import { itemFields } from "./dropped-item.ts";
import { isDying } from "./entity-state.ts";
import { isHeldKill } from "./held-kills.ts";
import { pendingMarkers, spawnPending, withoutPending } from "./pending-markers.ts";
import { probeHooks, type ReuseObserver } from "./probe-hooks.ts";
import { orderId, presentEntity } from "./replaced-entities.ts";
import { dimensions, javaPosition, keptAttributes, runtimeEntity } from "./runtime-entity.ts";
import { sortBySpawnOrder } from "./spawn-order.ts";

// `@e` の列挙（#736、#1281）と `@s` などの ID での解決の、同じ tick の中での使い回し（#1321、#1507）、種類とタグの索引（#1505）、位置の索引（#1855）、種類だけの問い合わせ（#1879）。

/** With a Java `type`, only the entities of that type. */
type Listing = {readonly tags: readonly string[]; readonly playersOnly: boolean; readonly type?: string; readonly entities: Listed[]};

/**
 * Host operations that cannot add, remove, move, turn or tag an entity, nor change the game mode or level of a player.
 * Any other one, or one that this list does not know, makes the next selection or lookup ask Bedrock again. Block writes
 * are not here: they can drop items.
 */
export const rosterBlindHost: ReadonlySet<string> = new Set([
  "entities", "entityById", "random", "takeRewards", "broadcast", "entityPredicateFlag", "readEntityEffect", "readGlowing", "writeGlowing", "anyGlowing", "hasEffects", "readEntityEquipment", "readEntitySlot", "lookedAtEntity", "readFluid", "readDisplayNbt", "readFallingBlock", "isBlockLoaded", "relatedEntities", "entityMotion", "entityUuid",
  "readEntityField", "readEntityItemNbt", "hasNativeBlockCondition", "readBlock", "readBlockCandidates", "matchBlock", "readBlockNbt", "countBlockItems", "worldSpawn", "isLoaded", "readBiome", "readLanding", "heightmapY", "worldTime", "clockPaused", "difficulty", "gameRule",
  "shuffle", "blockWriteRun", "diagnostic", "unsupportedLine", "readEntityAttributes", "readExperience",
]);

/** Sounds, particles, messages and gamerule queries, behind any `execute`. Quoted text that looks like a command is not trusted. */
function rosterBlindNative(command: string): boolean {
  return !command.includes("\n") && command.split(/\srun\s+/).every((part, i) => i === 0 && part.startsWith("execute ")
    || /^(?:particle|playsound|stopsound|say|tellraw|titleraw|title)\s|^gamerule \S+$|^execute\s/.test(part));
}
/** The tag that a `tag … add|remove` changes, when the command is that and nothing else. */
function changedTag(command: string): string | undefined {
  return /["\n]/.test(command) ? undefined : /^(?:execute .* run )?tag .+ (?:add|remove) (\S+)$/.exec(command)?.[1];
}
/** Commands that change nothing but their targets, so one for which BE counted no target changed nothing. */
const changesTargets = (command: string): boolean => !/["\n]/.test(command) && /^(?:execute .* run )?(?:kill|effect|tp|teleport)(?: |$)/.test(command);

/** A `tp` to coordinates in the dimension that the command is run in: a target entity, or an `in`, can lead to another. */
const teleports = (command: string): boolean => /^(?:execute .* run )?(?:tp|teleport)(?: \S+)?(?: [~^\-.\d]\S*){3}(?: |$)/.test(command) && !/ in \S+ .*\brun /.test(command);
/** Host operations that only move the entity that their first argument names, unless it is a kind that Bedrock has to replace. */
const movesOne: ReadonlySet<string> = new Set(["writeEntityTransform", "settleTeleport"]);
const replaceable: ReadonlySet<string> = new Set(["minecraft:painting", "minecraft:item"]);

/** Fields that `writeEntityFields` can write without adding, removing, moving or replacing an entity. */
const passiveFields: ReadonlySet<string> = new Set(["tags", "name", "data", "invulnerable", "display", "interactionFields"]);
/** Those of them that leave Java's position of every entity as it is. The others are taken to change it: a box can lift an entity off a plate. */
const stillFields: ReadonlySet<string> = new Set(["tags", "name", "data", "invulnerable"]);
/** Whether a host operation summons one entity and touches no other. A mob can bring riders or llamas, or replace one. */
const summonsOne = (name: string, args: readonly unknown[]): boolean =>
  name === "summonMarker" || name === "summonInteraction" || name === "summonDisplay" && args[5] === undefined;

/** An entity in the roster. Its type never changes; its tags and position are read once until something may have changed them. */
class Listed {
  readonly entity: Entity;
  readonly id: string;
  readonly dimension: string;
  private readonly roster: EntityRoster;
  private knownType: string | undefined;
  private knownTags: string[] | undefined;
  private readAt = -1;
  private knownPosition: Position | undefined;
  private placedAt = -1;
  constructor(roster: EntityRoster, entity: Entity, id: string, dimension: string) {
    this.roster = roster;
    this.entity = entity;
    this.id = id;
    this.dimension = dimension;
  }
  /** The tags as last read. Those that changed since are in `Index.changed`. */
  get lastTags(): readonly string[] { return this.knownTags ?? []; }
  /** The tags that `tags` would answer without reading them. */
  get keptTags(): string[] | undefined { return this.roster.version !== undefined && this.readAt === this.roster.version ? this.knownTags : undefined; }
  get type(): string { return this.knownType ??= javaTypeOf(this.entity); }
  get tags(): string[] {
    const {version} = this.roster;
    if (version === undefined) return this.entity.getTags();
    if (!this.knownTags || this.readAt !== version) {
      this.knownTags = this.entity.getTags();
      this.readAt = version;
    }
    return this.knownTags;
  }
  /** The position that `position` would answer without reading it. */
  get keptPosition(): Position | undefined { const {places} = this.roster; return places !== undefined && this.placedAt === places ? this.knownPosition : undefined; }
  get position(): Position {
    const {places} = this.roster;
    if (places === undefined) return javaPosition(this.entity, this.id);
    if (!this.knownPosition || this.placedAt !== places) {
      this.knownPosition = javaPosition(this.entity, this.id);
      this.placedAt = places;
    }
    return this.knownPosition;
  }
}

/** The entities of one listing, and of one type if any, by the block they are in, each with its place in the listing. */
type Cells = Map<number, {readonly at: number; readonly listed: Listed}[]>;
/** Different for blocks up to 4,095 apart, and exact within the world. Others may share a cell: the distance is checked as well. */
const cellOf = (x: number, y: number, z: number): number => Math.floor(x) + Math.floor(y) * 4096 + Math.floor(z) * 16777216;
/** Added to a range, so that rounding never leaves out what the selection would take. */
const SLACK = 1e-6;
/** A range over more blocks than this, and than there are entities, is answered from the whole listing. `distance=..1` mostly spans 27. */
const MAX_CELLS = 27;
/** Beyond the world border, where coordinates are too coarse for `SLACK` and `cellOf`. */
const FAR = 3.1e7;

/** Whether an entity may be in the range. The selection itself measures the distance. */
function within(listed: Listed, {position: [x, y, z], dimension, max}: EntityRange): boolean {
  const [a, b, c] = listed.position, reach = max * (1 + SLACK) + SLACK;
  return Math.abs(a - x) <= reach && Math.abs(b - y) <= reach && Math.abs(c - z) <= reach && dimensionId(listed.dimension) === dimension;
}

/** All loaded entities, and once `tags` is there, those with each tag. */
type Index = {readonly all: Listed[]; tags?: Map<string, Listed[]> | undefined; readonly changed: Set<string>};

/**
 * One query by tag or type to BE is taken to cost as much as reading this many entities for the index: an estimate, not tuned (#1505).
 * After a change, the roster asks BE until that has cost as much as the index would, so that a tick which changes entities
 * after every few selections does not build an index each time.
 */
const QUERY_COST = 60;

/**
 * The loaded entities in Java's order. Inside a tick the world changes only through the session, so listings, and an index
 * of the tags of every entity (#1505), are kept until something that may change them runs. Positions, and the
 * blocks they are in for selections of a small range (#1855), are kept until something may move an entity. The rest is read
 * again by the new wrappers that each selection gets. An entity looked up by its ID is kept with what has been read of it
 * (#1507), so it is also forgotten when any tag changes.
 */
export class EntityRoster {
  private kept: Map<string, Listing> | undefined;
  private index: Index | undefined;
  private readonly found = new Map<string, RuntimeEntity>();
  /** Queries by tag or type sent to BE since the last change. */
  private queries = 0;
  /** Entities at the last full enumeration. */
  private size = 0;
  /** Full or filtered enumerations so far: a selection that made none came from what is kept. */
  private enumerations = 0;
  /** Depth of running operations that can change entities. */
  private changes = 0;
  private tagVersion = 0;
  private placeVersion = 0;
  /** By listing and type. Undefined after the first selection of a range, which is answered without cells: often the only one. */
  private readonly cells = new Map<readonly Listed[], Map<string | undefined, Cells | undefined>>();

  /** Changes whenever tags read before may be old. Undefined while they can change at any point. */
  get version(): number | undefined { return this.kept && !this.changes ? this.tagVersion : undefined; }

  /** Changes whenever positions read before may be old. Undefined while they can change at any point. */
  get places(): number | undefined { return this.kept && !this.changes ? this.placeVersion : undefined; }

  /** Start keeping listings, until `end`. */
  begin(): void { this.kept = new Map(); this.forget(); }
  end(): void { this.kept = undefined; this.forget(); }

  private forget(): void {
    this.kept?.clear();
    this.forgetPlaces();
    this.index = undefined;
    this.queries = 0;
    this.tagVersion++;
  }
  /** Any entity may have moved, but nothing else changed. */
  private forgetPlaces(): void {
    this.found.clear();
    this.cells.clear();
    this.placeVersion++;
  }
  /** Any tag of any entity may have changed, but nothing else. */
  private forgetTags(): void {
    this.found.clear();
    for (const [key, {tags}] of this.kept ?? []) if (tags.length) this.kept!.delete(key);
    if (this.index) this.index.tags = undefined;
    this.queries = 0;
    this.tagVersion++;
  }
  private forgetTag(tag: string): void {
    this.found.clear();
    for (const [key, {tags}] of this.kept ?? []) if (tags.includes(tag)) this.kept!.delete(key);
    this.index?.changed.add(tag);
    this.tagVersion++;
  }

  /** Run something during which nothing kept is used. The caller forgets what it changed. */
  private during<T>(run: () => T): T {
    this.changes++;
    try { return run(); } finally { this.changes--; }
  }

  /**
   * Run something that can change the world at any point. Nothing is kept meanwhile: a Bedrock implementation (#1152) or
   * a Bedrock function can select entities between its own changes.
   */
  changing<T>(run: () => T): T {
    return withoutPending(() => {
      this.forget();
      return this.during(run);
    });
  }
  /** Whether it is left out of the listings because the runtime killed it in this tick. */
  killed(id: string): boolean { return isHeldKill(id); }
  /** A marker that waited is an entity now, with another ID (#1877). */
  spawned(): void { this.forget(); }

  /** Run a host operation that is not in `rosterBlindHost`. */
  operation<T>(name: string, args: readonly unknown[], run: () => T): T {
    if (!this.kept || this.changes) return this.changing(run);
    if (name === "writeEntityFields") {
      const fields = Object.entries(args[1] as object).flatMap(([key, value]) => value === undefined ? [] : [key]);
      const counters = fields.some(key => itemFields.has(key)) && presentEntity(String(args[0]))?.typeId === "minecraft:item";
      const only = (known: ReadonlySet<string>) => fields.every(key => known.has(key) || counters && itemFields.has(key));
      if (!only(passiveFields)) return this.changing(run);
      try { return this.during(run); } finally {
        // The width and height of an interaction change its box.
        if (only(stillFields)) this.found.clear(); else this.forgetPlaces();
        if (fields.includes("tags")) this.forgetTags();
      }
    }
    if (movesOne.has(name)) {
      const entity = presentEntity(String(args[0]));
      if (!entity?.isValid || replaceable.has(entity.typeId)) return this.changing(run);
      return this.moving(run);
    }
    if (!summonsOne(name, args)) return this.changing(run);
    // Only a marker can wait. Any other entity comes after those that do.
    if (name !== "summonMarker") spawnPending();
    let added = false;
    try {
      const result = this.during(run), {success, entity} = result as {success: boolean; entity?: string};
      added = success && entity !== undefined && this.add(entity);
      return result;
    } finally { if (!added) this.forget(); }
  }

  /** Take a new entity into the index, and forget the listings that lack it. False when its place is not the last. */
  private add(id: string): boolean {
    const {index} = this, entity = presentEntity(id);
    if (!entity?.isValid) return false;
    const listed = new Listed(this, entity, id, entity.dimension.id.replace("minecraft:", "")), {tags} = listed;
    if (index) {
      const last = index.all.at(-1);
      if (last && !follows(listed, last)) return false;
      this.append(index.all, listed);
      if (index.tags) for (const tag of tags) addTo(index.tags, tag, listed);
    }
    for (const [key, listing] of this.kept!) if (!listing.playersOnly && listing.tags.every(tag => tags.includes(tag)) && (listing.type === undefined || listing.type === listed.type)) {
      const last = listing.entities.at(-1);
      if (last && !follows(listed, last)) this.kept!.delete(key); else this.append(listing.entities, listed);
    }
    return true;
  }

  private append(entities: Listed[], listed: Listed): void {
    for (const [type, cells] of this.cells.get(entities) ?? []) if (cells && (type === undefined || type === listed.type)) addTo(cells, cellOf(...listed.position), {at: entities.length, listed});
    entities.push(listed);
  }

  /** Run something that moves entities within their dimensions and changes nothing else. */
  moving<T>(run: () => T): T {
    if (!this.kept || this.changes) return this.changing(run);
    probeHooks.reuse?.ran("move of stand-ins");
    try { return this.during(run); } finally { this.forgetPlaces(); }
  }

  /** Run something that removes these entities and changes nothing else (#1771). */
  removing(ids: ReadonlySet<string>, run: () => void): void {
    if (!this.kept || this.changes) { this.changing(run); return; }
    probeHooks.reuse?.ran("kill of stand-ins");
    let done = false;
    try { this.during(run); done = true; } finally {
      if (!done) this.forget();
      else {
        // Also the positions: one that rode a killed display is no longer at its place.
        this.forgetPlaces();
        const {index} = this;
        for (const {entities} of this.kept.values()) removeFrom(entities, ids);
        if (index) {
          for (const {lastTags} of removeFrom(index.all, ids)) for (const tag of lastTags) {
            const list = index.tags?.get(tag);
            if (list) removeFrom(list, ids);
          }
        }
      }
    }
  }

  /** Whether everything kept is in this dimension, so that a move to it changes neither the listings nor their order. */
  private allIn(dimension: string): boolean {
    const inside = (entities: readonly Listed[]) => entities.every(listed => listed.dimension === dimension);
    return this.index ? inside(this.index.all) : [...this.kept!.values()].every(({entities}) => inside(entities));
  }

  /** Run something that adds or removes one tag and changes nothing else. */
  retag(tag: string, run: () => void): void {
    probeHooks.reuse?.ran(`tag ${tag}`);
    try { this.during(run); } finally { this.forgetTag(tag); }
  }

  /** Run a delegated command and forget what it may have changed. `dimension` is the one that the command runs in. */
  native<T extends {success?: boolean; error?: string}>(command: string, run: () => T, dimension?: string): T {
    if (!this.kept || rosterBlindNative(command)) return run();
    const tag = changedTag(command);
    if (this.changes || tag === undefined && !changesTargets(command)) return this.changing(run);
    let unchanged = false, moved = false;
    try {
      const result = this.during(run);
      // BE counted no target.
      unchanged = result.success === false && result.error === NATIVE_FAILED;
      moved = result.success === true && dimension !== undefined && teleports(command) && this.allIn(dimension);
      return result;
    } finally {
      if (moved) this.forgetPlaces();
      else if (!unchanged) { if (tag === undefined) this.forget(); else this.forgetTag(tag); }
    }
  }

  // Java lists @e in the order entities joined the world; getEntities() does not (#736).
  // With a hint, the rest is left out before any is wrapped: BE's filter and the index keep entities with every tag, as the
  // selection does, and players are the only entities Java's type maps from BE's player (#1281). `near` leaves out only
  // what is too far away (#1855).
  select(hint?: EntityHint): RuntimeEntity[] {
    const {reuse} = probeHooks, chosen: Listed[] | undefined = reuse && [], before = this.enumerations;
    const type = hint?.type, without = hint?.without, near = hint?.near;
    const listing = this.listing(hint?.tags ?? [], hint?.playersOnly ?? false, type), entities = near && this.inCells(listing, type, near) || listing;
    const out: RuntimeEntity[] = [];
    for (const listed of entities) {
      if (type !== undefined && listed.type !== type) continue;
      if (without) {
        const {tags} = listed;
        if (without.some(tag => tags.includes(tag))) continue;
      }
      if (near && !within(listed, near)) continue;
      out.push(runtimeEntity(listed.entity, listed.dimension, undefined, listed.id, listed));
      chosen?.push(listed);
    }
    if (reuse && this.enumerations === before) this.check(reuse, hint, chosen!);
    return out;
  }

  /** The listed entities in the blocks that the range touches, in the order of the listing. Undefined when the whole listing has to be looked at. */
  private inCells(entities: readonly Listed[], type: string | undefined, {position, max}: EntityRange): Listed[] | undefined {
    if (this.places === undefined || !(max >= 0) || !position.every(n => Math.abs(n) < FAR)) return;
    const [[x0, x1], [y0, y1], [z0, z1]] = position.map(n => [Math.floor(n - max - SLACK), Math.floor(n + max + SLACK)]) as [[number, number], [number, number], [number, number]];
    if ((x1 - x0 + 1) * (y1 - y0 + 1) * (z1 - z0 + 1) > Math.max(MAX_CELLS, entities.length)) return;
    let types = this.cells.get(entities);
    if (!types) this.cells.set(entities, types = new Map());
    if (!types.has(type)) { types.set(type, undefined); return; }
    let cells = types.get(type);
    if (!cells) {
      types.set(type, cells = new Map());
      for (const [at, listed] of entities.entries()) if (type === undefined || listed.type === type) addTo(cells, cellOf(...listed.position), {at, listed});
    }
    const found: {at: number; listed: Listed}[] = [];
    let filled = 0;
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) {
      const cell = cells.get(cellOf(x, y, z));
      if (cell) { filled++; found.push(...cell); }
    }
    if (filled > 1) found.sort((a, b) => a.at - b.at);
    return found.map(({listed}) => listed);
  }

  /** Compare a kept selection, its order and the tags and positions already read with those of a roster that keeps nothing (#1517). */
  private check(reuse: ReuseObserver, hint: EntityHint | undefined, chosen: readonly Listed[]): void {
    const tags = chosen.map(listed => listed.keptTags), positions = chosen.map(listed => listed.keptPosition);
    reuse.hit("entities", JSON.stringify(hint ?? {}), chosen.map(({id, dimension, type}, i) => ({id, dimension: dimensionId(dimension), type, tags: tags[i], position: positions[i]})),
      () => new EntityRoster().select(hint).map((entity, i) => ({id: entity.id, dimension: entity.dimension, type: entity.type, tags: tags[i] && entity.tags, position: positions[i] && entity.position})));
  }

  /** The entity with this ID, from `find` unless it is kept. An absent one is looked up again. */
  byId(id: string, find: () => RuntimeEntity | undefined): RuntimeEntity | undefined {
    if (!this.kept || this.changes) return find();
    let entity = this.found.get(id);
    if (entity) {
      if (probeHooks.reuse) {
        const {kept, of} = keptAttributes(entity);
        probeHooks.reuse.hit("entity", id, kept, () => of(find()));
      }
    } else if ((entity = find())) this.found.set(id, entity);
    return entity;
  }

  /** What the selection chooses from: all with the tags. `type` can leave out the others, and is still to be checked. */
  private listing(tags: readonly string[], playersOnly: boolean, type?: string): readonly Listed[] {
    const kept = this.changes ? undefined : this.kept;
    if (!kept) return this.enumerate(tags, playersOnly);
    if (!tags.length && !playersOnly) return type !== undefined && this.ofType(kept, type) || this.all().all;
    const key = JSON.stringify([playersOnly, ...tags]);
    let entities = kept.get(key)?.entities;
    if (!entities) {
      entities = tags.length ? this.tagged(tags, playersOnly) : this.enumerate(tags, playersOnly);
      kept.set(key, {tags, playersOnly, entities});
    }
    return entities;
  }

  /**
   * The entities of a type, from a query for it while there is no index and BE is the cheaper one to ask (#1879). Undefined
   * when the index is to answer.
   */
  private ofType(kept: Map<string, Listing>, type: string): Listed[] | undefined {
    const key = `type ${type}`, known = kept.get(key)?.entities;
    if (known || this.index || this.queries * QUERY_COST >= this.size) return known;
    // BE answers for a villager with those of either of its two identifiers, and so for a zombie villager. For a boat it
    // answers with those of every wood, which `select` tells apart.
    const asked = bedrockBodyType(type);
    if (!asked) return;
    this.queries++;
    const entities = this.enumerate([], false, asked.includes(":") ? asked : `minecraft:${asked}`);
    kept.set(key, {tags: [], playersOnly: false, type, entities});
    return entities;
  }

  private all(): Index {
    if (!this.index) {
      this.index = {all: this.enumerate([], false), changed: new Set()};
      this.size = this.index.all.length;
    }
    return this.index;
  }

  private tagged(tags: readonly string[], playersOnly: boolean): Listed[] {
    let {index} = this;
    if (!index?.tags || tags.some(tag => index!.changed.has(tag))) {
      if (this.queries * QUERY_COST < this.size) {
        this.queries++;
        return this.enumerate(tags, playersOnly);
      }
      index = this.all();
      index.changed.clear();
      index.tags = new Map();
      for (const listed of index.all) for (const tag of listed.tags) addTo(index.tags, tag, listed);
      this.queries = 0;
    }
    const lists = tags.map(tag => index.tags!.get(tag) ?? []);
    const shortest = lists.reduce((a, b) => b.length < a.length ? b : a);
    // A copy: `add` appends to the index's own lists.
    return shortest.filter(listed => tags.every(tag => listed.tags.includes(tag)) && (!playersOnly || listed.type === "minecraft:player"));
  }

  /** `type` is a Bedrock identifier. */
  private enumerate(tags: readonly string[], playersOnly: boolean, type?: string): Listed[] {
    this.enumerations++;
    const pending = playersOnly ? [] : pendingMarkers().filter(marker => (type === undefined || marker.typeId === type) && tags.every(tag => marker.tags.has(tag)));
    const query: EntityQueryOptions = {};
    if (tags.length) query.tags = [...tags];
    if (playersOnly) query.type = "minecraft:player";
    else if (type !== undefined) query.type = type;
    // Java goes through the levels one by one, so the creation order holds within each dimension.
    return dimensions.flatMap(dimension => {
      const source = dimensionOf(dimension), loaded: Listed[] = [];
      for (const entity of source.getEntities(query)) {
        // BE answers a player query with the players of every dimension (#1281).
        if (playersOnly && entity.dimension.id !== source.id) continue;
        // Read each ID once: the wrapper keeps it for the sort and the selector.
        const id = entity.id;
        if (!isDying(id) && !isHeldKill(id)) loaded.push(new Listed(this, entity, id, dimension));
      }
      const listed = sortBySpawnOrder(loaded, listed => orderId(listed.id));
      // Everything else was there before they were summoned.
      for (const marker of pending) if (marker.dimension.id === source.id) listed.push(new Listed(this, marker as unknown as Entity, marker.id, dimension));
      return listed;
    });
  }
}

/** Whether an enumeration lists `next` after `last`. */
function follows(next: Listed, last: Listed): boolean {
  const order = dimensions.indexOf(next.dimension) - dimensions.indexOf(last.dimension);
  return order ? order > 0 : sortBySpawnOrder([last, next], one => orderId(one.id))[1] === next;
}

/** Take the entities with these IDs out of a list, which stays the same array, and return them. */
function removeFrom(list: Listed[], ids: ReadonlySet<string>): Listed[] {
  const removed: Listed[] = [];
  let kept = 0;
  for (const listed of list) if (ids.has(listed.id)) removed.push(listed); else list[kept++] = listed;
  list.length = kept;
  return removed;
}

function addTo<K, T>(lists: Map<K, T[]>, key: K, value: T): void {
  const list = lists.get(key);
  if (list) list.push(value); else lists.set(key, [value]);
}
