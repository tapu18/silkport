import { entityTarget, selectRuntimeEntities, targetEntityType, type CommandIR, type ExecutionContext, type RuntimeState } from "@je2be/core/host";
import { applyTransform } from "./entity-nbt.ts";
import { isStopped } from "./no-ai.ts";
import { currentEntity } from "./replaced-entities.ts";

/** Java types whose pitch the runtime keeps, by the types of their entities in Bedrock. */
const pitched = /^(?:minecraft:armor_stand|je2be:(?:marker|interaction|mannequin|(?:block|item|text)_display))$/;

/**
 * `tp … <entity>`: Java gives the targets the rotation of the destination, and Bedrock its yaw with a pitch of 0 (#603).
 * A mob without `NoAI` loses its pitch in Java too.
 * Called right before Bedrock runs the command, since the targets can change with it. Returns what to do once they moved.
 */
export function followRotation({name, nodes}: NonNullable<CommandIR["command"]>, context: ExecutionContext, state: RuntimeState): (() => void) | undefined {
  if (name !== "tp" && name !== "teleport") return;
  const [targets, destination] = ["targets", "destination"].map(name => nodes.find(node => node.kind === "argument" && node.name === name));
  if (!destination || targets && targetEntityType(targets.value) === "minecraft:player") return;
  const to = entityTarget(destination.value), moved = targets && entityTarget(targets.value);
  if (!to || targets && !moved) return;
  const [goal] = found(state, context, to), ids = moved ? found(state, context, moved).map(({id}) => id) : context.executor === undefined ? [] : [context.executor];
  if (!goal || !ids.length) return;
  const rotation = [...goal.rotation] as [number, number];
  return () => {
    for (const id of ids) {
      const entity = currentEntity(id);
      if (entity?.isValid && (pitched.test(entity.typeId) || isStopped(entity))) applyTransform(entity, {rotation});
    }
  };
}
function found(...args: Parameters<typeof selectRuntimeEntities>) {
  const entities = selectRuntimeEntities(...args);
  return Array.isArray(entities) ? entities : [];
}
