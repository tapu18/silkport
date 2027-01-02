import { tickAttributes, trackAttributes } from "./attributes.ts";
import { trackAbsorption } from "./player-state.ts";
import { tickStopped, trackStopped } from "./no-ai.ts";
import { findShots, registerDispensers, setDispensers } from "./dispensers.ts";
import { tickPotions, trackPotions } from "./potions.ts";
import { tickWindBursts, trackWindBursts } from "./wind-bursts.ts";
import { trackPassengers } from "./passengers.ts";
import { trackDecodedNbt } from "./decoded-nbt.ts";
import { trackDisplays } from "./display.ts";
import { registerInteractions } from "./interaction.ts";
import { ActionFormData } from "@minecraft/server-ui";
import { world, system } from "@minecraft/server";
import { datapacks } from "./datapacks.js";
import { initialize } from "./initialize.ts";
import { RuntimeSession } from "./host.ts";
import { registerScoreCriteria } from "./score-criteria.ts";
import { BLOCK_LIMIT_RULE, COMMAND_LIMIT_RULE, FORK_LIMIT_RULE, loadDatapacks, macroReferenceCheck, NETHER_PORTAL_RULE } from "@je2be/core/host";
import { commitState, type Properties } from "./persistence.ts";
import { restoreKeptRules, saveKeptRules } from "./kept-rules.ts";
import { returnFromNether, watchNetherPortals } from "./nether-portals.ts";
import { storage } from "./storage.js";
import * as data from "./data.js";
import { DETAIL_PROPERTY, Diagnostics, failureCode } from "./diagnostics.ts";
import { probeHooks } from "./probe-hooks.ts";
import { registerLauncher } from "./launcher.ts";
import { startRewrites } from "./rewrites.ts";
import { StartupQueue } from "./startup-queue.ts";
import { loadChains } from "./command-chains.ts";
import { runLoad, startTicking } from "./loop.ts";
import { trackEntityMotionNbt } from "./entity-motion-nbt.ts";
import { dimensions } from "./runtime-entity.ts";
import { forgetRemovedFalls, trackFalls } from "./falling-blocks.ts";
import { followFallingBlocks } from "./falling-origins.ts";
import { trackAbovePlates } from "./above-plates.ts";
import { trackFrames } from "./frames.ts";
import { trackWornItems } from "./worn-items.ts";
import { trackLift } from "./lift.ts";
import { restorePaintings, trackPaintings } from "./paintings.ts";
import { forgetReplaced, trackReplaced } from "./replaced-entities.ts";
import { trackEntityNbt } from "./entity-nbt.ts";
import { trackEnded } from "./ended-entities.ts";
import { trackDamage } from "./damage.ts";
import { tickEntityAges, trackEntityState } from "./entity-state.ts";
import { registerAdvancementTriggers } from "./advancement-triggers.ts";
import { registerSignClicks, setSignClickRegistry, SignClickRegistry, storedSignClicks } from "./sign-clicks.ts";
import { setSignTexts, SignTextRegistry, storedSignTexts } from "./sign-nbt.ts";
import { ContainerLockRegistry, registerContainerLocks, setContainerLockRegistry, storedContainerLocks, sweepContainerLocks } from "./container-locks.ts";
import { LoadBlockRegistry, setLoadBlockRegistry, storedLoadBlocks, sweepLoadBlocks } from "./load-blocks.ts";
import { RememberedBlockRegistry, setRememberedBlocks, storedFacings } from "./remembered-blocks.ts";
import { setRecipeResults } from "./recipe-results.ts";
import { fillSavedLoot, registerSavedLoot, releaseSavedLoot, setSavedLoot, storedSavedLoot } from "./saved-loot.ts";
import { initialTeams } from "./teams.ts";
import { setTemplateContents, setTemplateState, storedTemplateLoads, sweepTemplateContents } from "./template-contents.ts";
import { BossbarDisplay } from "./bossbars.ts";
import { tickSpectators } from "./spectators.ts";
import { restoreBookshelves, trackBookshelves } from "./bookshelf.ts";
import { setMovingBlocks, trackPistons } from "./moving-pistons.ts";
import { trackBlockEvents } from "./written-blocks.ts";
import { trackPlacedRest } from "./placed-rest.ts";
import { trackMobChanges } from "./mob-changes.ts";
import { settleSuccessors, trackSuccessors } from "./successors.ts";
import { setVersionRules } from "./version-rules.ts";

export const DATAPACKS_LOG_MARK = "[je2be] datapacks loaded:";
export let session: RuntimeSession | undefined;
/** The session from its creation on, so also while `#minecraft:load` runs. */
let created: RuntimeSession | undefined;
let chains: ReturnType<typeof loadChains>;
const startup = new StartupQueue();
const diagnostics = new Diagnostics();
registerLauncher(() => session, () => chains, startup, diagnostics);
trackEntityNbt();
trackLift();
trackPaintings();
trackReplaced();
trackFalls();
trackFrames();
trackWornItems(() => session?.state.scores);
trackAbovePlates();
trackEntityMotionNbt(dimensions);
trackEntityState();
trackAttributes();
trackAbsorption();
trackStopped();
trackPassengers();
trackDamage();
trackEnded(() => created);
trackSuccessors();
trackMobChanges(() => created?.state.scores.teams);
trackPotions();
registerDispensers();
trackWindBursts();
trackDecodedNbt();
trackDisplays(data.displayModels, data.itemModels);
registerScoreCriteria(() => session, startup, data.minedBlocks, data.usedItems);
registerInteractions();
trackBookshelves();
registerAdvancementTriggers(() => session, startup);
registerSignClicks(() => session, startup);
registerContainerLocks(new Map(data.itemIds));
registerSavedLoot();
trackBlockEvents();
trackPlacedRest();
trackPistons();
world.afterEvents.worldLoad.subscribe(() => {
  // Ordinary converted packs have no observer.
  const {smoke} = probeHooks;
  smoke?.phase("startup");
  restoreBookshelves();
  diagnostics.detailed = world.getDynamicProperty(DETAIL_PROPERTY) === true;
  const properties: Properties = {get: key => world.getDynamicProperty(key), set: (key, value) => world.setDynamicProperty(key, value)};
  setVersionRules(data.versionRules);
  // Set before the first wait, so that a click on a converted sign during startup is cancelled and queued (#857).
  setSignClickRegistry(new SignClickRegistry(data.signClicks ?? [], storedSignClicks(), properties.set));
  setSignTexts(new SignTextRegistry(data.signTexts ?? [], storedSignTexts(), properties.set));
  restoreKeptRules(properties, {
    [BLOCK_LIMIT_RULE]: data.maxBlockModifications, [NETHER_PORTAL_RULE]: data.netherPortalsClosed ? 0 : undefined,
    [COMMAND_LIMIT_RULE]: data.maxCommandChainLength, [FORK_LIMIT_RULE]: data.maxCommandForkCount,
  });
  setContainerLockRegistry(new ContainerLockRegistry(data.containerLocks ?? [], storedContainerLocks(), properties.set));
  setRememberedBlocks(data.rememberedBlocks && new RememberedBlockRegistry(data.rememberedBlocks, storedFacings(), properties.set));
  setMovingBlocks(data.movingBlocks ?? []);
  followFallingBlocks(data.fallingBlocks === true);
  setDispensers(data.dispensers, properties.set);
  setSavedLoot(data.savedLoot ?? [], storedSavedLoot(), properties.set);
  setRecipeResults(data.recipeResults ?? [], new Map(data.itemIds), data.craftedItems);
  setLoadBlockRegistry(new LoadBlockRegistry(data.loadBlocks ?? [], data.structureTemplates ?? [], storedLoadBlocks(), properties.set));
  setTemplateContents(data.templateContents ?? [], storedTemplateLoads(), properties.set);
  initialize(data.objectives, data.entities, storage, data.savedForceload, data.bossbars, initialTeams(data), data.schedules).then(state => {
    state.versionRules = data.versionRules ?? {};
    state.packTexts = data.packTexts;
    if (data.macroReferences) state.macros.refuses = macroReferenceCheck(data.macroReferences);
    // Like Java, a tag naming an unloaded function is skipped; the rest of the world still starts (#630).
    const loadStart = Date.now();
    const {skippedTags} = loadDatapacks(state, datapacks);
    // Startup cost for large converted maps (#631). Lines are decoded on first call since #774, so this no longer includes them.
    console.warn(`${DATAPACKS_LOG_MARK} ${state.functions.size} functions in ${Date.now() - loadStart} ms`);
    for (const {id, missing} of skippedTags) console.warn(`[je2be] function tag #${id} skipped: missing ${missing.join(", ")}`);
    chains = loadChains(data.chains);
    const commands = new Map(data.nativeCommands);
    const runtime = new RuntimeSession(state, source => {
      const command = commands.get(source);
      if (command !== undefined) return {command, completion: "synchronous"};
    }, {failUndelegated: true, continueOnUnsupported: true, rewriteNative: true, diagnostics, clickForm: (player, choices) => {
      const form = new ActionFormData().title("選択してください");
      for (const choice of choices) form.button(choice.label);
      return form.show(player);
    }, ...(data.itemIds && {itemIds: data.itemIds}), ...(data.lecternIds && {lecternIds: data.lecternIds}),
    ...(data.blockStates && {blockStates: data.blockStates}), ...(data.macroBlocks && {macroBlocks: data.macroBlocks}), ...(data.recipes && {recipes: data.recipes})});
    created = runtime;
    setTemplateState(state);
    probeHooks.reuse?.started(state);
    fillSavedLoot(state);
    if (smoke) {
      smoke.functions(state.functions.keys());
      const report = state.host!.functionFailure!;
      state.host!.functionFailure = (id, line, error, source) => {
        report(id, line, error, source);
        smoke.functionFailure(id, line, failureCode(line, error), error);
      };
      state.host!.functionStarted = id => smoke.functionStarted(id);
      state.host!.executionCharged = (_, branches) => smoke.charged(branches);
    }
    smoke?.phase("load");
    const commit = () => { commitState(properties, state, undefined, message => diagnostics.once(message, message)); saveKeptRules(properties); };
    runLoad(runtime, loadStart);
    commit();
    session = runtime;
    startRewrites(runtime.rewriteHost);
    const bossbars = new BossbarDisplay();
    startTicking(runtime, commit, system, message => {
      startup.fail();
      releaseSavedLoot();
      smoke?.phase("tick_stopped");
      console.warn(message);
    }, Date.now, smoke?.tickTag, () => {
      // Java runs command blocks after the tick tag, so what waited for the start follows the first one (#857).
      startup.open();
      forgetRemovedFalls();
      tickEntityAges(runtime);
      sweepContainerLocks();
      sweepLoadBlocks();
      sweepTemplateContents();
      bossbars.tick(state);
      tickSpectators();
      tickAttributes();
      tickStopped();
      tickPotions();
      tickWindBursts();
      watchNetherPortals();
    }, () => {
      returnFromNether();
      findShots();
      fillSavedLoot(state);
      forgetReplaced();
      settleSuccessors();
      restorePaintings();
    });
    smoke?.phase("tick");
  }).catch((error: unknown) => {
    smoke?.phase("init_failed");
    startup.fail();
    releaseSavedLoot();
    console.warn("[je2be] initialization failed: " + error);
  });
});

// 公開された中核の入口。呼び出しとホスト実装は後続の作業で接続する。
export { executeInstruction } from "@je2be/core/runtime";
export { RuntimeSession, candidates, entity, readBlock, writeBlock, nativeCommand, readProperty, writeProperty } from "./host.ts";
export { RuntimeState, deserializeCommandIR } from "@je2be/core/host";
export { probeHooks } from "./probe-hooks.ts";
export { usesPosition } from "./line-source.ts";
export { registerRewrite } from "./rewrites.ts";
export { entityBox, recordInteraction } from "./interaction.ts";
export { SignClickRegistry, setSignClickRegistry, runSignClick } from "./sign-clicks.ts";
export { isLockedFor } from "./container-locks.ts";
export { dispatchAdvancement, dispatchEntityInteraction } from "./advancement-triggers.ts";
export { commitState, restoreState, restoreOrInitialize } from "./persistence.ts";
