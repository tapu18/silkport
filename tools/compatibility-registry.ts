import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bedrockEntityType, boatOf, rewriteCommand, type RewriteContext } from "@je2be/core";
import { familyIssues } from "./compatibility-issues.ts";
import { rowKey, unknown, type Family, type Row, type Verdict } from "./compatibility-inventory.ts";

export interface LedgerServerVersions {
  java: { version: string; dataVersion: number };
  bedrock: { version: string };
}

export interface EvidenceTestRef {
  readonly path: string;
  readonly marker: string;
}

export const REGISTRY_EVIDENCE_TESTS = {
  rewrite: {
    path: "packages/bridge/src/rewrite.servers.test.ts",
    marker: "checks vanilla entity and effect IDs against BDS",
  },
  marker: {
    path: "packages/runtime-host/src/marker.servers.test.ts",
    marker: "preserves marker NBT and identities",
  },
  boats: {
    path: "scenarios/convert/boat-woods.json",
    marker: '"play"',
  },
  mannequin: {
    path: "packages/bridge/src/mannequin-convert.servers.test.ts",
    marker: "converts saved, ordinary and macro mannequins",
  },
  soundParticles: {
    path: "packages/bridge/src/sound-particles.servers.test.ts",
    marker: "checks every distinct mapped ID",
  },
} as const satisfies Record<string, EvidenceTestRef>;

const particleLoss = ["particle options (including color where applicable)", "delta", "speed", "count", "force", "viewers"];

/** Entities replaced with an entity of the converter's own pack. The vanilla ID probe of the rewrite test skips them. */
const dedicatedEntities: Record<string, { issue: number; source: string; scope: string }> = {
  marker: { issue: 500, source: REGISTRY_EVIDENCE_TESTS.marker.path, scope: "dedicated entity, typed data and UUID survive restart; client rendering unverified" },
  mannequin: { issue: 182, source: REGISTRY_EVIDENCE_TESTS.mannequin.path,
    scope: "dedicated entity; saved, summoned and macro-summoned ones are selected by type, updated by data and kept over a restart; poses other than standing and crouching are approximated" },
  interaction: { issue: 182, source: "scenarios/convert/interaction-data.json",
    scope: "dedicated entity; custom data of saved and macro-summoned ones matches Java before and after a restart; client rendering unverified" },
  ...Object.fromEntries(["block_display", "item_display", "text_display"].map(id => [id, { issue: 182,
    source: "scenarios/convert/display-summon.json; scenarios/convert/display-placed.json",
    scope: "dedicated entity; data get on summoned and saved ones matches Java; client rendering unverified" }])),
  ...Object.fromEntries(["item_frame", "glow_item_frame"].map(id => [id, { issue: 1222,
    source: "scenarios/datapack/summon-frames.json; scenarios/datapack/saved-frames.json",
    scope: "summoned frames, and saved frames that commands can select (#1416), are a block with a dedicated entity; player-placed frames stay blocks without selection; client rendering unverified" }])),
};

export function readServerVersions(file: string): LedgerServerVersions {
  return JSON.parse(readFileSync(file, "utf8")) as LedgerServerVersions;
}

/** Scenarios behind the dedicated entities. BDS compares a scenario only while it has `bedrockRuntime`. */
function dedicatedScenarios(): EvidenceTestRef[] {
  return Object.values(dedicatedEntities).flatMap(({ source }) => source.split("; ")).filter(path => path.startsWith("scenarios/"))
    .map(path => ({ path, marker: '"bedrockRuntime"' }));
}

/** Verify that the real-server tests backing registry evidence still exist and retain the expected checks. */
export function verifyRegistryEvidenceTests(
  root: string,
  tests: readonly EvidenceTestRef[] = [...Object.values(REGISTRY_EVIDENCE_TESTS), ...dedicatedScenarios()],
): void {
  for (const { path, marker } of tests) {
    const file = join(root, path);
    if (!existsSync(file)) throw new Error(`Registry evidence test does not exist: ${path}`);
    if (!readFileSync(file, "utf8").includes(marker)) {
      throw new Error(`Registry evidence test ${path} no longer contains "${marker}"`);
    }
  }
}

export function registryVerdict(
  family: Family,
  id: string,
  context: RewriteContext,
  versions: { java: string; bedrock: string },
): Verdict {
  const versionTag = `Java ${versions.java} / BDS ${versions.bedrock}`;
  if (family === "particle" || family === "sound") {
    const target = family === "particle" ? context.mappings.particle(id) : context.mappings.sound(id);
    const loss = family === "particle" ? particleLoss : ["sound category"];
    if (!target) {
      const value = unknown("Geyser fixed command mapping", familyIssues[family]);
      value.evidence.scope = "No command mapping in the fixed table";
      value.loss = loss;
      return value;
    }
    return {
      method: "approximation", implementation: "partial", loss, issue: 90,
      evidence: {
        confidence: "measured",
        source: REGISTRY_EVIDENCE_TESTS.soundParticles.path,
        scope: `${versionTag}: Mapped command has BDS successCount 1; nonexistent IDs do too. Rendering/playback and equivalence unverified`,
      },
    };
  }
  if (family === "entity" && bedrockEntityType(id)?.startsWith("je2be:")) {
    const dedicated = dedicatedEntities[id.slice("minecraft:".length)];
    if (!dedicated) throw new Error(`Name the evidence of the dedicated entity of ${id}`);
    return { method: "asset", implementation: "partial", loss: null, issue: dedicated.issue,
      evidence: { confidence: "measured", source: dedicated.source, scope: `${versionTag}: ${dedicated.scope}` } };
  }
  if (family === "entity" && boatOf(id)) {
    return {method: "runtime", implementation: "partial", loss: ["Boats that players or dispensers place count as oak: BE does not tell their wood"], issue: 879,
      evidence: {confidence: "measured", source: REGISTRY_EVIDENCE_TESTS.boats.path,
        scope: `${versionTag}: BDS agrees with Java on summon, saved placement, type=, entity type tag, predicate, name=, kill and the dropped item`}};
  }
  if (family === "entity" || family === "effect") {
    const probe = family === "entity" ? `execute if entity @e[type=${id}]` : `effect give @e[type=pig] ${id} 20`;
    const result = rewriteCommand(probe, context);
    const detail = family === "entity"
      ? "BDS selector accepts type; placement, NBT and behavior unverified"
      : "BDS command applies effect to pig; equivalence unverified";
    if (result.status === "rewritten" || result.status === "unchanged") {
      return {
        method: "rewrite", implementation: "partial", loss: null, issue: 72,
        evidence: { confidence: "measured", source: REGISTRY_EVIDENCE_TESTS.rewrite.path, scope: `${versionTag}: ${detail}` },
      };
    }
    const value = unknown(REGISTRY_EVIDENCE_TESTS.rewrite.path, familyIssues[family]);
    value.evidence = {
      confidence: "measured",
      source: REGISTRY_EVIDENCE_TESTS.rewrite.path,
      scope: `${versionTag}: BDS rejects the same-name ID in the existing command probe; replacement uninvestigated`,
    };
    return value;
  }
  return unknown("Java registry", familyIssues[family]);
}

export interface ConfidenceDrop {
  key: string;
  family: Family;
  before: Verdict["evidence"]["confidence"];
  after: Verdict["evidence"]["confidence"];
  beforeSource: string;
  afterSource: string;
}

export function findConfidenceDrops(previous: readonly Row[], current: readonly Row[]): ConfidenceDrop[] {
  const beforeByKey = new Map<string, Row>();
  for (const row of previous) beforeByKey.set(rowKey(row.family, row.id), row);
  const drops: ConfidenceDrop[] = [];
  for (const row of current) {
    const key = rowKey(row.family, row.id);
    const before = beforeByKey.get(key);
    if (!before) continue;
    if (before.evidence.confidence === "measured" && row.evidence.confidence !== "measured") {
      drops.push({
        key,
        family: row.family,
        before: before.evidence.confidence,
        after: row.evidence.confidence,
        beforeSource: before.evidence.source,
        afterSource: row.evidence.source,
      });
    }
  }
  return drops.sort((a, b) => a.key.localeCompare(b.key));
}

export function formatConfidenceDropError(drops: readonly ConfidenceDrop[]): string {
  const byFamily = new Map<string, number>();
  for (const drop of drops) byFamily.set(drop.family, (byFamily.get(drop.family) ?? 0) + 1);
  const breakdown = [...byFamily.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([f, n]) => `${f}=${n}`).join(", ");
  const sample = drops.slice(0, 5).map(d => `${d.key} (${d.before} -> ${d.after})`).join("; ");
  return `Compatibility ledger downgraded ${drops.length} measured row(s) [${breakdown}]. Examples: ${sample}. Inspect compatibility-diff.json or pass --allow-confidence-drop if intentional.`;
}
