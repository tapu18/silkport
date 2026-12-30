import type { Entity, Player } from "@minecraft/server";

// 保存済みチームの所属（#758）。エンティティは動的プロパティに、プレイヤーは初期化パックの表に持つ。

const teamProperty = "je2be:team";
let named: ReadonlyMap<string, string> = new Map();

/** The saved members that are not placed entities, by name. */
export function setTeamMembers(members: readonly (readonly [string, string])[]): void { named = new Map(members); }

export function setTeam(entity: Entity, team: string): void { entity.setDynamicProperty(teamProperty, team); }

export function teamOf(entity: Entity): string | undefined {
  if (entity.typeId === "minecraft:player") return named.get((entity as Player).name);
  const team = entity.getDynamicProperty(teamProperty);
  return typeof team === "string" ? team : undefined;
}
