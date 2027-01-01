import { nbt, type NbtCompound, type NbtTag } from "../../nbt/nbt.ts";

// The owner of a player head (#2135): `{name, id}` from Java 1.20.5, and `{Name, Id}` in the `SkullOwner` of the tag before.
// Java also keeps the skin in `properties`, which Bedrock has no API for, so a stack here never holds it.

export const profileKey = "minecraft:profile", playerHead = "minecraft:player_head";

/** `SkullOwner` keys by those of the component. */
export const legacyOwnerKeys: Readonly<Record<string, string>> = {Name: "name", Id: "id"};

export const ownerProfile = (name: string, uuid: Iterable<number>): NbtCompound =>
  nbt.compound({name: nbt.string(name), id: {type: "intArray", value: Int32Array.from(uuid)}});

/** The name and the UUID under these keys, when the tag holds both and nothing else. */
function owner(tag: NbtTag, nameKey: string, idKey: string): {name: NbtTag; id: NbtTag} | undefined {
  if (tag.type !== "compound" || tag.value.size !== 2) return;
  const name = tag.value.get(nameKey), id = tag.value.get(idKey);
  return name?.type === "string" && id?.type === "intArray" && id.value.length === 4 ? {name, id} : undefined;
}

export const isOwnerProfile = (tag: NbtTag): boolean => owner(tag, "name", "id") !== undefined;
export function toSkullOwner(profile: NbtTag): NbtCompound | undefined {
  const found = owner(profile, "name", "id");
  return found && nbt.compound({Name: found.name, Id: found.id});
}
export function fromSkullOwner(tag: NbtTag): NbtCompound | undefined {
  const found = owner(tag, "Name", "Id");
  return found && nbt.compound({...found});
}
